const $=id=>document.getElementById(id)
const tabs=[...document.querySelectorAll('nav button')]
const roles={owner:'Pemilik',viewer:'Tim admin',staff:'Staf toko'}
const date=at=>at?new Date(at).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short'}):'—'
const short=id=>id.slice(0,8)+'…'+id.slice(-6)
function amount(row){
  const d=row.token==='KAS'?8:18
  const digits=row.units.padStart(d+1,'0')
  return BigInt(digits.slice(0,-d)).toLocaleString('id-ID')+','+digits.slice(-d).replace(/0+$/,'').padEnd(2,'0')+' '+row.token
}
function el(tag,...children){
  const node=document.createElement(tag)
  node.append(...children)
  return node
}
function button(text,click){
  const node=el('button',text)
  node.className='link'
  node.onclick=click
  return node
}
function row(table,...cells){
  const headings=$(table).closest('table').tHead.rows[0].cells
  return el('tr',...cells.map((cell,i)=>{
    const td=el('td',cell)
    td.dataset.label=headings[i].textContent
    return td
  }))
}
let user,stores=[],challenge,tab,offset=0,sequence=0
const errors={'Stale fee policy':'Pengaturan sudah berubah. Muat ulang halaman.','Invalid fee':'Masukkan biaya 0 sampai 1.000 KAS.','Invalid treasury':'Gunakan alamat Kaspa mainnet khusus perusahaan yang belum terdaftar sebagai dompet toko.','Waiting for Kaspa confirmations':'Menunggu konfirmasi Kaspa. Periksa TX ID yang sama nanti. Jangan kirim ulang.','Settlement source or destination mismatch':'Periksa alamat sumber, penerima, dan kembalian. Jangan kirim ulang.','Transfer already claimed':'TX ID sudah tercatat.','Payout mismatch':'Periksa TX ID, alamat, dan nominal bersih. Jangan kirim ulang.','Already settled':'Sudah dicairkan. Muat ulang daftar.','Settlement already started':'Pencairan sudah dimulai. Muat ulang daftar.','Review reason required':'Pilih alasan untuk merchant.','Review required':'Konfirmasikan pemeriksaan data terlebih dahulu.','Application changed':'Status berubah. Muat ulang pengajuan.','Partner unavailable':'Mitra belum tersedia untuk layanan dan negara ini.','Invalid application details':'Isi catatan 3–240 karakter.','Merchant frozen':'Akun merchant dibekukan.','Invalid or expired code':'Kode salah atau kedaluwarsa.','Invalid email':'Periksa alamat email.','Account conflict':'Daftar akun berubah atau email sudah terdaftar. Muat ulang daftar.','Access denied':'Akses ditolak.','Invalid scope':'Pilih toko untuk akun staf.','Email unavailable':'OTP belum dapat dikirim.'}
async function api(path,body){
  const response=await fetch('/api/admin/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  if(response.status===401){
    if(user)location.reload()
    else $('login').hidden=false
    throw Error('')
  }
  const data=await response.json()
  if(!response.ok)throw Error(response.status===429?'Tunggu sebentar sebelum mencoba lagi.':errors[data.error]||'Permintaan gagal. Silakan coba lagi.')
  return data
}
function run(fn){
  return async event=>{
    event?.preventDefault()
    $('error').textContent=$('message').textContent=''
    const control=event?.submitter||event?.currentTarget
    if(control?.tagName==='BUTTON')control.disabled=true
    try{await fn()}catch(error){$('error').textContent=error.message}
    finally{if(control?.tagName==='BUTTON'&&!['prev','next'].includes(control.id))control.disabled=false}
  }
}
function pin(active){
  $('pin').hidden=$('again').hidden=$('pin').querySelector('input').disabled=!active
  $('auth').elements.email.readOnly=active
  $('enter').textContent=active?'Masuk':'Kirim kode OTP'
  $('hint').textContent=active?'Jika email terdaftar, kode berlaku 5 menit.':'Gunakan email yang sudah diberi akses.'
}
$('again').onclick=()=>{challenge=null;$('auth').elements.code.value='';pin(false)}
$('auth').onsubmit=run(async()=>{
  const fields=$('auth').elements
  if(!challenge){
    challenge=(await api('request',{email:fields.email.value})).challenge
    pin(true)
    fields.code.focus()
  }else{
    await api('verify',{challenge,code:fields.code.value})
    location.reload()
  }
})
$('logout').onclick=run(async()=>{await api('logout',{});location.reload()})
let statusTarget
function statusDialog(store){
  statusTarget=store
  $('changeStatus').reset()
  $('statusError').textContent=''
  $('submitStatus').textContent=store.frozenAt?'Aktifkan kembali':'Bekukan akun'
  $('statusTitle').textContent=store.frozenAt?'Aktifkan kembali merchant?':'Bekukan akun merchant?'
  $('targetStore').textContent=store.name+' · '+store.id
  $('statusImpact').textContent=store.frozenAt?'Login, kunci API dan tautan pembayaran akan aktif kembali. Merchant perlu masuk ulang.':
    'Sesi merchant dan staf toko akan berakhir. Akses API dan pembayaran baru dihentikan. Dana di dompet tetap dikuasai merchant.'
  $('statusDialog').showModal()
}
$('cancelStatus').onclick=()=>$('statusDialog').close()
$('changeStatus').onsubmit=async event=>{
  event.preventDefault()
  const store=statusTarget,reason=event.currentTarget.elements.reason.value.trim()
  if(reason.length<3){$('statusError').textContent='Isi alasan minimal 3 karakter.';return}
  $('submitStatus').disabled=true
  try{
    await api('merchant-status',{merchant:store.id,action:store.frozenAt?'unfreeze':'freeze',reason})
    $('statusDialog').close()
    $('message').textContent=store.name+(store.frozenAt?' aktif kembali.':' dibekukan.')
    await loadStores()
    if($('statusHistory').open)await loadEvents()
  }catch(e){
    const message='Periksa status merchant sebelum mencoba lagi.'
    if($('statusDialog').open)$('statusError').textContent=message
    else $('error').textContent=message
  }finally{$('submitStatus').disabled=false}
}
async function loadEvents(){
  const list=await api('merchant-status')
  $('statusEvents').replaceChildren(...list.map(e=>el('article',
    el('strong',(stores.find(s=>s.id===e.merchant)?.name||e.merchant)+(e.action==='freeze'?' · Dibekukan':' · Diaktifkan')),
    el('small',date(e.at)+' · '+e.actor+' · '+e.merchant),el('p',e.reason))))
  if(!list.length)$('statusEvents').textContent='Belum ada perubahan status.'
}
$('statusHistory').ontoggle=run(async()=>{if($('statusHistory').open)await loadEvents()})
$('storeStatus').onchange=renderStores
function renderStores(){
  const q=$('search').value.trim().toLowerCase(),state=$('storeStatus').value
  const selected=stores.filter(s=>(!state||state===(s.frozenAt?'frozen':'active'))&&[s.name,s.email,s.id].some(x=>x?.toLowerCase().includes(q)))
  $('count').textContent=selected.length+' merchant'
  $('statusHistory').hidden=user.role!=='owner'
  $('stores').replaceChildren(...selected.map(s=>{
    const status=el('span',s.frozenAt?'Dibekukan':'Aktif')
    status.className=s.frozenAt?'badge wait':'badge'
    const actions=el('div',button('Lihat transaksi',run(async()=>{
      $('filters').reset()
      $('store').value=s.id
      await openTab('transactions')
    })))
    if(user.role==='owner')actions.append(button(s.frozenAt?'Aktifkan kembali':'Bekukan',()=>statusDialog(s)))
    return row('stores',el('div',s.name,el('small',s.id)),s.email||'—',status,date(s.latest),String(s.total),actions)
  }))
  $('noStores').hidden=!!selected.length
}
$('search').oninput=renderStores
function showDetail(r,status){
  const facts=[['Merchant',r.name],['Nomor pesanan',r.orderRef||'—'],['Nominal',amount(r)],['Status',status],['Waktu',date(r.at)],['Jaringan',r.token==='KAS'?'Kaspa Mainnet':'BNB Smart Chain · BEP-20'],['TX ID',r.tx],['Dompet toko',r.recipient],['ID tagihan',r.id]]
  $('facts').replaceChildren(...facts.flatMap(([k,v])=>[el('dt',k),el('dd',v)]))
  $('detail').showModal()
}
async function transactions(start=0){
  const current=++sequence
  const params=new URLSearchParams({merchant:$('store').value,token:$('asset').value,q:$('query').value,offset:start})
  const data=await api('transactions?'+params)
  if(current!==sequence)return
  offset=start
  $('history').replaceChildren(...data.items.map(r=>{
    const confirmed=r.status==='confirmed',status=confirmed?'Terkonfirmasi':'Menunggu konfirmasi'
    const badge=el('span',status)
    badge.className=confirmed?'badge':'badge wait'
    return row('history',date(r.at),r.name,r.orderRef||short(r.id),amount(r),badge,button(short(r.tx),()=>showDetail(r,status)))
  }))
  $('noHistory').hidden=!!data.items.length
  $('prev').disabled=!offset
  $('next').disabled=!data.more
  $('page').textContent='Halaman '+(offset/25+1)
}
$('prev').onclick=run(()=>transactions(Math.max(0,offset-25)))
$('next').onclick=run(()=>transactions(offset+25))
$('filters').onsubmit=run(()=>transactions())
$('store').onchange=$('asset').onchange=run(()=>transactions())
function scope(){
  const staff=$('scope').value==='staff'
  $('choose').hidden=$('assigned').disabled=!staff
  $('explain').textContent=staff?'Staf hanya dapat membaca data toko yang dipilih.':'Tim admin dapat membaca data semua merchant. Hanya pemilik yang dapat mengelola akses.'
}
$('scope').onchange=scope
let auditOffset=0,auditFilters=new URLSearchParams(),auditRequest=0
const auditDate=new Intl.DateTimeFormat('id-ID',{dateStyle:'medium',timeStyle:'medium',timeZone:'Asia/Jakarta'})
async function audit(start=0,filters=auditFilters){
  const request=++auditRequest
  const params=new URLSearchParams(filters)
  params.set('offset',String(start))
  const result=await api('access-audit?'+params)
  if(request!==auditRequest)return
  auditFilters=filters
  auditOffset=start
  $('audit-results').replaceChildren(...result.items.map(item=>row('audit-results',
    auditDate.format(item.at),item.actor,item.action==='add'?'Akses diberikan':'Akses dicabut',item.target,item.name||item.merchant||'Semua')))
  $('audit-empty').hidden=!!result.items.length
  $('audit-prev').disabled=start===0
  $('audit-next').disabled=!result.more
}
$('audit-filter').onsubmit=run(()=>audit(0,new URLSearchParams(new FormData($('audit-filter')))))
$('audit-prev').onclick=()=>run(()=>audit(Math.max(0,auditOffset-25)))()
$('audit-next').onclick=()=>run(()=>audit(auditOffset+25))()
async function accounts(){
  const list=await api('accounts')
  $('accounts').replaceChildren(row('accounts',user.email,'Pemilik','Semua','—'),...list.map(a=>row('accounts',a.email,a.merchant?'Staf toko':'Tim admin',a.name||'Semua',button('Cabut akses',run(async()=>{
    if(!confirm('Cabut akses '+a.email+' dan akhiri sesinya?'))return
    await api('accounts',{action:'remove',email:a.email})
    await accounts()
    await audit()
    $('message').textContent='Akses dicabut.'
  })))))
}
$('add').onsubmit=run(async()=>{
  const email=$('add').elements.email.value.trim(),role=$('scope').value
  const merchant=role==='staff'?$('assigned').value:null
  if(!confirm('Beri '+email+' akses baca ke '+(merchant?$('assigned').selectedOptions[0].text:'semua merchant')+'?'))return
  await api('accounts',{action:'add',role,merchant,email})
  $('add').reset()
  scope()
  await accounts()
  await audit()
  $('message').textContent='Akun ditambahkan. Masuk dengan OTP di '+location.origin+'/admin'
})
async function loadStores(){
  const prior=$('store').value
  stores=await api('merchants')
  const options=()=>stores.map(s=>new Option(s.name+' · '+short(s.id),s.id))
  $('store').replaceChildren(...(user.merchant?[]:[new Option('Semua merchant','')]),...options())
  if(stores.some(s=>s.id===prior))$('store').value=prior
  $('store').disabled=!!user.merchant
  $('assigned').replaceChildren(new Option('Pilih toko',''),...options())
  const auditStore=$('audit-store').value
  $('audit-store').replaceChildren(new Option('Semua merchant',''),...options())
  if(stores.some(s=>s.id===auditStore))$('audit-store').value=auditStore
  renderStores()
}
async function openTab(name){
  $('issued').textContent=''
  if(name!=='verification')$('verification').replaceChildren()
  tab=name
  for(const item of tabs){
    const active=item.dataset.tab===tab
    $(item.dataset.tab).hidden=!active
    if(active){item.setAttribute('aria-current','page');$('heading').textContent=item.textContent}
    else item.removeAttribute('aria-current')
  }
  if(tab!=='kas-buy')$('kas-code').textContent=''
  if(tab==='kas-buy'){
    const {enabled,configured,notifications,walletReady,walletRate,codeExpires,orders}=await api('kas-buy')
    $('kas-notification-status').textContent=!notifications?.configured
      ?'Pasang Signature Secret Key dari Midtrans Sandbox sebagai MIDTRANS_SANDBOX_SIGNATURE_KEY di Cloudflare.'
      :!enabled?'Kunci notifikasi tersedia. Lengkapi kunci server dan email merchant.'
      :notifications.lastVerified?'Perubahan status terakhir yang terverifikasi lewat notifikasi pada '+date(notifications.lastVerified)+'.'
      :'Kunci notifikasi tersedia. Belum ada notifikasi terverifikasi.'
    $('kas-info').textContent=walletReady
      ?'Simulasi selesai setelah Midtrans mengonfirmasi pembayaran. Tidak ada KAS yang dikirim.'
      :'Lengkapi pengaturan untuk mengaktifkan simulasi.'
    const checks=[
      ['Kunci Midtrans Sandbox',configured.midtrans,'Pasang MIDTRANS_SANDBOX_SERVER_KEY di Cloudflare'],
      ['Email merchant',configured.merchant,'Pasang QRIS_SANDBOX_MERCHANT_EMAIL di Cloudflare'],
      ['Kurs',!!walletRate,'Simpan kurs di bawah'],
      ['Kode akses',codeExpires>Date.now(),'Buat kode baru']
    ]
    $('kas-checks').replaceChildren(...checks.map(([name,ready,hint])=>{
      const item=el('li',el('strong',name),el('span',ready?'Tersedia':hint))
      item.classList.toggle('ready',ready)
      return item
    }))
    $('kas-quote').hidden=!enabled
    $('kas-rate').elements.rate.value=walletRate ?? ''
    $('kas-issue-code').disabled=!enabled || !walletRate
    $('kas-code-status').textContent=codeExpires>Date.now()
      ?'Kode Wallet aktif sampai '+date(codeExpires)
      :'Belum ada kode Wallet aktif.'
    $('kas-orders').replaceChildren(...orders.map(order=>{
      const {id,status,providerId,reviewed,completed}=order
      const label={paid:'Lunas di sandbox',pending:'Menunggu pembayaran',creating:'Menyiapkan QR',failed:'Gagal',expired:'Kedaluwarsa',cancelled:'Dibatalkan',refunded:'Dikembalikan',partially_refunded:'Dikembalikan sebagian'}
      const card=el('article',el('h2','Rp'+order.amount.toLocaleString('id-ID')+' → '+amount({...order,token:'KAS'})),
        el('p',order.address),el('p',date(order.created)+' · '+(label[status]||status)+' · '+(providerId||'Menunggu QRIS')))
      const wallet=order.source==='wallet'
      card.prepend(el('small',wallet?'DRACK Wallet · Otomatis · Rp'+order.rate.toLocaleString('id-ID')+' / KAS':'Verifikasi manual'))
      if(!providerId)return card
      const act=(label,action)=>button(label,run(async()=>{
        if(action!=='refresh'&&!confirm(label+' untuk '+id+'?'))return
        await api('kas-buy',{action,id})
        await openTab('kas-buy')
      }))
      const link=el('a','Buka tautan')
      link.href='https://pay.drackpay.online/qris#'+id
      link.target='_blank'
      link.rel='noopener noreferrer'
      card.append(link,act('Cek Midtrans','refresh'))
      if(status==='paid'){
        if(completed)card.append(el('p','Simulasi selesai · '+date(completed)))
        else if(!wallet)card.append(reviewed?act('Simulasikan pengiriman KAS','simulate'):act('Verifikasi pembayaran','review'))
      }
      return card
    }))
  }
  if(tab==='swaps'){
    const orders=await api('swaps')
    $('swaps').replaceChildren(el('h2','100 permintaan terakhir · status terakhir tercatat'),
      ...orders.map(r=>el('p',[date(r.updated),r.provider,r.network,r.amount+' USDT',r.status].join(' · '))))
    if(!orders.length)$('swaps').textContent='Belum ada permintaan swap.'
  }
  if(tab==='verification'){
    const [ui,items]=await Promise.all([import('./verification.js'),api('verification')])
    if(tab==='verification')$('verification').replaceChildren(ui.reviewQueue(items,id=>api('verification?id='+encodeURIComponent(id)),async body=>{
      await api('verification',body)
      if(tab==='verification')await openTab('verification')
    }))
  }
  if(tab==='applications'){
    const list=await api('applications')
    const labels={pending:'Diajukan',review:'Dalam tinjauan',waiting:'Menunggu mitra',needs_info:'Perlu perbaikan',cancelled:'Dibatalkan',rejected:'Ditolak',referral:'Dirujuk ke mitra'}
    const names={KYB:'Verifikasi bisnis',Card:'Pembelian dengan kartu',Bank:'Pencairan bank',Advance:'Dana talangan',CrossBorder:'Transfer lintas negara',Automatic:'Transfer otomatis',Batch:'Pencairan massal',FiatSell:'Penjualan ke fiat'}
    const render=({name,id,created,data,frozen,provider})=>{
      const {status,revision}=data
      const history=el('details',el('summary','Riwayat pengajuan'),...[...data.history].reverse().map(h=>
        el('p',[date(h.at),labels[h.status],h.name,h.country,h.note].filter(Boolean).join(' · '))))
      const panel=el('article',el('h2',name+' · '+names[data.service]),el('p',data.name+' · '+data.country+' · '+date(created)),
        el('strong',labels[status]),history)
      if(frozen){panel.append(el('p','Akun merchant dibekukan.'));return panel}
      const steps={pending:['review','needs_info','waiting','rejected'],review:['needs_info','waiting','rejected'],waiting:['review','needs_info','rejected'],referral:['review']}[status]
      if(!steps)return panel
      if(provider&&['review','waiting'].includes(status))steps.unshift('referral')
      const options={review:'Tinjau',waiting:'Tunggu mitra',needs_info:'Minta perbaikan',rejected:'Tolak',referral:'Rujuk ke '+provider}
      const select=el('select')
      select.setAttribute('aria-label','Tindakan untuk '+data.name)
      for(const key of steps)select.add(new Option(options[key],key))
      const note=el('input')
      note.minLength=3
      note.maxLength=240
      note.setAttribute('aria-label','Catatan untuk merchant')
      select.onchange=()=>{
        note.required=['needs_info','rejected'].includes(select.value)
        note.placeholder=note.required?'Alasan untuk merchant':'Catatan untuk merchant (opsional)'
      }
      select.onchange()
      const form=el('form',select,note,el('button','Simpan'))
      form.onsubmit=run(async()=>{
        const status=select.value
        if(status==='rejected'&&!confirm('Tolak pengajuan ini?'))return
        await api('applications',{id,revision,status,note:note.value.trim(),provider})
        await openTab('applications')
      })
      panel.append(form)
      return panel
    }
    const filter=el('select')
    filter.setAttribute('aria-label','Status pengajuan')
    filter.add(new Option('Semua status',''))
    for(const [key,label] of Object.entries(labels))filter.add(new Option(label,key))
    const results=el('div')
    filter.onchange=()=>{
      const items=list.filter(r=>!filter.value||r.data.status===filter.value)
      results.replaceChildren(...(items.length?items.map(render):[el('p','Tidak ada pengajuan dengan status ini.')]))
    }
    filter.onchange()
    $('applications').replaceChildren(filter,results)
    if(!list.length)$('applications').textContent='Belum ada pengajuan.'
  }
  if(tab==='transactions')await transactions()
  if(tab==='settlements')await settlements()
  if(tab==='settings'){await readPolicy();scope();await accounts();await audit();await invitations()}
}
for(const item of tabs)item.onclick=run(()=>openTab(item.dataset.tab))
$('refresh').onclick=run(async()=>{await loadStores();await openTab(tab||'merchants')})
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()})
run(async()=>{
  user=await api('me')
  $('role').textContent=roles[user.role]+' · '+user.email
  $('nav').hidden=$('app').hidden=$('logout').hidden=false
  for(const item of tabs)item.hidden=user.role!=='owner'&&!['merchants','transactions'].includes(item.dataset.tab)
  await loadStores()
  await openTab(location.hash==='#verification'&&user.role==='owner'?'verification':'merchants')
  setInterval(()=>api('me').catch(()=>{}),60000)
})()

async function invitations(){
  const list=await api('pilot')
  $('invites').replaceChildren(...list.map(i=>row('invites',i.id,i.country,date(i.expires),button('Cabut kode',run(async()=>{
    if(!confirm('Cabut akses penguji termasuk status order?'))return
    await api('pilot',{action:'revoke',id:i.id})
    $('issued').textContent=''
    await invitations()
  })))))
}
$('invite').onsubmit=run(async()=>{
  const country=$('invite').elements.country.value
  const {id,code}=await api('pilot',{action:'issue',country,approved:true})
  $('invite').reset()
  const value=el('code',code)
  const note=el('span','Kode untuk '+id+' hanya tampil sekali. Bagikan secara pribadi.')
  const copy=button('Salin kode',async()=>{
    try{
      await navigator.clipboard.writeText(value.textContent)
      note.textContent='Kode disalin. Bagikan secara pribadi.'
    }catch{
      const range=document.createRange()
      range.selectNodeContents(value)
      const selection=window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      note.textContent='Kode dipilih. Gunakan menu Salin di perangkat Anda.'
    }
  })
  copy.type='button'
  $('issued').replaceChildren(note,value,copy)
  await invitations()
})

$('kas-rate').onsubmit=run(async()=>{
  await api('kas-buy',{action:'set-rate',rate:$('kas-rate').elements.rate.valueAsNumber})
  await openTab('kas-buy')
})
$('kas-issue-code').onclick=run(async()=>{
  if(!confirm('Buat kode Wallet baru? Kode sebelumnya akan berhenti berlaku.'))return
  const {code}=await api('kas-buy',{action:'issue-code'})
  $('kas-code').textContent='Kode akses Wallet · '+code
  await openTab('kas-buy')
})
let quoteAttempt
$('kas-quote').onsubmit=run(async()=>{
  const f=$('kas-quote').elements
  const [whole,frac='']=f.kas.value.trim().replace(',','.').split('.')
  if(!/^\d{1,4}([.,]\d{1,8})?$/.test(f.kas.value.trim()))throw Error('Masukkan KAS dengan maksimal 8 angka desimal.')
  const quote={action:'quote',amount:f.idr.valueAsNumber,address:f.wallet.value.trim(),units:String(BigInt(whole+frac.padEnd(8,'0')))}
  const key=JSON.stringify(quote)
  if(quoteAttempt?.key!==key)quoteAttempt={key,id:crypto.randomUUID()}
  await api('kas-buy',{...quote,id:quoteAttempt.id})
  quoteAttempt=null
  $('kas-quote').reset()
  await openTab('kas-buy')
})

const kasText=n=>amount({token:'KAS',units:String(n)})
async function readPolicy(){
  const {policy:p}=await api('settlements')
  const form=$('kasPolicy')
  form.dataset.version=p.version
  form.elements.address.value=p.address
  form.elements.fee.value=(p.fee/1e8).toFixed(8).replace(/\.?0+$/,'')
  form.elements.enabled.checked=!!p.enabled
  $('policyState').textContent=p.enabled?'Aktif · '+kasText(p.fee)+' per pembayaran':'Nonaktif · Pembeli membayar langsung ke toko.'
}
$('kasPolicy').onsubmit=run(async()=>{
  const form=$('kasPolicy'),fields=form.elements
  const raw=fields.fee.value.trim().replace(',','.')
  if(!/^\d{1,4}(\.\d{1,8})?$/.test(raw))throw Error('Masukkan nominal dengan maksimal 8 desimal.')
  const fee=Math.round(Number(raw)*1e8),address=fields.address.value.trim(),enabled=fields.enabled.checked
  if(!confirm(enabled?'Terima seluruh pembayaran KAS baru di '+address+' dengan biaya '+kasText(fee)+'?':'Kembalikan tagihan KAS baru ke pembayaran langsung?'))return
  await api('settlements',{action:'configure',version:Number(form.dataset.version),fee,address,enabled})
  await readPolicy()
})
async function settlements(before){
  const {rows,totals,next}=await api('settlements'+(before?'?before='+before:''))
  $('kasTotals').textContent='Belum dicairkan '+kasText(totals.due)+' · Sudah dikirim '+kasText(totals.sent)+' · Biaya bruto '+kasText(totals.fees)
  const queue=$('kasQueue')
  if(!before)queue.replaceChildren()
  queue.querySelector('.more')?.remove()
  if(!rows.length)queue.append(el('p','Belum ada pembayaran terkonfirmasi.'))
  for(const r of rows){
    const box=el('article',el('strong',r.shop+' · '+(r.orderRef||r.invoice)),el('small',date(r.paidAt)+' · TX masuk '+r.incoming),
      el('p','Pembayaran '+kasText(r.gross)+' · Biaya '+kasText(r.fee)),el('strong','Bersih '+kasText(r.net)))
    if(r.completed)box.append(el('small','Terkirim '+date(r.completed)+' · '+r.tx))
    else if(r.frozen)box.append(el('p','Merchant dibekukan'))
    else if(!r.started)box.append(button('Mulai pencairan',run(async()=>{
      if(!confirm('Siapkan pencairan '+kasText(r.net)+' untuk '+r.shop+'? Dana dikirim manual.'))return
      await api('settlements',{action:'start',invoice:r.invoice})
      await settlements()
    })))
    else{
      const input=el('input')
      input.placeholder='TX ID pencairan'
      if(r.tx){input.value=r.tx;input.readOnly=true}
      input.setAttribute('aria-label',input.placeholder)
      box.append(el('small',r.tx?'Menunggu konfirmasi jaringan. Jangan kirim ulang.':'Dimulai '+date(r.started)+' · Pastikan belum dikirim sebelum transfer.'),
        el('p','Dari '+r.treasury),el('p','Ke '+r.destination),input,button('Verifikasi TX ID',run(async()=>{
          await api('settlements',{action:'verify',invoice:r.invoice,tx:input.value.trim().toLowerCase()})
          await settlements()
        })))
    }
    queue.append(box)
  }
  if(next){
    const more=button('Tampilkan lagi',run(()=>settlements(next)))
    more.classList.add('more')
    queue.append(more)
  }
}

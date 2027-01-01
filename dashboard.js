const $=id=>document.getElementById(id)
const all=(selector,root=document)=>[...root.querySelectorAll(selector)]
const en=localStorage.language==='en',t=(id,english)=>en?english:id,locale=en?'en-GB':'id-ID'
const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'
const root=document.documentElement

// Everything from the server is inserted as text, never as HTML.
function el(tag,props={},...children){
  const node=document.createElement(tag)
  for(const [key,value] of Object.entries(props)){
    if(value===undefined||value===null||value===false)continue
    if(key==='class')node.className=value
    else if(key.startsWith('on'))node[key]=value
    else node.setAttribute(key,value===true?'':value)
  }
  node.append(...children.flat().filter(child=>child!==null&&child!==undefined&&child!==false))
  return node
}

// Redraws only when the data changed, and puts keyboard focus back where it was.
function draw(box,data,build){
  const key=JSON.stringify(data)
  if(box.dataset.key===key)return
  box.dataset.key=key
  const focusable=()=>all('button,a,input,summary,[tabindex]',box),at=focusable().indexOf(document.activeElement)
  box.replaceChildren(...[build()].flat().filter(Boolean))
  if(at>=0)focusable()[at]?.focus({preventScroll:true})
}

// ---- language and theme

root.lang=en?'en':'id'
if(en){
  document.title='DRACK Pay · Merchant dashboard'
  for(const a of all('.legal-links a'))a.href+='?lang=en'
  for(const node of all('[data-en]'))node.textContent=node.dataset.en
  for(const node of all('[data-en-label]'))node.setAttribute('aria-label',node.dataset.enLabel)
  for(const node of all('[data-en-placeholder]'))node.placeholder=node.dataset.enPlaceholder
  $('language').textContent='ID'
  $('language').lang='id'
  $('language').setAttribute('aria-label','Ganti ke bahasa Indonesia')
}
$('language').onclick=()=>{localStorage.language=en?'id':'en';location.reload()}
function theme(name){
  root.dataset.theme=name
  $('theme').textContent=name==='dark'?t('Terang','Light'):t('Gelap','Dark')
  $('theme').setAttribute('aria-label',name==='dark'?t('Ganti ke tampilan terang','Switch to light mode'):t('Ganti ke tampilan gelap','Switch to dark mode'))
}
theme(localStorage.theme||'dark')
$('theme').onclick=()=>theme(localStorage.theme=root.dataset.theme==='dark'?'light':'dark')

// ---- numbers, dates and names

// The production BEP-20 token has 18 decimals. Local test tokens have six.
const bscToken=token=>token==='USDT'&&methods.bsc
const decimals=token=>token==='KAS'?8:bscToken(token)?18:6
const isReal=token=>token==='KAS'||bscToken(token)
const maxDigits=token=>bscToken(token)?24:12
const recipient=token=>bscToken(token)?methods.bscAddress:methods.nextAddress
// Amounts are strings in the smallest unit. BigInt keeps them exact.
function format(units,token){
  const digits=decimals(token),text=String(units).padStart(digits+1,'0')
  const fraction=text.slice(-digits).replace(/0+$/,'').padEnd(2,'0')
  return BigInt(text.slice(0,-digits)).toLocaleString(locale)+(en?'.':',')+fraction
}
const plain=(units,token)=>{
  const digits=decimals(token),text=String(units).padStart(digits+1,'0')
  return text.slice(0,-digits)+'.'+text.slice(-digits)
}
const amount=(units,token)=>format(units,token)+' '+token
const money=(units,token,name='amount')=>el('span',{class:name},format(units,token),' ',el('span',{class:'unit'},token))
const count=n=>n.toLocaleString(locale)
const clock=at=>new Date(at).toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit'})
const date=at=>new Date(at).toLocaleDateString(locale,{day:'numeric',month:'short',year:'numeric'})
const moment=at=>at?date(at)+', '+clock(at):''
// Calendar days arrive as YYYY-MM-DD in the browser's zone already, so format them without shifting.
const day=(text,options={day:'numeric',month:'short'})=>new Date(text+'T00:00:00Z').toLocaleDateString(locale,{...options,timeZone:'UTC'})
const short=id=>id.slice(0,10)+'…'+id.slice(-4)
const network=chain=>({'kaspa-mainnet':'Kaspa Mainnet','0x38':'BNB Smart Chain','0x7a69':t('Anvil lokal','Local Anvil'),'0xaa36a7':'Ethereum Sepolia'})[chain]||t('Jaringan tidak dikenal','Unknown network')
const over=row=>/^[1-9]/.test(row.excess||'')
// Money that arrived for a link the merchant had already revoked.
const late=row=>row.status==='revoked'&&!!row.tx
// An older KAS invoice takes several transfers, so it can be revoked with a part of its amount received.
const partial=row=>late(row)&&BigInt(row.received??row.units)<BigInt(row.units)
const tag=real=>el('span',{class:real?'tag real':'tag'},real?t('Dana nyata','Real funds'):t('Token uji','Test token'))
const statusName=status=>({revoked:t('Dicabut','Revoked'),paid:t('Lunas','Paid'),confirming:t('Menunggu konfirmasi','Confirming'),underpaid:t('Kurang bayar','Underpaid'),pending:t('Belum dibayar','Awaiting payment')})[status]||status
const state=row=>el('span',{class:'states'},
  el('span',{class:'state '+(['paid','confirming','underpaid','pending','revoked'].includes(row.status)?row.status:'')},statusName(row.status)),
  late(row)&&el('span',{class:'state over'},t('Dana masuk','Money arrived')),
  over(row)&&el('span',{class:'state over'},t('Lebih bayar','Overpaid')))

// ---- requests

const translations={
  'Try again in one minute':'Terlalu banyak permintaan. Coba lagi dalam satu menit.',
  'Email unavailable':'Kode tidak bisa dikirim ke email. Coba lagi nanti.',
  'Invalid store address':'Gunakan 3–32 karakter, mulai dengan huruf. Nama ini mungkin dicadangkan.',
  'Store address taken':'Nama toko ini sudah digunakan.',
  'Store address already set':'Toko ini sudah memiliki alamat.',
  'Address unavailable':'Alamat ini sudah pernah didaftarkan. Gunakan alamat lain.',
  'Webhook domain not verified':'Catatan TXT belum ditemukan. Periksa nama host dan tunggu pembaruan DNS.',
  'Invalid webhook URL':'Gunakan URL HTTPS publik tanpa parameter.',
  'Order changed':'Pesanan sudah diproses atau kedaluwarsa. Muat ulang daftar.',
  'Schedule changed':'Jadwal berubah. Muat ulang daftar.',
  'Account conflict':'Email sudah terdaftar atau akses telah berubah.',
  'Invalid or duplicate email':'Periksa email. Alamat ini mungkin sudah ada.',
  'Refund exceeds payment':'Jumlah melebihi sisa pembayaran yang terkonfirmasi.',
  'Customer stopped automatic invoices':'Pelanggan ini menghentikan tagihan otomatis dari toko Anda.',
  'Out of stock':'Stok kode habis atau masih dipesan tagihan lain. Tambahkan kode baru.',
  'Product price changed':'Harga produk berubah. Muat ulang halaman.',
  'Product not found':'Produk tidak ditemukan. Muat ulang halaman.',
  'Open orders for this product':'Masih ada pesanan yang belum selesai untuk produk ini. Coba lagi besok.',
  'Invalid content':'Periksa isinya. Satu kode per baris, maksimal 200 karakter per kode.',
  'Record limit reached':'Batas jumlah data tercapai.',
  'Mail already sent':'Email sudah dikirim. Tunggu satu jam, maksimal tiga kali per tagihan.',
  'No open invoice':'Tidak ada tagihan yang belum dibayar.',
  'Remove subscription first':'Hapus jadwal langganan pelanggan ini terlebih dahulu.',
  'Invoice already linked':'Tagihan sudah terhubung ke pelanggan lain.',
  'Payout mismatch':'Tujuan, nominal, atau data transaksi tidak sesuai dengan jadwal.',
  'Price must exceed KAS fee':'Harga harus lebih besar dari biaya pencairan KAS.',
  'Transfer predates schedule':'Transfer terjadi sebelum jadwal berlaku.',
  'Waiting for Kaspa confirmations':'Menunggu konfirmasi Kaspa. Cek lagi nanti tanpa mengirim ulang.',
  'Unregistered sending wallet':'Dompet pengirim belum terdaftar di toko ini.',
  'Too early to unlock':'Belum bisa dibuka. Transfer ini mungkin masih diproses jaringan.',
  'No clear answer from the network yet':'Jaringan belum memberi jawaban pasti. Masukkan TX ID dari dompet, atau cek lagi nanti.',
  'BNB Smart Chain RPC unavailable':'BNB Smart Chain tidak bisa dihubungi. Coba lagi nanti.',
  'Duplicate payout reference':'Referensi sudah dipakai.',
  'Duplicate payout TX ID':'TX ID sudah dicatat.',
  'Invalid payout batch':'Periksa referensi, nominal dan alamat dompet. Maksimal 200 jadwal aktif.',
  'Consent required':'Konfirmasikan pernyataan dan persetujuan penggunaan data.',
  'Invalid verification data':'Periksa pilihan dan lengkapi data verifikasi.',
  'Invalid legal name':'Periksa nama. Jangan masukkan nomor identitas atau tautan.',
  'Application limit reached':'Batas pengajuan hari ini tercapai.',
  'Application changed':'Pengajuan berubah. Muat ulang untuk melihat status terbaru.',
  'Invalid application details':'Periksa data usaha dan catatan Anda.',
  'Check service and country':'Periksa kode negara dan pengajuan yang sudah ada.',
  'Invalid TX ID':'Periksa format TX ID.',
  'Key limit reached':'Hapus kunci lama sebelum membuat kunci baru.',
  'Receiving address changed':'Alamat penerima berubah. Muat ulang halaman dan periksa alamat.',
  'No unused Kaspa addresses':'Semua alamat KAS sudah terpakai. Tambahkan alamat penerima baru.',
  'Kaspa indexer unavailable':'Data Kaspa sedang tidak bisa dibaca. Coba lagi sebentar lagi.',
  'Service unavailable':'Gateway tidak bisa menghubungi jaringan. Coba lagi sebentar lagi.',
  'RPC unavailable':'Jaringan tidak bisa dihubungi. Coba lagi sebentar lagi.',
  'Invalid or expired code':'Kode salah atau kedaluwarsa.',
  'BNB Smart Chain RPC unavailable':'BNB Smart Chain tidak dapat dihubungi. Coba lagi nanti.',
  'Waiting for BNB Smart Chain transaction':'Transaksi belum ditemukan. Periksa hash lalu coba lagi.',
  'Waiting for BNB Smart Chain confirmations':'Menunggu konfirmasi jaringan. Periksa lagi nanti tanpa mengirim ulang.',
  'Transfer predates invoice':'Transfer terjadi sebelum tagihan dibuat.',
  'Transfer already claimed':'Transfer telah digunakan untuk tagihan lain.',
  'Invalid BNB Smart Chain recipient':'Periksa alamat penerima BNB Smart Chain.',
  'Expected a successful direct USDT transfer':'Gunakan hash transfer USDT langsung yang berhasil.',
  'USDT transfer does not match invoice':'Nominal transfer berbeda dari tagihan ini.',
  'USDT order mismatch':'Nominal atau penerima transfer berbeda dari tagihan ini.',
  'Transfer matches another order':'Nominal transfer ini persis milik pesanan lain. Periksa TX ID di pesanan itu.',
  'No free amount for this price':'Terlalu banyak tagihan dengan harga ini di alamat yang sama. Gunakan alamat toko lain.',
  'An invoice for this amount is still open':'Masih ada tagihan dengan nominal yang sama di alamat ini. Tunggu hingga lunas atau gunakan alamat toko lain.',
  'Payment link cannot be revoked':'Tautan ini tidak bisa dicabut lagi karena pembayarannya sudah masuk. Muat ulang untuk melihat statusnya.',
  'No confirmed payment to accept':'Belum ada dana terkonfirmasi untuk tagihan ini.',
  'A newer payment link uses this amount':'Ada tautan lain yang masih terbuka dengan nominal sama di alamat ini. Periksa TX ID di tautan itu, atau cabut dahulu.',
  'Order reference already used':'Nomor ini sudah digunakan. Pakai nomor lain.',
  'Order reference required':'Masukkan nomor pesanan.',
  'Legacy invoice still open':'Tagihan lama di alamat ini belum lunas. Cabut tautannya dahulu atau gunakan alamat lain.',
  'Transfer does not match order or is not yet accepted':'Transaksi belum diterima atau tidak sesuai dengan pesanan.',
  'Invalid BSC address':'Periksa alamat BNB Smart Chain.',
  'Invalid Kaspa mainnet address':'Periksa alamat Kaspa Mainnet.',
  'Wrong RPC network':'Gateway terhubung ke jaringan yang salah. Periksa RPC_URL.',
  'Already paid':'Tagihan ini sudah lunas dengan transaksi lain.',
  'Transaction not found':'Transaksi tidak ditemukan di jaringan ini.',
  'Kaspa transaction not found':'Transaksi tidak ditemukan di Kaspa Mainnet.',
  'Payment mismatch':'Transaksi ini tidak cocok dengan tagihan.',
  'Transaction does not pay this invoice address':'Transaksi ini tidak membayar ke alamat tagihan.',
  'Transaction not accepted yet':'Transaksi belum diterima jaringan. Coba lagi sebentar lagi.',
  'Payment predates invoice':'Pembayaran ini terjadi sebelum tagihan dibuat.',
  'Payment not indexed yet, it will be checked again automatically':'Pembayaran belum terindeks. Gateway akan memeriksanya lagi secara otomatis.',
  'Local payment disabled':'Pembayaran uji tidak tersedia untuk tagihan ini.',
  'Invoice not found':'Tagihan tidak ditemukan.'
}
async function call(path,{body,key,expected}={}){
  let response
  try{
    response=await fetch(path,{method:body?'POST':'GET',body:body&&JSON.stringify(body),
      headers:{...(body&&{'Content-Type':'application/json'}),...(key&&{'Idempotency-Key':key}),...(expected&&{'X-Expected-Recipient':expected})}})
  }catch{throw Error(t('Gateway tidak bisa dihubungi. Pastikan gateway masih berjalan.','The gateway cannot be reached. Check that it is still running.'))}
  if(response.status===401){
    location.replace('/login')
    throw Error(t('Sesi berakhir. Masuk lagi.','Your session has ended. Sign in again.'))
  }
  const data=await response.json().catch(()=>({error:'Service unavailable'}))
  if(!response.ok)throw Object.assign(Error(en?data.error:translations[data.error]||data.error),{code:data.error})
  return data
}
// Runs a button's work once at a time and shows its error next to it.
function run(work,errorBox){
  return async event=>{
    event?.preventDefault()
    const button=event?.submitter||event?.currentTarget
    if(button)button.disabled=true
    if(errorBox)errorBox.textContent=''
    try{await work(event)}
    catch(error){if(errorBox)errorBox.textContent=error.message;else problem(error)}
    finally{if(button)button.disabled=false}
  }
}
function problem(error){
  $('problem').hidden=!error
  $('problem').firstElementChild.textContent=error?error.message+(loaded?' '+t('Angka di bawah berasal dari pembacaan terakhir yang berhasil.','The figures below are from the last successful read.'):''):''
}
$('logout').onclick=run(async()=>{
  await call('/api/logout',{body:{}})
  location.replace('/login')
})

// ---- overview

let loaded=false,methods={},figures
function empty(title){
  return el('div',{class:'empty'},title)
}
// What the table shows of an invoice, so background checks alone do not redraw it.
const listed=row=>[row.id,row.orderRef,row.status,row.missing,row.excess,row.tx]
function invoiceTable(rows,note,manage=false){
  const act=manage&&rows.some(revocable)
  const cell=(name,label,...content)=>el('td',{class:name,...(label&&{'data-label':label})},...content)
  return el('table',{class:act?'list acts':'list'},
    el('thead',{},el('tr',{},
      el('th',{scope:'col'},t('Tagihan','Invoice')),el('th',{scope:'col'},t('Dibuat','Created')),
      el('th',{scope:'col'},t('Jaringan','Network')),el('th',{scope:'col'},'Status'),
      el('th',{scope:'col',class:'num'},t('Nominal','Amount')),act&&el('th',{scope:'col','aria-label':t('Tindakan','Actions')}))),
    el('tbody',{},rows.map(row=>el('tr',{class:'open',onclick:()=>openInvoice(row.id)},
      cell('c-ref','',el('button',{type:'button',class:'ref','aria-label':t('Buka tagihan ','Open invoice ')+short(row.id)},row.orderRef||short(row.id)),row.orderRef&&el('span',{class:'sub'},short(row.id))),
      cell('c-date','',date(row.created),el('span',{class:'sub'},clock(row.created))),
      cell('c-asset','',network(row.chain),!isReal(row.token)&&tag(false)),
      cell('c-state','',state(row)),
      cell('c-amount num','',money(row.units,row.token),note&&el('span',{class:'sub'},note(row))),
      act&&el('td',{class:'c-act'},revocable(row)&&el('button',{type:'button','aria-label':t('Cabut tautan ','Revoke link ')+(row.orderRef||short(row.id)),
        onclick:event=>{event.stopPropagation();revokeLink(row)}},t('Cabut','Revoke')))))))
}
const difference=row=>partial(row)?t('diterima ','received ')+amount(row.received,row.token):late(row)?t('masuk setelah dicabut','arrived after revoking'):over(row)?t('lebih ','over by ')+amount(row.excess,row.token):t('kurang ','short by ')+amount(row.missing,row.token)

function assetBodies(assets){
  const bodies=[]
  const groups=[[true,t('Dana nyata','Real funds'),t('KAS asli di Kaspa Mainnet','Native KAS on Kaspa Mainnet')],
    [false,t('Token uji','Test tokens'),t('tanpa nilai, hanya untuk pengujian','no value, for testing only')]]
  for(const [real,title,text] of groups){
    const rows=assets.filter(asset=>asset.real===real)
    if(!rows.length)continue
    const position=(p,token)=>p.count?[money(p.units,token),el('span',{class:'sub'},count(p.count)+t(' tagihan',p.count===1?' invoice':' invoices'))]:[el('span',{class:'nil'},'0')]
    bodies.push(el('tbody',{},
      el('tr',{class:'group'},el('th',{colspan:5,scope:'rowgroup'},title,el('span',{},text))),
      rows.map(asset=>el('tr',{},
        el('th',{scope:'row'},asset.token,el('span',{class:'sub'},network(asset.chain))),
        el('td',{class:'num','data-label':t('Diterima','Received')},asset.received==='0'?el('span',{class:'nil'},'0'):money(asset.received,asset.token)),
        el('td',{class:'num','data-label':t('Pembayaran','Payments')},count(asset.payments)),
        el('td',{class:'num','data-label':t('Menunggu konfirmasi','Confirming')},el('span',{},position(asset.confirming,asset.token))),
        el('td',{class:'num','data-label':t('Belum dibayar','Awaiting payment')},el('span',{},position(asset.open,asset.token)))))))
  }
  return bodies
}

// Bar heights are approximate by nature, so Number is fine here. Text always uses exact units.
function ceiling(value){
  const power=10**Math.floor(Math.log10(value))
  return [1,2,2.5,5,10].find(step=>step*power>=value)*power
}
function chart(asset,dates){
  const values=asset.daily.map(units=>Number(units)/10**decimals(asset.token)),max=Math.max(...values)
  const card=el('div',{class:'chart'},!asset.real&&el('header',{},el('h3',{},asset.token+' · '+network(asset.chain)),tag(false)))
  if(!max){
    card.append(el('p',{class:'none'},t('Belum ada pembayaran yang terkonfirmasi pada periode ini.','No confirmed payments in this period.')))
    return card
  }
  const top=ceiling(max)
  const tip=el('div',{class:'tip',hidden:true})
  const bars=el('div',{class:'bars'+(asset.real?'':' test')+(dates.length>31?' dense':''),tabindex:0,role:'group',
    'aria-label':asset.token+', '+t('penerimaan per hari. Gunakan panah kiri dan kanan.','received per day. Use the left and right arrow keys.')},
    values.map(value=>{
      const bar=el('i')
      bar.style.height=value?Math.max(2,100*value/top)+'%':'0'
      return el('div',{},bar)
    }))
  if(asset.real){
    const svg=(tag,attrs)=>{
      const node=document.createElementNS('http://www.w3.org/2000/svg',tag)
      for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value)
      return node
    }
    const plot=svg('svg',{viewBox:'0 0 1000 200',preserveAspectRatio:'none','aria-hidden':'true'})
    const gradient=svg('linearGradient',{id:'fill-'+asset.token,x2:0,y2:1})
    gradient.append(svg('stop',{offset:0,'stop-color':'currentColor','stop-opacity':.22}),
      svg('stop',{offset:1,'stop-color':'currentColor','stop-opacity':0}))
    const stroke=svg('linearGradient',{id:'line-'+asset.token,x2:0,y2:1})
    stroke.append(svg('stop',{offset:.2,'stop-color':'currentColor'}),svg('stop',{offset:1,'stop-color':'#e6a337'}))
    plot.append(stroke)
    const step=1000/values.length
    const points=values.map((v,i)=>[(i+.5)*step,200-200*v/top].join(',')).join(' ')
    plot.append(gradient,svg('polygon',{points:step/2+',200 '+points+' '+(1000-step/2)+',200',fill:'url(#fill-'+asset.token+')'}),
      svg('polyline',{points,fill:'none',stroke:'url(#line-'+asset.token+')','stroke-width':2,'vector-effect':'non-scaling-stroke'}))
    bars.classList.add('trend')
    bars.append(plot)
  }
  const spoken=el('span',{role:'status',class:'skip'})
  let active=-1
  function select(i){
    bars.children[active]?.classList.remove('on')
    active=i
    tip.hidden=i<0
    if(i<0)return
    bars.children[i].classList.add('on')
    tip.replaceChildren(el('b',{},amount(asset.daily[i],asset.token)),day(dates[i],{weekday:'short',day:'numeric',month:'short'}))
    const center=(i+.5)/dates.length*bars.clientWidth
    tip.style.left=Math.max(0,Math.min(bars.clientWidth-tip.offsetWidth,center-tip.offsetWidth/2))+'px'
  }
  bars.onpointermove=event=>{
    const box=bars.getBoundingClientRect()
    select(Math.max(0,Math.min(dates.length-1,Math.floor((event.clientX-box.left)/box.width*dates.length))))
  }
  bars.onpointerleave=bars.onblur=()=>select(-1)
  bars.onkeydown=event=>{
    const step={ArrowLeft:-1,ArrowRight:1}[event.key]
    if(!step)return
    event.preventDefault()
    select(active<0?dates.length-1:Math.max(0,Math.min(dates.length-1,active+step)))
    spoken.textContent=tip.textContent
  }
  const filled=dates.map((d,i)=>[d,asset.daily[i]]).filter(([,units])=>units!=='0').reverse()
  card.append(el('div',{class:'plot'},el('div',{class:'top-line'},top.toLocaleString(locale,{maximumFractionDigits:8})+' '+asset.token),bars,tip),
    el('div',{class:'axis'},el('span',{},day(dates[0])),el('span',{},day(dates.at(-1)))),spoken,
    el('details',{},el('summary',{},t('Lihat sebagai tabel','View as table')),el('table',{},
      el('thead',{},el('tr',{},el('th',{scope:'col'},t('Tanggal','Date')),el('th',{scope:'col',class:'num'},t('Diterima','Received')))),
      el('tbody',{},filled.map(([d,units])=>el('tr',{},el('th',{scope:'row'},day(d,{weekday:'short',day:'numeric',month:'short',year:'numeric'})),el('td',{class:'num'},amount(units,asset.token))))))))
  return card
}
function renderOverview(data){
  $('span').textContent=day(data.dates[0],{day:'numeric',month:'short',year:'numeric'})+' – '+day(data.dates.at(-1),{day:'numeric',month:'short',year:'numeric'})
  const selector=$('assetView')
  selector.closest('label').hidden=!methods.bsc
  if(methods.bsc&&!selector.options.length){
    selector.replaceChildren(...data.assets.map(a=>el('option',{value:a.token},a.token+' · '+network(a.chain))))
    if(!methods.nextAddress&&methods.bscAddress)selector.value='USDT'
  }
  const assets=methods.bsc?data.assets.filter(a=>a.token===selector.value):data.assets
  const single=assets.length===1&&assets[0].real
  $('overview').classList.toggle('single',single)
  $('overview').dataset.token=assets[0]?.token||''
  $('visual').hidden=!single||view()!=='overview'||!assets[0].daily.some(v=>v!=='0')
  positionAction()
  $('metrics').hidden=!single
  $('positionsTable').hidden=$('h-assets').hidden=single
  $('daily').hidden=!single&&!assets.some(a=>a.daily.some(value=>value!=='0'))
  if(single){
    const a=assets[0]
    const metric=(title,value,sub)=>el('div',{},el('span',{},title),money(value,a.token),el('small',{},sub))
    const invoices=n=>count(n)+t(' tagihan',n===1?' invoice':' invoices')
    draw($('metrics'),a,()=>[
      metric(t('Total diterima','Received this period'),a.received,count(a.payments)+t(' pembayaran terkonfirmasi',a.payments===1?' confirmed payment':' confirmed payments')),
      metric(t('Menunggu konfirmasi','Confirming'),a.confirming.units,invoices(a.confirming.count)),
      metric(t('Belum dibayar','Outstanding'),a.open.units,invoices(a.open.count))
    ])
  }
  draw($('assets'),data.assets,()=>[$('assets').tHead,...assetBodies(data.assets)])
  draw($('charts'),[data.dates,assets.map(asset=>[asset.chain,asset.daily])],()=>assets.map(asset=>chart(asset,data.dates)))
  // Never credited by themselves: the shop says which order a transfer without its last digits was for.
  $('near').hidden=!data.near?.length
  draw($('nearList'),data.near||[],()=>(data.near||[]).map(item=>entry(amount(item.amount,item.token),
    moment(item.seen)+' · '+(item.orders.length===1
      ?t('Mungkin pesanan ','Possibly order ')+item.orders[0].orderRef+' ('+amount(item.orders[0].units,item.token)+')'
      :t('Bisa untuk ','Could be for ')+count(item.orders.length)+t(' pesanan',' orders')),
    action(t('Cocokkan','Match'),()=>matchTransfer(item)))))
  $('review').hidden=!data.review.count
  draw($('reviewList'),data.review.items.map(listed),()=>invoiceTable(data.review.items,difference))
  $('reviewMore').hidden=data.review.count<=data.review.items.length
  $('reviewMore').textContent=t('Menampilkan '+data.review.items.length+' dari '+data.review.count+'. Untuk melihat sisanya, buka Tagihan dan pilih status Kurang bayar, Lebih bayar, atau Dicabut.','Showing '+data.review.items.length+' of '+data.review.count+'. To see the rest, open Invoices and filter by Underpaid, Overpaid or Revoked.')
  draw($('latest'),data.latest.map(listed),()=>data.latest.length?invoiceTable(data.latest)
    :empty(t('Belum ada tagihan','No invoices yet')))
  const kas=data.kaspa
  $('receiving').hidden=!kas&&!methods.bsc
  $('addresses').hidden=!kas||methods.bsc
  if(methods.bsc)showAddress()
  if(kas)$('addresses').textContent=count(kas.free)+t(' dari ',' of ')+count(kas.total)+t(' tersedia',' available')
  $('retired').hidden=!kas?.retired
  $('retired').firstElementChild.textContent=kas?.retired?t(`${count(kas.retired)} tagihan KAS memakai alamat yang sudah tidak ada di KASPA_ADDRESSES. Tagihan itu tidak dipantau dan tidak masuk hitungan di sini.`,`${count(kas.retired)} KAS invoices use addresses that are no longer in KASPA_ADDRESSES. They are not monitored or counted here.`):''
}
function renderNetworks(assets){
  const chains=[...new Map(assets.map(asset=>[asset.chain,asset])).values()]
  $('networks').replaceChildren(...chains.map(asset=>el('li',{},!asset.real&&tag(false),network(asset.chain))))
  const token=$('filters').elements.token,chosen=token.value
  if(token.options.length===assets.length+1)return
  token.closest('label').hidden=assets.length===1
  token.replaceChildren(token.options[0],...assets.map(asset=>el('option',{value:asset.token},asset.token)))
  token.value=chosen
  if(token.selectedIndex<0)token.selectedIndex=0
}

// ---- invoices

let shown=[],next=null
function paymentTable(rows){
  const header=(title,num=false)=>el('th',{scope:'col',class:num?'num':''},title)
  return el('table',{class:'list ledger'},
    el('thead',{},el('tr',{},header(t('Transaksi','Transaction')),header(t('Diterima','Received')),
      header(t('Jaringan','Network')),header(t('Tagihan','Invoice')),header(t('Nominal','Amount'),true))),
    el('tbody',{},rows.map(row=>el('tr',{class:'open',onclick:()=>openInvoice(row.id)},
      el('td',{class:'c-ref'},el('button',{type:'button',class:'ref',title:row.tx,
        'aria-label':t('Buka tagihan untuk transaksi ','Open invoice for transaction ')+row.tx},short(row.tx))),
      el('td',{class:'c-date'},date(row.created),el('span',{class:'sub'},clock(row.created))),
      el('td',{class:'c-asset'},network(row.chain)),
      el('td',{class:'c-state'},el('span',{class:'mono',title:row.id},row.orderRef||short(row.id)),!isReal(row.token)&&tag(false)),
      el('td',{class:'c-amount num'},money(row.units,row.token))
    ))))
}
function query(extra={}){
  const params=new URLSearchParams()
  for(const [key,value] of [...new FormData($('filters')),...Object.entries(extra)])if(value)params.set(key,value)
  if(params.get('days')==='custom')params.delete('days')
  params.set('zone',zone)
  return '/api/report/'+view()+'?'+params
}
function renderInvoices(total){
  const filtered=[...new FormData($('filters')).values()].some(Boolean)
  $('more').hidden=!next
  $('export').disabled=!total
  if(view()==='payments'){
    $('count').textContent=total?t(`Menampilkan ${count(shown.length)} dari ${count(total)} pembayaran`,`Showing ${count(shown.length)} of ${count(total)} payments`):''
    draw($('results'),['payments',filtered,shown],()=>shown.length?paymentTable(shown)
      :filtered?empty(t('Tidak ada pembayaran yang cocok','No matching payments'))
      :empty(t('Belum ada pembayaran terkonfirmasi','No confirmed payments yet')))
    return
  }
  $('count').textContent=total?t(`Menampilkan ${count(shown.length)} dari ${count(total)} tagihan`,`Showing ${count(shown.length)} of ${count(total)} invoices`):''
  draw($('results'),[filtered,shown.map(listed)],()=>shown.length?invoiceTable(shown,row=>late(row)||over(row)||row.status==='underpaid'?difference(row):null,true)
    :filtered?empty(t('Tidak ada tagihan yang cocok','No matching invoices'))
    :empty(t('Belum ada tagihan','No invoices yet')))
}

// ---- loading. A newer request always wins over an older, slower one.

const attentionGroups=[
  ['goods','products',t('Pesanan lunas menunggu kode','Paid orders waiting for codes')],
  ['manual','subscriptions',t('Tagihan manual jatuh tempo','Manual invoices due')],
  ['blocked','subscriptions',t('Tagihan otomatis tertunda','Automatic billing delays')],
  ['refunds','refunds',t('Pengembalian dana terbuka','Open refunds')],
  ['transfers','payouts',t('Transfer jatuh tempo atau belum diverifikasi','Transfers due or unverified')],
  ['verification','verification',t('Data verifikasi perlu dilengkapi','Verification details needed')],
  ['verificationUpdates','verification',t('Pembaruan verifikasi','Verification updates')],
  ['services','services',t('Pengajuan perlu dilengkapi','Applications needing information')]
]
const attentionTarget=()=>attentionGroups.find(([key,target])=>location.hash==='#'+target+'/'+key)
const taskFilters={
  goods:p=>p.short>0,
  manual:s=>!s.auto&&!s.paused&&s.next<=Date.now(),
  blocked:s=>s.auto&&!s.paused&&['address','amount','mail','quota','network','unpaid'].includes(s.note),
  refunds:r=>['pending','approved'].includes(r.status),
  transfers:r=>['recorded','sending'].includes(r.state)||(r.state==='planned'&&r.due<=Date.now()),
  services:r=>r.status==='needs_info'
}

function matchTransfer(item){
  const kas=item.token==='KAS'
  popup(t('Transfer ini untuk pesanan mana?','Which order was this transfer for?'),
    note(amount(item.amount,item.token)+' · '+moment(item.seen)),
    el('a',{href:(kas?'https://explorer.kaspa.org/txs/':'https://bscscan.com/tx/')+item.tx,target:'_blank',rel:'noopener',class:'mono'},short(item.tx)+' ↗'),
    note(item.orders.length>1?t('Harga pesanan ini sama. Tanyakan TX ID ke pelanggan jika Anda tidak yakin.','These orders have the same price. Ask the customer for the transaction ID if you are not sure.')
      :t('Pastikan pelanggan pesanan ini memang yang mengirim.','Make sure this order’s customer sent it.')),
    editor([choices(t('Pesanan','Order'),'id',[...(item.orders.length>1?[['',t('Pilih pesanan','Choose an order')]]:[]),...item.orders.map(o=>[o.id,o.orderRef+' · '+amount(o.units,item.token)])])],t('Catat sebagai pembayaran','Record as payment'),async d=>{
      const order=item.orders.find(o=>o.id===d.id)
      await call('/api/invoices/'+order.id+'/verify',{body:{hash:item.tx,orderRef:order.orderRef}})
      $('toolbox').close()
      load()
    }),
    action(t('Bukan untuk pesanan, sembunyikan','Not for an order, hide it'),async()=>{
      await call('/api/near',{body:{recipient:item.recipient,tx:item.tx}})
      $('toolbox').close()
      load()
    }))
}

async function loadAttention(mine){
  if(!methods.emailAccount || view()!=='overview')return
  const section=$('attention'),list=$('attention-list')
  try{
    const counts=await call('/api/business/attention')
    if(mine!==turn || view()!=='overview')return
    const groups=attentionGroups.filter(([key])=>counts[key]>0)
    draw(list,counts,()=>groups.map(([key,target,label])=>
      el('a',{href:'#'+target+'/'+key},el('strong',{},count(counts[key])),el('span',{},label),el('span',{'aria-hidden':true},'→'))))
    section.hidden=!groups.length
  }catch{
    if(mine!==turn || view()!=='overview')return
    section.hidden=false
    delete list.dataset.key
    list.replaceChildren(el('p',{},t('Daftar belum tersedia. Muat ulang untuk mencoba lagi.','Unable to load tasks. Refresh to try again.')))
  }
}

let turn=0
const view=()=>attentionTarget()?.[1] || (all('nav a[data-view]').some(a=>a.hash===location.hash)?location.hash.slice(1):'overview')
async function load(){
  const mine=++turn,name=view(),box=name==='overview'?$('overview'):$('results')
  if(['payments','invoices'].includes(name)&&!validRange())return
  box.setAttribute('aria-busy','true')
  try{
    if(name==='swap'){
      if(!$('workspace').querySelector('.merchant-swap'))$('workspace').replaceChildren(merchantSwap())
      problem()
      return
    }
    if(name==='overview')loadAttention(mine)
    const [report,list]=await Promise.all([
      call('/api/report?'+new URLSearchParams({days:$('period').value,zone})),
      ['payments','invoices'].includes(name)&&call(query({totals:name==='payments'?'1':'',limit:String(Math.min(1000,Math.max(50,shown.length)))}))])
    if(mine!==turn)return
    figures=report
    loaded=true
    renderNetworks(report.assets)
    renderOverview(report)
    if(!$('workspace').hidden){
      const nodes=await workspace(name,report)
      if(mine!==turn)return
      $('workspace').replaceChildren(...nodes.filter(Boolean))
      // Email accounts change each address on its own row instead.
      if(name==='settings'&&!methods.emailAccount)$('workspace').prepend($('receiving'))
    }
    if(list){
      shown=list.items;next=list.next;renderInvoices(list.total)
      const totals=$('paymentTotals')
      totals.hidden=name!=='payments'||!list.totals?.length
      totals.replaceChildren(...(list.totals||[]).map(g=>el('div',{},
        el('small',{},t('Diterima','Received')+' · '+network(g.chain)),
        el('strong',{},amount(g.units,g.token)))))
    }
    problem()
    $('updated').textContent=t('Diperbarui ','Updated ')+clock(Date.now())
  }catch(error){if(mine===turn)problem(error)}
  finally{if(mine===turn)box.setAttribute('aria-busy','false')}
}
const desktop=matchMedia('(min-width:940px)')
function positionAction(){
  const overview=view()==='overview'&&$('overview').classList.contains('single')
  const target=overview&&desktop.matches?$('overview'):document.querySelector('main>.head')
  if($('new').parentElement!==target){
    if(target===$('overview'))$('receiving').before($('new'))
    else target.append($('new'))
  }
}
desktop.addEventListener('change',positionAction)
const toggles=all('#visual button')
toggles.forEach((button,index)=>button.onclick=()=>{
  $('daily').classList.toggle('columns',index===1)
  for(const item of toggles)item.setAttribute('aria-pressed',String(item===button))
})
function show(){
  $('visual').hidden=true
  positionAction()
  const name=view()
  $('new').hidden=['swap','payouts','verification'].includes(name)
  $('attention').hidden=true
  $('overview').hidden=name!=='overview'
  const payments=name==='payments'
  $('invoices').hidden=!['payments','invoices'].includes(name)
  $('workspace').hidden=name==='overview'||!$('invoices').hidden
  $('positions').after($('receiving'))
  $('workspace').replaceChildren()
  $('rail').classList.remove('expanded')
  $('menu').setAttribute('aria-expanded','false')
  $('statusFilter').hidden=payments
  $('filters').elements.status.disabled=payments
  $('dateLabel').textContent=payments?t('Diterima','Received'):t('Dibuat','Created')
  $('title').textContent=document.querySelector('nav [data-view="'+name+'"]').textContent
  $('results').replaceChildren()
  delete $('results').dataset.key
  $('count').textContent=''
  $('rangeError').hidden=$('paymentTotals').hidden=true
  $('more').hidden=true
  $('export').disabled=true
  clearTimeout(typing)
  for(const link of all('nav a'))link.dataset.view===name?link.setAttribute('aria-current','page'):link.removeAttribute('aria-current')
  shown=[]
  load()
}
window.addEventListener('hashchange',()=>{show();window.scrollTo(0,0)})
$('period').onchange=load
$('assetView').onchange=()=>renderOverview(figures)
$('refresh').onclick=$('retry').onclick=run(load)
let typing
function validRange(){
  const {days,from,to}=$('filters').elements
  const valid=days.value!=='custom'||(from.value&&to.value&&from.value<=to.value&&from.validity.valid&&to.validity.valid)
  $('rangeError').hidden=!!valid
  if(!valid)$('rangeError').textContent=t('Pilih tanggal awal dan akhir secara berurutan.','Choose a valid start and end date.')
  return valid
}
$('filters').onsubmit=event=>event.preventDefault()
$('filters').oninput=event=>{
  const {days,from,to}=$('filters').elements
  const custom=days.value==='custom'
  $('fromLabel').hidden=$('toLabel').hidden=from.disabled=to.disabled=!custom
  if(custom&&event.target===days&&!from.value&&!to.value){
    to.value=new Date().toLocaleDateString('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'})
    from.value=to.value.slice(0,8)+'01'
  }
  ++turn
  shown=[]
  $('results').replaceChildren()
  delete $('results').dataset.key
  $('results').setAttribute('aria-busy','false')
  $('count').textContent=''
  $('paymentTotals').hidden=$('more').hidden=$('export').disabled=true
  clearTimeout(typing)
  typing=setTimeout(load,event.target.name==='q'?250:0)
}
$('more').onclick=run(async()=>{
  const mine=turn,list=await call(query({before:next}))
  if(mine!==turn)return
  shown=shown.concat(list.items)
  next=list.next
  renderInvoices(list.total)
})
$('export').onclick=run(async()=>{
  if(!validRange())return
  const rows=[],kind=view(),url=query({limit:'1000'})
  const range=new URLSearchParams(url.split('?')[1])
  const stamp=range.has('from')?range.get('from')+'_'+range.get('to'):new Date().toLocaleDateString('en-CA')
  let before=''
  do{
    const list=await call(url+(before?'&before='+encodeURIComponent(before):''))
    rows.push(...list.items)
    before=list.next
  }while(before)
  const received=row=>row.received??(row.status==='paid'||late(row)?row.units:'0')
  const lines=kind==='payments'?
    [['received_utc','transaction_id','invoice_id','order_ref','asset','network','funds','amount','recipient'],
      ...rows.map(row=>[new Date(row.created).toISOString(),row.tx,row.id,row.orderRef,row.token,row.chain,
        isReal(row.token)?'real':'test',plain(row.units,row.token),row.recipient])]:
    [['created_utc','invoice_id','order_ref','asset','network','funds','status','amount','received','missing','excess','paid_utc','transactions'],
    ...rows.map(row=>[new Date(row.created).toISOString(),row.id,row.orderRef,row.token,row.chain,isReal(row.token)?'real':'test',row.status,
      plain(row.units,row.token),plain(received(row),row.token),plain(row.missing??(row.status==='pending'?row.units:'0'),row.token),plain(row.excess??'0',row.token),
      row.paidAt?new Date(row.paidAt).toISOString():'',(row.payments?.map(p=>p.tx)||[row.tx]).filter(Boolean).join(' ')])]
  const link=el('a',{download:'drack-pay-'+kind+'-'+stamp+'.csv',
    href:URL.createObjectURL(new Blob([lines.map(line=>line.join(',')).join('\r\n')+'\r\n'],{type:'text/csv'}))})
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
})
// Session expiry is enforced by the server. Refresh only visible reports.
setInterval(()=>{if($('workspace').hidden&&!document.hidden&&!$('overview').contains(document.activeElement?.closest('.bars')))load()},30000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&$('workspace').hidden)load()})
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()})

// ---- dialogs

for(const dialog of all('dialog')){
  dialog.onclick=event=>{if(event.target===dialog&&dialog.id==='detail'&&event.clientX<dialog.getBoundingClientRect().left)dialog.close()}
  for(const button of all('.close',dialog))button.onclick=()=>dialog.close()
}

// ---- new invoice

const form=$('createForm'),createError=form.querySelector('.error')
// A digital product being sold. Its price is fixed, and the server checks it again.
let requestId,selling=null
// The invoice number this form filled in by itself.
let suggested
// Why the customer sees a slightly higher amount than the price typed here.
const marked=(token,lang)=>lang==='en'?'The customer pays this price plus less than 0.01 '+token+' that marks the order, so payment is recorded automatically.'
  :'Pelanggan membayar harga ini ditambah kurang dari 0,01 '+token+' sebagai penanda pesanan, jadi pembayaran tercatat otomatis.'
function describe(){
  const token=form.elements.token.value,digits=decimals(token)
  $('preview').hidden=!methods.shop||!isReal(token)
  if(!$('preview').hidden){
    $('previewShop').textContent=methods.shop
    $('previewRef').textContent=form.elements.orderRef.value.trim()
    $('previewNetwork').textContent=network(assetOf(token).chain)
    $('previewRecipient').textContent=recipient(token)||'—'
    if(token==='KAS'&&methods.kasPolicy?.enabled)$('previewRecipient').textContent+=t(' · Pencairan manual setelah dipotong ',' · Manual settlement less ')+amount(methods.kasPolicy.fee,'KAS')
    let shown='— '+token
    try{shown=amount(units(form.elements.amount.value,token),token)}catch{}
    $('previewAmount').textContent=shown
  }
  $('amountHelp').textContent=t(`Masukkan nominal di bawah ${count(10**(maxDigits(token)-digits))} ${token} dengan maksimal ${digits} angka desimal.`,`Enter less than ${count(10**(maxDigits(token)-digits))} ${token} with up to ${digits} decimal places.`)
  const needsAddress=!!methods.shop&&!recipient(token)
  $('expected').hidden=!needsAddress
  $('expected').textContent=t('Tambahkan alamat baru untuk ','Add a new address for ')+token+'.'
  $('addAddress').hidden=!needsAddress
  $('submit').hidden=$('submit').disabled=needsAddress
  $('createNotice').classList.toggle('real',isReal(token))
  $('createNotice').firstElementChild.textContent=bscToken(token)
    ?t('Binance-Peg BSC-USD (BEP-20) · '+marked('USDT','id'),'Binance-Peg BSC-USD (BEP-20) · '+marked('USDT','en'))
    :isReal(token)
    ?t('Kaspa Mainnet · ','Kaspa Mainnet · ')+(methods.emailAccount?marked('KAS',en?'en':'id'):t('Satu transfer sesuai nominal. Pembayaran tercatat otomatis.','One transfer for the exact amount. Payment is recorded automatically.'))
    :t('Token uji di '+network(assetOf(token)?.chain)+'. Tidak bernilai dan bukan pembayaran sungguhan.','Test tokens on '+network(assetOf(token)?.chain)+'. They have no value and are not real payment.')
}
const assetOf=token=>figures?.assets.find(asset=>asset.token===token)
function addAddress(token){
  if(methods.bsc){
    $('assetView').value=token
    renderOverview(figures)
  }
  const wallet=$('wallet')
  if(view()!=='overview')location.hash='overview'
  $('overview').hidden=false
  wallet.open=true
  wallet.querySelector('input').focus()
  wallet.scrollIntoView({block:'center'})
}
$('addAddress').onclick=()=>{
  $('create').close()
  if(!['overview','settings'].includes(view()))location.hash='overview'
  addAddress(form.elements.token.value)
}
function openCreate(){
  if(!figures)return
  if(methods.shop&&!methods.bsc&&!methods.nextAddress)return addAddress('KAS')
  form.reset()
  requestId=selling=null
  form.elements.amount.readOnly=false
  suggested=form.elements.orderRef.value=methods.nextNumber||''
  form.elements.orderRef.required=!suggested
  if(suggested)$('refHelp').textContent=t('Terisi otomatis. Ganti jika toko punya nomor sendiri. Pelanggan dapat melihatnya, jadi jangan sertakan data pribadi.','Filled in automatically. Change it if your store has its own numbers. Customers can see it, so leave out personal information.')
  createError.textContent=''
  form.elements.token.closest('label').hidden=!methods.shop&&figures.assets.length===1
  form.elements.token.replaceChildren(...figures.assets.map(asset=>el('option',{value:asset.token},asset.token+' · '+(asset.real?network(asset.chain):t('token uji','test token')))))
  if(methods.bsc)form.elements.token.value=$('assetView').value
  describe()
  $('create').showModal()
  form.elements.amount.focus()
}
$('new').onclick=openCreate
function units(text,token){
  const digits=decimals(token),match=text.trim().match(/^(\d+)(?:[.,](\d+))?$/)
  if(!match)throw Error(t('Masukkan nominal tanpa pemisah ribuan, misalnya 1250,75.','Enter the amount without thousands separators, e.g. 1250.75.'))
  const [,whole,fraction='']=match
  if(fraction.length>digits)throw Error(t(`${token} hanya mendukung ${digits} angka desimal.`,`${token} supports ${digits} decimal places.`))
  const value=BigInt(whole+fraction.padEnd(digits,'0'))
  if(value<=0n)throw Error(t('Nominal harus lebih dari nol.','The amount must be greater than zero.'))
  if(value>=10n**BigInt(maxDigits(token)))throw Error(t(`Nominal harus di bawah ${count(10**(maxDigits(token)-digits))} ${token}.`,`The amount must be below ${count(10**(maxDigits(token)-digits))} ${token}.`))
  return String(value)
}
// The same request id is kept while the form is unchanged, so a retry cannot create a second invoice.
form.oninput=()=>{requestId=null;describe()}
form.onsubmit=run(async()=>{
  const token=form.elements.token.value,body={token,units:units(form.elements.amount.value,token)}
  if(methods.shop&&!recipient(token))throw Error(t('Tambahkan alamat penerima.','Add a receiving address.'))
  let ref=form.elements.orderRef.value.trim()
  // A number the merchant cleared is filled in again.
  if(!ref)ref=suggested=form.elements.orderRef.value=methods.nextNumber||''
  if(ref&&!/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(ref))
    throw Error(t('Awali nomor invoice dengan huruf atau angka. Gunakan huruf A–Z, angka, titik, garis bawah, atau tanda hubung.','Start with a letter or digit. Use letters A–Z, numbers, dots, underscores or hyphens.'))
  if(ref)body.orderRef=ref
  if(selling&&selling.token===token&&selling.units===body.units)body.product=selling.id
  else if(selling)throw Error(t('Harga dan aset produk digital tidak bisa diubah di sini.','The price and asset of a digital product cannot be changed here.'))
  requestId??=crypto.randomUUID()
  const key=requestId,expected=recipient(token)
  const send=()=>call('/api/invoices',{body,key,expected})
  const row=await send().catch(async error=>{
    // Another tab or the API took the suggested number first. A number typed by hand is never changed.
    if(error.code!=='Order reference already used'||ref!==suggested)throw error
    if(requestId!==key||!$('create').open)throw error
    await profile()
    if(requestId!==key||!$('create').open||!methods.nextNumber||methods.nextNumber===ref)throw error
    if(recipient(token)!==expected){
      describe()
      throw Error(t('Alamat penerima berubah. Periksa kembali alamat toko.','Receiving address changed. Check the store address.'))
    }
    body.orderRef=suggested=form.elements.orderRef.value=methods.nextNumber
    describe()
    return send()
  })
  requestId=null
  $('create').close()
  load()
  openInvoice(row.id)
  profile().catch(problem)
},createError)

// ---- one invoice

let current,timer
const detailError=$('detail').querySelector('.error')
$('detail').addEventListener('close',()=>{current=null;clearTimeout(timer)})
function openInvoice(id){
  current=id
  detailError.textContent=''
  draw($('invoice'),id,()=>el('p',{class:'lede'},t('Memuat tagihan…','Loading invoice…')))
  if(!$('detail').open)$('detail').showModal()
  $('detail').scrollTop=0
  return readInvoice(id)
}
async function readInvoice(id){
  clearTimeout(timer)
  try{
    const [row,list]=await Promise.all([call('/api/invoices/'+id),call('/api/report/invoices?q='+id)])
    if(current!==id)return
    // A submitted test-token payment is known to the report before the invoice itself is settled.
    if(row.status==='pending'&&list.items[0]?.status==='confirming')row.status='confirming'
    draw($('invoice'),row,()=>invoiceParts(row))
  }catch(error){if(current===id)detailError.textContent=error.message}
  if(current===id)timer=setTimeout(()=>readInvoice(id),10000)
}
function copy(value){
  return el('button',{type:'button',onclick:async event=>{
    const button=event.currentTarget
    try{await navigator.clipboard.writeText(value);button.textContent=t('Disalin','Copied')}
    catch{detailError.textContent=t('Browser tidak mengizinkan salin otomatis. Pilih teksnya, lalu salin.','The browser blocked copying. Select the text and copy it.')}
  }},t('Salin','Copy'))
}
function fact(label,value,options={}){
  return value?el('div',{},el('dt',{},label),el('dd',{class:options.mono&&'mono'},value,options.mono&&copy(value))):null
}
// A receipt is a snapshot of confirmed transfers, never a checkout link.
function receiptData(row){
  if(row.status!=='paid'||!row.paidAt)return
  const transfers=row.payments?.filter(p=>p.status==='confirmed')??
    (row.tx?[{tx:row.tx,amount:row.units}]:[])
  const total=transfers.reduce((sum,p)=>sum+BigInt(p.amount),0n)
  if(total<BigInt(row.units)||!transfers.length||transfers.some(p=>!p.tx))return
  return {transfers,total:String(total)}
}
function previewReceipt(row,{transfers,total}){
  const real=row.chain==='kaspa-mainnet'||row.chain==='0x38'
  const title=real?t('Bukti pembayaran','Payment receipt'):t('Simulasi · Token uji','Simulation · Test tokens')
  const shop=methods.shop||row.shop||'DRACK Pay'
  const facts=[
    [t('Nomor pesanan','Order number'),row.orderRef],
    [t('Lunas pada','Paid at'),moment(row.paidAt)+' · '+zone],
    [t('Jaringan','Network'),network(row.chain)],
    [t('Nilai tagihan','Invoice amount'),amount(row.units,row.token)],
    ...(BigInt(total)>BigInt(row.units)?[[t('Lebih bayar','Overpayment'),amount(String(BigInt(total)-BigInt(row.units)),row.token)]]:[]),
    [t('ID tagihan','Invoice ID'),row.id],
    [t('Dompet penerima','Receiving wallet'),row.recipient]
  ].filter(([,value])=>value)
  const value=amount(total,row.token)
  const lines=transfers.map(p=>[amount(p.amount,row.token),p.tx])
  const text=['DRACK Pay · '+title,shop,t('Diterima ','Received ')+value,
    ...facts.map(([label,data])=>label+' · '+data),...lines.map(([v,tx])=>v+' · TX ID '+tx)].join('\n')
  const sheet=el('article',{class:'receipt-sheet'},
    el('div',{class:'receipt-brand'},el('img',{src:'/assets/logo.png',width:32,height:32,alt:''}),'DRACK Pay'),
    el('h2',{},title),el('p',{},shop),
    el('div',{class:'receipt-value'},el('small',{},t('Total diterima','Total received')),el('strong',{},value)),
    el('dl',{},facts.map(([label,data])=>el('div',{},el('dt',{},label),el('dd',{},data)))),
    el('h3',{},t('Transfer terkonfirmasi','Confirmed transfers')),
    lines.map(([v,tx])=>el('section',{},el('strong',{},v),el('code',{},'TX ID · '+tx))))
  const notice=el('p',{role:'status'})
  const dialog=el('dialog',{class:'receipt-view','aria-label':title},sheet,
    el('div',{class:'actions'},
      action(t('Cetak / PDF','Print / PDF'),()=>window.print()),
      action(t('Salin bukti','Copy receipt'),async()=>{
        try{await navigator.clipboard.writeText(text);notice.textContent=t('Bukti disalin.','Receipt copied.')}
        catch{notice.textContent=t('Pilih dan salin teks secara manual.','Select and copy the text manually.')}
      }),
      navigator.share&&action(t('Bagikan','Share'),async()=>{
        try{await navigator.share({title,text})}
        catch(e){if(e.name!=='AbortError')notice.textContent=t('Gunakan Salin bukti.','Use Copy receipt.')}
      }),
      action(t('Tutup','Close'),()=>dialog.close())),notice)
  // Print in normal document flow so long lists of transfers can span pages.
  const paper=sheet.cloneNode(true)
  paper.classList.add('receipt-print')
  paper.setAttribute('aria-hidden','true')
  dialog.onclose=()=>{paper.remove();dialog.remove()}
  document.body.append(dialog,paper)
  dialog.showModal()
}
function invoiceParts(row){
  const kas=row.token==='KAS',bsc=row.chain==='0x38',local=row.chain==='0x7a69',sepolia=row.chain==='0xaa36a7'
  const waiting=['pending','underpaid'].includes(row.status)
  const link=(methods.checkout||location.origin)+(row.paymentTag?'/checkout/v2#':'/checkout#')+row.id
  const status=el('p',{class:'help',role:'status'})
  const buttons=[]
  if(waiting)buttons.push(el('button',{type:'button',class:kas||bsc?'primary':null,onclick:async event=>{
      const button=event.currentTarget
      try{await navigator.clipboard.writeText(link);button.textContent=t('Tautan disalin','Link copied')}
      catch{detailError.textContent=t('Buka checkout, lalu salin tautan dari bilah alamat peramban.','Open checkout and copy the link from the address bar.')}
    }},t('Salin tautan','Copy link')),
    el('a',{href:link,target:'_blank',rel:'noopener'},t('Buka checkout','Open checkout')))
  if(row.status==='pending'&&local&&row.local)buttons.unshift(el('button',{type:'button',class:'primary',onclick:run(async()=>{
    await call('/api/invoices/'+row.id+'/local-pay',{body:{}})
    await readInvoice(row.id)
    load()
  },detailError)},t('Bayar dengan token uji','Pay with test tokens')))
  if(row.status==='pending'&&sepolia&&row.registerData)buttons.unshift(el('button',{type:'button',class:'primary',onclick:run(()=>register(row,status),detailError)},t('Daftarkan di Sepolia','Register on Sepolia')))

  const parts=[el('div',{class:'sum'},el('b',{},format(row.units,row.token),' ',el('span',{class:'unit'},row.token)),el('div',{class:'states'},[...state(row).children],tag(kas||bsc)))]
  if(methods.emailAccount)buttons.push(action(t('Tautkan pelanggan','Link customer'),async()=>{
    const clients=await business('customers')
    popup(t('Pelanggan','Customers'),clients.length?editor([choices(t('Pilih pelanggan','Choose customer'),'id',clients.map(c=>[c.id,c.name+' · '+c.email]))],save,async d=>{
      await business('customers',{action:'link',id:d.id,invoice:row.id})
      $('toolbox').close()
      if(view()==='customers')load()
    }):note(t('Tambahkan pelanggan dari menu Pelanggan.','Add a customer from Customers.')))
  }))
  if(waiting)buttons.push(action(t('Kode tombol','Button code'),()=>reveal(t('Sematkan di toko','Embed in store'),'<a href="'+link+'" target="_blank" rel="noopener">DRACK Pay</a>')))
  if(row.status==='paid'){
    const receipt=receiptData(row)
    if(receipt)buttons.push(action(t('Bukti pembayaran','Payment receipt'),()=>previewReceipt(row,receipt)))
    if(methods.emailAccount)buttons.push(action(t('Ajukan pengembalian','Request refund'),()=>refundRequest(row)))
  }
  if(revocable(row))buttons.push(action(t('Cabut tautan','Revoke link'),()=>revokeLink(row)))
  if(partial(row)&&methods.emailAccount)buttons.push(action(t('Ajukan pengembalian','Request refund'),()=>refundRequest(row)))
  if(late(row)&&row.paidAt&&methods.emailAccount)buttons.unshift(el('button',{type:'button',class:'primary',onclick:run(async()=>{
    await call('/api/invoices/'+row.id+'/accept',{body:{}})
    await readInvoice(row.id)
    load()
  },detailError)},t('Terima sebagai lunas','Accept as paid')),action(t('Ajukan pengembalian','Request refund'),()=>refundRequest(row)))
  if(row.product)parts.push(el('p',{class:'order'},t('Produk digital ','Digital product '),el('strong',{},row.product)))
  if(row.orderRef)parts.push(el('p',{class:'order'},t('Pesanan ','Order '),el('strong',{},row.orderRef)))
  if(waiting&&methods.checkout&&navigator.share&&(kas||bsc))buttons.push(el('button',{type:'button',onclick:async()=>{
    try{
      const due=amount(row.missing||row.units,row.token)
      await navigator.share({title:'DRACK Pay',text:t('Tagihan ','Invoice ')+(row.orderRef||short(row.id))+' · '+due+' · '+network(row.chain),url:link})
    }catch(error){if(error.name!=='AbortError')detailError.textContent=t('Gunakan tombol salin tautan.','Use the copy link button.')}
  }},t('Bagikan tautan','Share link')))
  if(over(row))parts.push(el('div',{class:'notice'},el('p',{},t('Diterima ','Received ')+amount(row.received,row.token)+', '+difference(row)+'. '+t('Hubungi pelanggan untuk mengembalikan kelebihan pembayaran.','Arrange a refund with your customer.'))))
  else if(row.status==='underpaid')parts.push(el('div',{class:'notice'},el('p',{},t('Diterima ','Received ')+amount(row.received,row.token)+', '+difference(row)+'. '+t('Pelanggan bisa mengirim kekurangannya ke alamat yang sama.','The customer can send the remainder to the same address.'))))
  if(row.status==='revoked')parts.push(el('div',{class:'notice'},el('p',{},partial(row)
    ?t('Sebagian dana sudah diterima sebelum tautan ini dicabut: ','Part of the amount had arrived before this link was revoked: ')+amount(row.received,row.token)+t('. Kembalikan ke pelanggan atau sepakati langsung dengannya.','. Return it to the customer or settle it with them directly.')
    :late(row)
    ?t('Dana masuk ke dompet toko setelah tautan ini dicabut. Terima sebagai pembayaran pesanan ini, atau kembalikan ke pelanggan.','Money reached the store wallet after this link was revoked. Accept it as payment for this order, or return it to the customer.')
    :t('Tautan ini sudah dicabut. Checkout tidak lagi menampilkan alamat dan nominal.','This link is revoked. The checkout no longer shows an address or amount.'))))
  const qr=typeof invoiceQR==='function' && invoiceQR(row,methods.checkout,en)
  if(qr)parts.push(qr)
  if(buttons.length)parts.push(el('div',{class:'actions'},buttons))
  if(waiting&&row.paymentTag)parts.push(el('p',{class:'help'},t('Bagikan QR atau tautan ini agar DRACK Wallet menyertakan penanda pesanan.','Share this QR or link so DRACK Wallet includes the order reference.')))
  if(waiting&&!row.paymentTag&&row.price&&row.price!==row.units)parts.push(el('p',{class:'help'},t('Harga ','Price ')+amount(row.price,row.token)+t(' ditambah ',' plus ')+amount(String(BigInt(row.units)-BigInt(row.price)),row.token)+t(' sebagai penanda pesanan ini.',' that marks this order.')))
  if(waiting&&row.automatic&&!row.paymentTag)parts.push(el('p',{class:'help'},t('Pembayaran dengan nominal persis tercatat otomatis selama tiga hari sejak checkout terakhir dibuka. Setelah itu, buka checkout lagi atau periksa TX ID di bawah.','A payment of the exact amount is recorded automatically for three days after checkout was last opened. After that, open checkout again or check the transaction ID below.')))
  if(waiting&&row.automatic===false&&!row.paymentTag&&!row.senderBound&&(bsc||row.shared))parts.push(el('p',{class:'help'},t('Ada tautan lain dengan harga yang sama. Supaya pembayarannya tidak tertukar, tautan ini lunas setelah TX ID dimasukkan di checkout atau di bawah.','Another link has the same price. To keep their payments apart, this link is paid once the transaction ID is entered at checkout or below.')))
  if(waiting&&!methods.checkout)parts.push(el('p',{class:'help'},t('Tautan ini hanya terbuka di komputer yang menjalankan gateway. Atur PUBLIC_URL supaya pelanggan bisa membukanya.','This link opens only on the computer running the gateway. Set PUBLIC_URL so customers can open it.')))
  if(row.status==='pending'&&sepolia)parts.push(el('p',{class:'help'},t('Daftarkan sekali dari dompet penerima sebelum membagikan tautan.','Register once from the receiving wallet before sharing the link.')))
  parts.push(status)

  const payments=row.payments||(row.tx?[{tx:row.tx,amount:row.units,seen:row.paidAt,status:row.paidAt?'confirmed':'confirming'}]:[])
  parts.push(el('div',{class:'block'},el('h3',{},t('Pembayaran','Payments')),payments.length
    ?el('ul',{class:'payments'},payments.map(p=>el('li',{},el('span',{class:'amount'},amount(p.amount,row.token)),
      el('span',{},p.status==='confirmed'?t('Terkonfirmasi','Confirmed'):p.confirmations===undefined?t('Menunggu konfirmasi','Confirming')
        :count(p.confirmations)+' / '+count(row.required)+t(' konfirmasi',' confirmations')),
      p.seen&&el('span',{class:'sub'},moment(p.seen)),el('span',{class:'mono'},p.tx,copy(p.tx)))))
    :el('p',{class:'lede'},row.status==='confirming'?t('Transaksi menunggu konfirmasi jaringan.','The transaction is awaiting network confirmation.')
      :t('Belum ada pembayaran.','No payments yet.'))))
  parts.push(el('div',{class:'block'},el('h3',{},t('Rincian','Details')),el('dl',{},
    fact(t('Jaringan','Network'),network(row.chain)),
    fact(t('Dibuat','Created'),moment(row.created)),
    fact(t('Dicabut','Revoked'),moment(row.revokedAt)),
    fact(late(row)?t('Dana diterima','Received'):t('Lunas','Paid'),moment(row.paidAt)),
    kas&&fact(t('Terakhir diperiksa','Last checked'),moment(row.checkedAt)||t('Belum pernah','Not yet')),
    fact(t('ID tagihan','Invoice ID'),row.id,{mono:true}),
    row.settlement&&fact(t('Biaya DRACK Pay','DRACK Pay fee'),amount(row.settlement.fee,'KAS')),
    row.settlement&&fact(t('Nilai bersih · cek pencairan di Pengaturan','Net · track payout in Settings'),amount(row.settlement.net,'KAS')),
    fact(row.settlement?t('Dompet DRACK Pay','DRACK Pay wallet'):kas||bsc?t('Alamat dompet toko','Store wallet address'):t('Alamat penerima','Receiving address'),row.recipient,{mono:true}),
    !kas&&!bsc&&fact(t('Kontrak pembayaran','Payment contract'),row.contract,{mono:true}),
    !kas&&fact(t('Kontrak token','Token contract'),bsc?row.contract:row.tokenAddress,{mono:true}),
    fact(t('Hash blok','Block hash'),row.blockHash,{mono:true}))))
  if(row.status!=='paid'&&!late(row)&&!(kas&&row.status==='confirming')){
    const input=el('input',{required:true,autocomplete:'off',spellcheck:'false',maxlength:66,pattern:kas?'[a-fA-F0-9]{64}':'0x[a-fA-F0-9]{64}',
      placeholder:kas?t('64 karakter, tanpa 0x','64 characters, without 0x'):'0x…'})
    // Keep what is being typed when the panel refreshes itself.
    const typed=$('invoice').querySelector('.verify input')
    if(typed&&typed.dataset.id===row.id)input.value=typed.value
    input.dataset.id=row.id
    parts.push(el('form',{class:'block verify',onsubmit:run(async()=>{
      await call('/api/invoices/'+row.id+'/verify',{body:{hash:input.value.toLowerCase(),orderRef:row.orderRef}})
      await readInvoice(row.id)
      load()
    },detailError)},el('h3',{},t('Periksa transaksi','Check a transaction')),
      el('p',{class:'lede'},row.status==='revoked'?t('Pelanggan terlanjur mengirim? Masukkan TX ID supaya dananya tercatat di sini.','Did the customer already send? Enter the transaction ID to record it here.'):row.automatic?t('Hanya jika pembayaran belum tercatat setelah beberapa menit, misalnya karena nominalnya dikirim dua kali.','Only if the payment is not recorded after a few minutes, for example because the amount was sent twice.'):row.shared?t('Masukkan TX ID untuk memverifikasi pesanan ini.','Enter the transaction ID to verify this order.'):kas?t('DRACK Pay memantau alamat ini secara otomatis. Masukkan ID transaksi hanya jika pembayaran belum muncul setelah beberapa menit.','DRACK Pay monitors this address automatically. Enter the transaction ID only if the payment has not appeared after a few minutes.')
        :t('Tempel hash transaksi jika pembayaran belum tercatat.','Paste the transaction hash if a payment is not recorded yet.')),
      el('div',{class:'inline'},el('label',{},t('ID transaksi','Transaction ID'),input),el('button',{},t('Periksa','Check')))))
  }
  return parts
}
// One order, one transfer: a link can be revoked until its payment shows up. An older KAS invoice
// takes several transfers and can still be revoked while a part is missing.
const revocable=row=>methods.emailAccount&&['pending','underpaid'].includes(row.status)&&(row.chain==='0x38'||row.token==='KAS')
function revokeLink(row){
  popup(t('Cabut tautan ','Revoke link ')+(row.orderRef||short(row.id))+'?',
    note(t('Pelanggan yang membuka tautan ini tidak lagi melihat alamat dan nominal. Tautan yang dicabut tidak bisa diaktifkan lagi.','Customers who open this link no longer see an address or amount. A revoked link cannot be switched on again.')+
      (row.status==='pending'?t(' Nomor pesanannya bisa dipakai untuk tautan baru.',' Its order number can be used for a new link.'):'')),
    note(t('Transfer yang sudah dikirim tidak bisa dihentikan dan tetap masuk ke dompet toko. Pelanggan bisa mengirim TX ID di tautan lama, lalu Anda yang memutuskan.','A transfer that was already sent cannot be stopped and still reaches the store wallet. The customer can submit its transaction ID on the old link, and you decide what happens.')),
    row.status==='underpaid'&&note(t('Dana yang sudah diterima tetap tercatat di tagihan ini: ','What was already received stays recorded on this invoice: ')+amount(row.received,row.token)+'.'),
    editor([],t('Cabut tautan','Revoke link'),async()=>{
      await call('/api/invoices/'+row.id+'/revoke',{body:{}})
      $('toolbox').close()
      if(current===row.id)await readInvoice(row.id)
      load()
    }))
}
// Registering an invoice on Sepolia is signed in the merchant's own browser wallet.
async function register(row,status){
  const wallet=window.ethereum
  if(!wallet)throw Error(t('Dompet Ethereum tidak ditemukan di browser ini.','No Ethereum wallet was found in this browser.'))
  const ask=(method,params=[])=>wallet.request({method,params})
  const ready=async()=>{
    if(current!==row.id)throw Error(t('Tagihan sudah ditutup.','The invoice was closed.'))
    if(await ask('eth_chainId')!==row.chain)throw Error(t('Pilih jaringan Ethereum Sepolia di dompet.','Select Ethereum Sepolia in the wallet.'))
    const [account]=await ask('eth_accounts')
    if(account?.toLowerCase()!==row.recipient)throw Error(t('Pilih akun penerima tagihan di dompet.','Select the invoice receiving account in the wallet.'))
    return account
  }
  await ask('eth_requestAccounts')
  const from=await ready()
  const hash=await ask('eth_sendTransaction',[{from,to:row.contract,data:row.registerData,chainId:row.chain,value:'0x0'}])
  status.textContent=t('Pendaftaran dikirim, menunggu konfirmasi. ','Registration sent, awaiting confirmation. ')+hash
  for(let i=0;i<90;i++){
    await ready()
    const receipt=await ask('eth_getTransactionReceipt',[hash])
    if(receipt){
      if(receipt.status!=='0x1')throw Error(t('Pendaftaran ditolak kontrak. Mungkin tagihan ini sudah terdaftar.','The contract rejected the registration. The invoice may already be registered.'))
      status.textContent=t('Tagihan terdaftar. Tautan checkout siap dibagikan.','Invoice registered. The checkout link is ready to share.')
      return
    }
    await new Promise(resolve=>setTimeout(resolve,3000))
  }
  throw Error(t('Belum terkonfirmasi. Periksa dompet sebelum mencoba lagi.','Not confirmed yet. Check your wallet before trying again.'))
}

function showAddress(){
  const token=$('assetView').value||'KAS',address=recipient(token)
  $('receiver').hidden=false
  $('receiver').textContent=token+' · '+(address||t('Perlu alamat baru','New address required'))
  $('new').textContent=address||methods.bsc?t('Buat tautan pembayaran','Create payment link'):t('Tambah alamat penerima','Add receiving address')
  if(methods.bsc)updateWallet(token)
}
let updateWallet
async function profile(){
  methods=await call("/api/methods")
  $("qris-sandbox").hidden=!methods.qrisSandbox
  if(!methods.shop)return
  document.querySelector(".brand span").textContent=methods.shop
  if(!$('wallet').childElementCount)updateWallet=walletForm($('wallet'),false,methods.emailAccount,methods.bsc)
  showAddress()
}
profile().then(show).catch(problem)

// Merchant workspace
$('menu').onclick=()=>$('menu').setAttribute('aria-expanded',String($('rail').classList.toggle('expanded')))
$('navigation').onclick=e=>{if(e.target.closest('a')&&$('rail').classList.contains('expanded'))$('menu').click()}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('rail').classList.contains('expanded'))$('menu').click()})
const business=(name,body)=>call('/api/business/'+name,{body})
const note=text=>el('p',{},text)
const box=(label,...nodes)=>el('div',{class:'box'},el('h2',{},label),...nodes)
const action=(label,onclick)=>el('button',{type:'button',onclick:run(onclick)},label)
const entry=(title,sub,...actions)=>el('div',{class:'entry'},el('div',{},el('strong',{},title),el('small',{},sub)),...actions)
const field=(label,name,type='text',props={})=>el('label',{},label,el('input',{name,type,required:true,maxlength:80,...props}))
const choices=(label,name,items)=>el('label',{},label,el('select',{name,required:true},items.map(([value,text])=>el('option',{value},text))))
const external=(href,text)=>el('a',{href,target:'_blank',rel:'noopener'},text+' ↗')
const save=t('Simpan','Save'),removeText=t('Hapus','Delete')
function editor(fields,label,submit){
  const error=el('p',{class:'error',role:'alert'})
  const f=el('form',{},fields,el('button',{class:'primary'},label))
  f.onsubmit=run(async()=>{await submit(Object.fromEntries(new FormData(f)))},error)
  return el('div',{},f,error)
}
function popup(title,...contents){
  const dialog=$('toolbox')
  dialog.replaceChildren(box(title,...contents,action(t('Tutup','Close'),()=>dialog.close())))
  dialog.onclose=()=>dialog.replaceChildren()
  if(!dialog.open)dialog.showModal()
}
function reveal(title,value){
  const copy=el('textarea',{readonly:true,'aria-label':title},value)
  popup(title,copy,action(t('Salin','Copy'),async e=>{
    copy.select()
    await navigator.clipboard.writeText(value)
    e.target.textContent=t('Disalin','Copied')
  }))
}
async function change(kind,data){
  const result=await business(kind,data)
  if(result.secret)reveal(t('Simpan sekarang. Kunci hanya ditampilkan sekali.','Save now. This key is shown only once.'),result.secret)
  await load()
}
function refundRequest(row){
  popup(t('Pengembalian dana','Refund')+' · '+row.orderRef,
    note(t('Catat permintaan. Transfer dilakukan sendiri dari dompet toko.','Record the request. Transfer funds separately from your wallet.')),
    editor([field(t('Nominal','Amount')+' · '+row.token,'amount','text',{inputmode:'decimal'}),field(t('Alasan','Reason'),'name')],save,async d=>{
      await business('refunds',{invoice:row.id,name:d.name,units:units(d.amount,row.token)})
      $('toolbox').close()
      $('detail').close()
      if(view()==='refunds')load()
      else location.hash='refunds'
    }))
}
async function analytics(report){
  const days=report.days,now=Date.now(),span=days*86400000
  const rows=[]
  let before=''
  do{
    const page=await call('/api/report/invoices?'+new URLSearchParams({limit:1000,...(before?{before}:{})}))
    rows.push(...page.items)
    before=page.next
  }while(before&&rows.at(-1)?.created>=now-2*span)
  const period=choices(t('Periode','Period'),'range',[7,30,90].map(n=>[n,n+t(' hari',' days')]))
  period.lastChild.value=days
  period.lastChild.onchange=e=>{$('period').value=e.target.value;load()}
  const groups=report.assets.map(a=>{
    const cohort=n=>rows.filter(r=>r.token===a.token&&r.status!=='revoked'&&r.created>=now-(n+1)*span&&r.created<now-n*span)
    const current=cohort(0),prev=cohort(1)
    const paid=list=>list.filter(r=>r.status==='paid')
    const rate=list=>list.length?(100*paid(list).length/list.length).toLocaleString(locale,{maximumFractionDigits:1})+'%':'—'
    const total=list=>amount(paid(list).reduce((sum,r)=>sum+BigInt(r.units),0n).toString(),a.token)
    return box(a.token+' · '+network(a.chain),note(t('Persentase tagihan lunas','Paid invoice rate')),
      el('div',{class:'big'},rate(current)),el('progress',{max:current.length||1,value:paid(current).length}),
      entry(t('Periode ini','Current period'),paid(current).length+' / '+current.length,total(current)),
      entry(t('Periode sebelumnya','Previous period'),paid(prev).length+' / '+prev.length,total(prev)),
      ...['pending','confirming','underpaid'].map(s=>entry(statusName(s),current.filter(r=>r.status===s).length)))
  })
  return [el('div',{class:'tools'},period,note(t('Berdasarkan waktu pembuatan dan nilai tagihan.','By invoice creation time and face value.'))),el('div',{class:'pair'},groups)]
}
function payoutWorkspace(data,submit,list,focus){
  const now=Date.now(),open=data.filter(r=>r.state==='planned')
  const due=open.filter(r=>r.due<=now)
  const amountOf=r=>amount(r.units,r.token)
  const row=r=>entry(r.ref+' · '+amountOf(r),moment(r.due)+' · '+network(r.chain),
    action(t('Rincian','Details'),()=>{
      const ready=r.state==='planned'&&r.due<=Date.now()
      const details=[note(r.ref+' · '+network(r.chain)),el('strong',{},amountOf(r)),el('code',{},r.recipient)]
      if(ready){
        details.push(walletQR({...r,status:'pending'},en),
          note(t('Cocokkan alamat dan nominal di dompet sebelum mengirim. Jika sudah dikirim, cukup catat TX ID.','Check the wallet address and amount before sending. If already sent, record the TX ID only.')),
          editor([field('TX ID','tx','text',{spellcheck:'false',maxlength:66})],t('Catat TX ID','Record TX ID'),async d=>{
            await submit({action:'record',id:r.id,tx:d.tx.trim()})
            $('toolbox').close()
          }))
      }
      if(r.state==='sending'&&r.send){
        const {send}=r
        details.push(note(send.failed?t('Transaksi ini gagal di jaringan. Tidak ada yang terkirim, dan transfer bisa dibuka lagi.','This transaction failed on the network. Nothing was sent, and the transfer can be unlocked.')
            :t('Terkunci karena mungkin sudah dikirim. Jangan kirim ulang. DRACK Pay mengecek jaringan secara otomatis.','Locked because it may have been sent. Do not send it again. DRACK Pay checks the network automatically.')),
          entry(t('Dikirim dari dompet','Sent from wallet'),send.from+' · '+moment(send.at)),
          send.tx&&external('https://bscscan.com/tx/'+send.tx,t('Lihat transaksi','View transaction')),
          action(t('Cek jaringan sekarang','Check the network now'),async()=>{
            await submit({action:'settle',send:send.id})
            $('toolbox').close()
          }),
          !send.failed&&editor([field(t('TX ID dari dompet','TX ID from the wallet'),'tx','text',{spellcheck:'false',maxlength:66,value:send.tx})],t('Cari dengan TX ID ini','Look for this TX ID'),async d=>{
            await submit({action:'sent',send:send.id,tx:d.tx.trim()})
            $('toolbox').close()
          }),
          send.failed||send.unlock<=Date.now()?action(t('Buka kunci','Unlock'),async()=>{
            if(!confirm(t('Pastikan tidak ada transaksi tertunda ke alamat ini di riwayat dompet Anda. Buka kunci agar transfer bisa dikirim lagi?','Make sure your wallet history shows no pending transaction to this address. Unlock so that the transfer can be sent again?')))return
            await submit({action:'unlock',send:send.id})
            $('toolbox').close()
          }):note(t('Jika transfer ini ternyata tidak dikirim, kuncinya bisa dibuka setelah ','If this transfer turns out not to be sent, it can be unlocked after ')+moment(send.unlock)+'.'))
      }
      if(r.interval)details.push(note(t('Interval ','Interval ')+r.interval+t(' hari',' days')))
      if(r.tx){
        const explorer=r.token==='KAS'?'https://explorer.kaspa.org/txs/':'https://bscscan.com/tx/'
        details.push(external(explorer+r.tx,t('Lihat transaksi','View transaction')))
        if(r.proof){
          details.push(entry(t('Terverifikasi','Verified'),moment(r.proof.at)),entry('TX ID',r.tx),
            entry(t('Dompet pengirim','Sending wallet'),r.proof.from),entry(t('Hash blok','Block hash'),r.proof.blockHash))
          if(r.proof.previous)details.push(entry(t('TX ID sebelumnya','Previous TX ID'),r.proof.previous))
        }else{
          details.push(note(t('Belum terverifikasi. Gunakan TX ID transfer dari alamat toko yang terdaftar.','Unverified. Use a TX ID from a registered store wallet.')),
            editor([field('TX ID','tx','text',{value:r.tx,spellcheck:'false',maxlength:66})],
            t('Verifikasi di blockchain','Verify on-chain'),async d=>{
              const tx=d.tx.trim()
              if(tx.toLowerCase()!==r.tx&&!confirm(t('Ganti TX ID jika transaksi cocok?','Replace TX ID if the transaction matches?')))return
              await submit({action:'verify',id:r.id,original:r.tx,tx})
              $('toolbox').close()
            }))
        }
      }
      if(r.state==='planned')details.push(action(t('Batalkan jadwal','Cancel schedule'),async()=>{
        if(confirm(t('Batalkan jadwal ini?','Cancel this schedule?'))){
          await submit({action:'cancel',id:r.id})
          $('toolbox').close()
        }
      }))
      popup(t('Transfer dompet','Wallet transfer'),...details)
    }))
  const start=field(t('Jadwal lokal','Local schedule'),'due','datetime-local',{value:new Date(now-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16)})
  const interval=choices(t('Ulangi','Repeat'),'interval',[[0,t('Sekali','Once')],...[7,30,90].map(n=>[n,t('Setiap ','Every ')+n+t(' hari',' days')])])
  const csv=el('textarea',{name:'csv',required:true,rows:4,spellcheck:'false',maxlength:6000,placeholder:'ref,token,amount,address'})
  const file=el('input',{type:'file',accept:'.csv,text/csv',onchange:async()=>{
    const f=file.files[0]
    if(!f)return
    csv.value=''
    try{if(f.size>8192)throw Error();csv.value=await f.text()}
    catch{problem(Error(t('Pilih CSV maksimal 8 KB.','Select a CSV up to 8 KB.')))}
  }})
  const addRecipient=action(t('Tambah penerima','Add recipient'),()=>{
    popup(t('Penerima baru','New recipient'),editor([
      field(t('Referensi unik','Unique reference'),'ref','text',{maxlength:40,pattern:'[A-Za-z0-9][A-Za-z0-9._\\-]{0,39}'}),
      choices(t('Aset','Asset'),'token',[['KAS','KAS · Kaspa'],['USDT','USDT · BEP-20']]),
      field(t('Nominal','Amount'),'value','text',{inputmode:'decimal',maxlength:26}),
      field(t('Alamat penerima','Recipient address'),'recipient','text',{spellcheck:'false',maxlength:80})
    ],t('Tambahkan ke daftar','Add to list'),d=>{
      if(!/^(kaspa:[a-z0-9]{60,65}|0x[a-fA-F0-9]{40})$/.test(d.recipient.trim()))throw Error(t('Periksa alamat.','Check the address.'))
      units(d.value,d.token)
      csv.value=[csv.value.trim(),[d.ref,d.token,d.value.trim().replace(',','.'),d.recipient.trim()].join(',')].filter(Boolean).join('\n')
      $('toolbox').close()
      csv.focus()
    }))
  })
  const plan=editor([el('label',{class:'wide'},t('Impor CSV','Import CSV'),file),
    el('label',{class:'wide'},t('Referensi, aset, nominal, alamat','Reference, asset, amount, address'),csv),start,interval],
    t('Tinjau daftar','Review batch'),d=>{
      const items=d.csv.trim().split(/\r?\n/).filter((line,i)=>i||line.trim().toLowerCase()!=='ref,token,amount,address').map(line=>{
        const fields=line.split(',').map(v=>v.trim())
        if(fields.length!==4||!['KAS','USDT'].includes(fields[1]))throw Error(t('Periksa kolom CSV dan aset.','Check CSV columns and asset.'))
        const [ref,token,value,recipient]=fields
        return {ref,token,recipient,units:units(value,token)}
      })
      if(!items.length||items.length>50)throw Error(t('Masukkan 1–50 transfer.','Enter 1–50 transfers.'))
      const due=new Date(d.due).getTime(),interval=Number(d.interval)
      const totals=['KAS','USDT'].map(token=>({token,units:String(items.filter(r=>r.token===token).reduce((n,r)=>n+BigInt(r.units),0n))})).filter(r=>r.units!=='0')
      popup(t('Periksa transfer','Review transfers'),note(moment(due)+' · '+zone),el('strong',{},totals.map(amountOf).join(' · ')),
        ...items.map(r=>entry(r.ref+' · '+amountOf(r),r.recipient)),
        editor([],t('Simpan jadwal','Save schedule'),async()=>{
          await submit({action:'plan',items,due,interval})
          $('toolbox').close()
        }))
    })
  const usdt=due.filter(r=>r.token==='USDT').slice(0,50)
  const wallet=usdt.length>0&&box(t('Kirim dari dompet browser','Send from browser wallet'),
    note(t('Anda menyetujui di dompet sendiri. TX ID dan status dicatat otomatis setelah jaringan mengonfirmasi.','You approve in your own wallet. TX IDs and status are recorded automatically once the network confirms.')),
    el('strong',{},amount(String(usdt.reduce((n,r)=>n+BigInt(r.units),0n)),'USDT')+' · '+usdt.length+t(' penerima',' recipients')),
    action(t('Kirim ','Send ')+usdt.length+t(' transfer USDT',' USDT transfers'),async()=>{
      const {payFromWallet}=await import('./payout-wallet.js')
      await payFromWallet({el,t,note,entry,action,choices,popup,dialog:$('toolbox'),amount,short,business,reload:load,address:methods.bscAddress,rows:usdt})
    }))
  if(focus)return [wallet,list(focus[2],data.map(row)),data.length===300&&note(t('Menampilkan hingga 300 transfer yang perlu ditindaklanjuti.','Showing up to 300 transfers that need attention.'))]
  return [box(t('Siapkan transfer','Prepare transfers'),
    note(t('KAS di Kaspa atau USDT di BNB Smart Chain. Gunakan titik desimal dan satu baris per penerima, maksimal 50 baris.','KAS on Kaspa or USDT on BNB Smart Chain. Use a decimal point and one row per recipient, up to 50 rows.')),
    note(t('USDT bisa dikirim sekaligus dari dompet browser, KAS lewat QR satu per satu. Jadwal berikutnya dibuat setelah transfer tercatat.','Send USDT in one go from a browser wallet, and KAS one by one with a QR code. The next date is scheduled once a transfer is recorded.')),
    addRecipient,el('a',{download:'drack-payouts.csv',href:'data:text/csv;charset=utf-8,ref%2Ctoken%2Camount%2Caddress%0A'},t('Unduh format CSV','Download CSV template')),plan),
    wallet,data.some(r=>r.state==='sending')&&list(t('Sedang dikirim, terkunci','Being sent, locked'),data.filter(r=>r.state==='sending').map(row)),
    list(t('Siap dikirim','Due now'),due.map(row)),list(t('Terjadwal','Scheduled'),open.filter(r=>r.due>now).map(row)),
    list(t('TX ID tercatat','Recorded transfers'),data.filter(r=>r.state==='recorded').map(row)),
    list(t('Terverifikasi di blockchain','Verified on-chain'),data.filter(r=>r.state==='verified').map(row)),
    list(t('Dibatalkan','Cancelled'),data.filter(r=>r.state==='cancelled').map(row))]
}

function editAddress({token,chain}){
  const {form,update}=addressForm(methods.bsc)
  update(token)
  popup(token+' · '+network(chain),
    recipient(token)&&note(t('Tagihan yang sudah dibuat tetap memakai alamat lama.','Existing invoices keep the old address.')),form)
}

async function storePanel(){
  const title=t('Subdomain toko','Store subdomain')
  const {name,enabled}=await business('storefront')
  if(!name){
    const input=field(t('Nama subdomain','Subdomain'),'name','text',{placeholder:'kopi-senja',maxlength:32,minlength:3,autocomplete:'off'})
    const preview=note('kopi-senja.drackpay.online')
    input.oninput=e=>{preview.textContent=e.target.value.trim().toLowerCase()+'.drackpay.online'}
    return box(title,note(t('Pilih sekali untuk toko ini. Semua produk yang diterbitkan akan tampil di halaman toko.',
      'Choose once for this store. All published products will appear on the storefront.')),
      editor([input,preview],t('Buat alamat','Create address'),async d=>{
        const domain=d.name.trim().toLowerCase()+'.drackpay.online'
        if(confirm(t('Gunakan alamat permanen ','Use permanent address ')+domain+'?'))await change('storefront',{action:'claim',name:d.name})
      }))
  }
  const domain=name+'.drackpay.online',url='https://'+domain+'/',fallback='https://pay.drackpay.online/toko/'+name
  const share=href=>entry(href,t('Halaman toko','Storefront'),external(href,t('Lihat','View')),action(t('Bagikan','Share'),()=>reveal(title,href)))
  const state=note(enabled?t('Memeriksa subdomain…','Checking subdomain…'):t('Halaman toko disembunyikan.','Storefront hidden.'))
  const panel=box(title,entry(domain,'',action(enabled?t('Sembunyikan','Hide'):t('Tampilkan','Show'),()=>change('storefront',{action:'visibility',enabled:!enabled}))),state)
  if(enabled){
    panel.append(share(fallback))
    fetch(url,{method:'HEAD',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(5000)}).then(r=>{
      if(!r.ok||r.headers.get('X-Drack-Store')!==name)throw Error()
      state.replaceWith(share(url))
    }).catch(()=>{state.textContent=t('Subdomain belum terhubung. Gunakan tautan toko di bawah.','Subdomain unavailable. Use the store link below.')})
  }
  return panel
}

async function workspace(kind,report){
  if(kind==='analytics')return analytics(report)
  if(kind==='settings')return [box(methods.shop||'DRACK Pay',...report.assets.map(a=>entry(a.token,network(a.chain),
    el('span',{class:'address'},recipient(a.token)||t('Belum ada alamat','No address yet')),
    methods.emailAccount&&action(recipient(a.token)?t('Ganti alamat','Change address'):t('Tambah alamat','Add address'),()=>editAddress(a)))),el('a',{href:'#team'},t('Kelola tim','Manage team'))),methods.emailAccount&&await merchantSettlement(),methods.emailAccount&&await storePanel()]
  if(!methods.emailAccount)return [box(t('Akun email diperlukan','Email account required'),note(t('Masuk dengan email merchant untuk mengakses menu ini.','Sign in with a merchant email to access this page.')))]
  if(kind==='verification'){
    const [ui,items]=await Promise.all([import('./verification.js'),business(kind)])
    return [ui.merchantPanel(items,en,d=>change(kind,d),attentionTarget()?.[0])]
  }
  const focus=attentionTarget()
  const allRows=await business(kind,focus?.[0]==='transfers'?{action:'attention'}:undefined)
  const data=focus?allRows.filter(taskFilters[focus[0]]):allRows
  const submit=d=>change(kind,d)
  const remove=r=>action(removeText,()=>{if(confirm(t('Hapus data ini?','Delete this record?')))return submit({action:'remove',id:r.id,email:r.email})})
  const list=(label,items)=>box((focus?.[2]||label)+' · '+items.length,
    focus&&el('a',{href:'#'+kind},t('Tampilkan semua','Show all')),
    ...(items.length?items:[note(t('Belum ada data.','No records yet.'))]))
  if(kind==='payouts')return payoutWorkspace(data,submit,list,focus)
  const email=field('Email','email','email',{maxlength:254})
  const price=[choices(t('Aset','Asset'),'token',report.assets.map(a=>[a.token,a.token])),field(t('Nominal','Amount'),'amount','text',{inputmode:'decimal'})]
  const priceData=d=>({token:d.token,units:units(d.amount,d.token)})
  if(kind==='customers')return [
    box(t('Pelanggan baru','New customer'),editor([field(t('Nama','Name'),'name'),email],save,submit)),
    list(t('Daftar pelanggan','Customers'),data.map(c=>entry(c.name,c.email,!!c.invoices?.length&&action(t('Tagihan','Invoices')+' · '+c.invoices.length,async()=>{
      const rows=[]
      for(let i=0;i<c.invoices.length;i+=5)rows.push(...await Promise.all(c.invoices.slice(i,i+5).map(id=>call('/api/invoices/'+id))))
      popup(c.name,...rows.map(r=>entry(r.orderRef,amount(r.units,r.token)+' · '+statusName(r.status),
        action(t('Detail','Details'),()=>{$('toolbox').close();openInvoice(r.id)}),
        action(t('Lepas','Unlink'),async()=>{
          if(!confirm(t('Lepas tagihan dan cabut tautan portal?','Unlink invoice and revoke portal link?')))return
          await submit({action:'unlink',id:c.id,invoice:r.id})
          $('toolbox').close()
        }))),
        note(t('Siapa pun yang memiliki tautan dapat membuka semua tagihan di atas selama 24 jam. Tautan baru menggantikan yang lama.','Anyone with the link can open the invoices above for 24 hours. New links replace older ones.')),
        action(t('Buat tautan portal','Create portal link'),async()=>{
          const {url}=await business(kind,{action:'portal',id:c.id,snapshot:c.snapshot})
          reveal(t('Bagikan hanya kepada pelanggan ini','Share only with this customer'),url)
          load()
        }),
        c.expires&&action(t('Cabut tautan','Revoke link'),async()=>{
          await submit({action:'revoke',id:c.id});$('toolbox').close()
        }))
    }),remove(c))))]
  if(kind==='products'){
    const sell=p=>{
      openCreate()
      form.elements.token.value=p.token
      form.elements.amount.value=plain(p.units,p.token).replace(/0+$/,'').replace(/\.$/,'')
      if(p.digital){
        selling=p
        form.elements.amount.readOnly=true
      }
      describe()
      form.elements.orderRef.focus()
    }
    const lines=(label,name,props={})=>el('label',{class:'wide'},label,el('textarea',{name,required:true,rows:5,spellcheck:'false',...props}))
    // A request body holds 2 KB, so a long list goes up in parts. Sending a part twice adds nothing.
    const addCodes=async(id,text)=>{
      const codes=[...new Set(text.split('\n').map(line=>line.trim()).filter(Boolean))]
      let part=[],added=0
      const send=async()=>{
        if(part.length)added+=(await business(kind,{action:'codes',id,codes:part})).added
        part=[]
      }
      for(const code of codes){
        if(part.length===100||JSON.stringify([...part,code]).length>1700)await send()
        part.push(code)
      }
      await send()
      return {added,skipped:codes.length-added}
    }
    const askCodes=p=>popup(t('Tambah kode','Add codes')+' · '+p.name,note(t('Satu kode per baris. Setiap kode dikirim ke satu pembeli saja. Kode yang sudah ada dilewati.','One code per line. Each code goes to one buyer only. Codes already listed are skipped.')),
      editor([lines(t('Kode','Codes'),'codes',{rows:8,placeholder:'ABCD-1234\nEFGH-5678'})],save,async d=>{
        const {added,skipped}=await addCodes(p.id,d.codes)
        await load()
        popup(t('Kode tersimpan','Codes saved'),note(count(added)+t(' kode ditambahkan',' codes added')+(skipped?', '+count(skipped)+t(' sudah ada sebelumnya.',' were already listed.'):'.')))
      }))
    const askText=p=>popup(t('Ubah isi','Edit content')+' · '+p.name,note(t('Pembeli yang sudah menerima isi lama tetap melihat isi lama.','Buyers who already received the old content keep seeing it.')),
      editor([el('label',{class:'wide'},t('Tautan atau teks','Link or text'),el('textarea',{name:'content',required:true,rows:5,maxlength:1000},p.content))],save,async d=>{await submit({action:'text',id:p.id,content:d.content});$('toolbox').close()}))
    const orders=async p=>{
      const rows=await business(kind,{action:'orders',id:p.id})
      popup(p.name,...(rows.length?rows.map(r=>entry(r.orderRef||short(r.invoice),
        r.content!==null?t('Terkirim ','Delivered ')+moment(r.delivered)+(p.digital==='codes'?' · '+r.content:''):r.short?t('Lunas, menunggu kode baru','Paid, waiting for a new code'):statusName(r.status),
        action(t('Detail','Details'),()=>{$('toolbox').close();openInvoice(r.invoice)}))):[note(t('Belum ada pesanan.','No orders yet.'))]))
    }
    const type=choices(t('Yang diterima pembeli','What the buyer receives'),'digital',[['',t('Produk biasa','Regular product')],['codes',t('Kode sekali pakai','One-time codes')],['text',t('Tautan atau teks','Link or text')]])
    const content=lines(t('Isi untuk pembeli','Content for the buyer'),'content',{maxlength:1000,placeholder:'https://…'})
    const kindOf=type.querySelector('select'),area=content.querySelector('textarea')
    const toggle=()=>{content.hidden=area.disabled=kindOf.value!=='text'}
    kindOf.required=false
    kindOf.onchange=toggle
    toggle()
    const publicOrders=focus?[]:await business('orders')
    const publish=p=>change('orders',{id:p.id,published:!p.published})
    const link=p=>'https://pay.drackpay.online/product#'+p.id
    const history=publicOrders.filter(o=>o.state==='issued')
    const activity=el('button',{type:'button',id:'orderNotice',hidden:true,onclick:run(load)})
    activity.dataset.refs=history.map(o=>o.ref).join(',')
    const regular=p=>entry(p.name,amount(p.units,p.token),
      p.published&&action(t('Bagikan','Share'),()=>reveal(p.name,link(p))),
      p.published&&external(link(p),t('Lihat','View')),
      action(p.published?t('Nonaktifkan','Unpublish'):t('Terbitkan','Publish'),async()=>{
        if(!p.published&&!recipient(p.token))throw Error(t('Tambahkan dompet penerima di Pengaturan.','Add a receiving wallet in Settings.'))
        await publish(p)
        if(!p.published)reveal(p.name,link(p))
      }),
      action(t('Tagihan langsung','Direct invoice'),()=>sell(p)),remove(p))
    return [
      !focus&&box(t('Produk baru','New product'),note(t('Produk digital muncul di halaman checkout pembeli setelah pembayarannya terkonfirmasi.','A digital product appears on the buyer\'s checkout page once the payment is confirmed.')),
        editor([field(t('Nama produk','Product name'),'name'),...price,type,content],save,async d=>{
          const {id}=await business(kind,{name:d.name,...priceData(d),...(d.digital&&{digital:d.digital,content:d.content})})
          await load()
          if(d.digital==='codes')askCodes({id,name:d.name})
        })),
      !focus&&activity,
      list(t('Katalog','Catalog'),data.map(p=>{
        if(!p.digital)return regular(p)
        const left=Math.max(0,p.free-p.held),codes=p.digital==='codes'
        const row=entry(p.name,amount(p.units,p.token),(!codes||left>0)&&action(t('Buat tautan','Create link'),()=>sell(p)),
          codes?action(t('Tambah kode','Add codes'),()=>askCodes(p)):action(t('Ubah isi','Edit content'),()=>askText(p)),
          action(t('Pesanan','Orders'),()=>orders(p)),
          codes&&left>0&&!p.held&&action(t('Kosongkan stok','Clear stock'),()=>{if(confirm(t('Hapus semua kode yang belum terjual?','Delete all unsold codes?')))return submit({action:'clear',id:p.id})}),remove(p))
        row.firstChild.append(el('div',{class:'auto'},el('span',{class:'state '+(codes&&!left?'over':'paid')},codes?left?count(left)+t(' kode tersedia',' codes available'):t('Stok habis','Out of stock'):t('Tautan atau teks','Link or text')),
          el('small',{},count(p.sold)+t(' terkirim',' delivered')),p.held>0&&el('small',{},count(p.held)+t(' menunggu pembayaran',' awaiting payment')),
          p.short>0&&el('small',{class:'wait'},count(p.short)+t(' pembeli sudah membayar dan menunggu kode. Tambahkan kode, lalu terkirim otomatis.',' buyers have paid and are waiting for a code. Add codes and they are delivered automatically.'))))
        return row
      })),
      !focus&&list(t('Riwayat pesanan · 7 hari','Order history · 7 days'),history.map(o=>entry(o.name+' · '+amount(o.units,o.token),o.ref+' · '+moment(o.created),action(t('Lihat tagihan','View invoice'),()=>openInvoice(o.invoice)))))]
  }
  if(kind==='subscriptions'){
    function history(plan,who){
      const list=el('div',{class:'periods'})
      const message=el('p',{role:'status'})
      let before=null
      const more=el('button',{type:'button'},t('Muat periode sebelumnya','Load earlier periods'))
      more.onclick=run(async()=>{
        message.textContent=t('Memuat tagihan…','Loading invoices…')
        const data=await business(kind,{action:'history',id:plan.id,before})
        if(!list.isConnected)return
        for(const row of data.items){
          const period=day(new Date(row.period).toISOString().slice(0,10),{dateStyle:'medium'})
          const sent=row.mailed?t('Email terakhir ','Last email ')+moment(row.mailed):
            row.mails?t('Menunggu pengiriman ulang','Waiting for resend'):t('Email belum dikirim','Not emailed')
          list.append(entry(period+' · '+amount(row.units,row.token),row.orderRef+' · '+statusName(row.status)+' · '+sent,
            action(t('Buka tagihan','Open invoice'),()=>{$('toolbox').close();openInvoice(row.invoice)})))
        }
        before=data.before
        more.hidden=!before
        message.textContent=list.childElementCount?'':t('Belum ada tagihan otomatis.','No automatic invoices yet.')
      },message)
      popup(t('Riwayat tagihan otomatis','Automatic invoice history')+' · '+who,list,message,more)
      more.click()
    }
    const clients=await business('customers')
    if(!clients.length)return [box(t('Jadwal tagihan','Billing schedule'),el('a',{href:'#customers'},t('Tambahkan pelanggan terlebih dahulu','Add a customer first')))]
    return [!focus&&box(t('Jadwal baru','New schedule'),note(t('Tagihan terbit sendiri tiap periode, sekitar pukul 07.00 WIB, lalu tautannya dikirim ke email pelanggan. Pelanggan tetap menyetujui setiap pembayaran dari dompetnya.','Each period the invoice is issued on its own, around 00:00 UTC, and its link is emailed to the customer. Customers still approve every payment in their own wallet.')),
      note(t('Tagihan berikutnya menunggu sampai tagihan sebelumnya lunas atau dicabut. Pastikan pelanggan sudah setuju menerima email ini.','The next invoice waits until the previous one is paid or revoked. Make sure the customer agreed to receive these emails.')),
      editor([choices(t('Pelanggan','Customer'),'customer',clients.map(c=>[c.id,c.name+' · '+c.email])),...price,choices(t('Setiap','Every'),'days',[7,30,90,365].map(n=>[n,n+t(' hari',' days')])),field(t('Mulai','Start'),'next','date',{value:new Date().toLocaleDateString('sv-SE')}),choices(t('Pengiriman','Delivery'),'mode',[['manual',t('Saya terbitkan sendiri','I issue it myself')],['auto',t('Otomatis (email)','Automatic (email)')]])],save,d=>submit({...priceData(d),auto:d.mode==='auto',customer:d.customer,next:Date.parse(d.next),days:Number(d.days)}))),
      list(t('Jadwal tagihan','Billing schedule'),data.sort((a,b)=>a.next-b.next).map(s=>{
        const due=new Date(s.next).toISOString().slice(0,10)
        const who=clients.find(c=>c.id===s.customer)?.name||'—',plan=amount(s.units,s.token)+' · '+t('tiap ','every ')+s.days+t(' hari',' days')
        if(s.auto){
          const issued=s.bill&&day(new Date(s.bill.period).toISOString().slice(0,10),{dateStyle:'medium'}),open=s.bill&&!['paid','revoked'].includes(s.bill.status)
          const wait={unpaid:t('Tagihan berikutnya menunggu yang ini lunas.','The next invoice waits until this one is paid.'),
            amount:t('Menunggu: ada tagihan lain dengan nominal sama yang belum dibayar di alamat ini.','Waiting: another invoice for the same amount is still open on this address.'),
            address:t('Tidak bisa terbit: tambahkan alamat penerima '+s.token+' di Pengaturan.','Cannot issue: add a '+s.token+' receiving address in Settings.'),
            network:t('Jaringan sedang tidak bisa dihubungi. Dicoba lagi otomatis.','The network cannot be reached. Trying again automatically.'),
            quota:t('Batas email hari ini tercapai. Dikirim besok, atau bagikan tautannya sendiri.','Today\'s email limit is reached. Sent tomorrow, or share the link yourself.'),
            mail:t('Email belum terkirim. Dicoba lagi otomatis, atau bagikan tautannya sendiri.','The email was not sent yet. Trying again automatically, or share the link yourself.'),
            stopped:t('Pelanggan menghentikan tagihan otomatis.','The customer stopped automatic invoices.')}[s.note]
          const box=entry(who,plan,
            action(t('Riwayat','History'),()=>history(s,who)),
            s.bill&&action(t('Buka tagihan','Open invoice'),()=>openInvoice(s.bill.invoice)),
            open&&s.bill.mailed&&s.note!=='stopped'&&action(t('Kirim ulang email','Resend email'),()=>submit({action:'resend',id:s.id})),
            action(t('Matikan otomatis','Turn off automatic'),()=>{if(confirm(t('Hentikan tagihan otomatis untuk ','Stop automatic invoices for ')+who+'?'))return submit({action:'manual',id:s.id})}),remove(s))
          box.firstChild.append(el('div',{class:'auto'},el('span',{class:'state '+(s.note?'over':'paid')},s.note==='stopped'?t('Dihentikan pelanggan','Stopped by customer'):t('Otomatis','Automatic')),
            el('small',{},s.bill?t('Tagihan ','Invoice ')+issued+': '+statusName(s.bill.status).toLowerCase()+(s.bill.mailed?t(', email terkirim ',', emailed ')+moment(s.bill.mailed):open?t(', email belum terkirim',', not emailed yet'):''):
              s.next<=Date.now()&&!s.note?t('Tagihan pertama terbit dalam satu menit.','The first invoice is issued within a minute.'):t('Belum ada tagihan.','No invoice yet.')),
            s.note!=='stopped'&&el('small',{},t('Berikutnya ','Next ')+day(due,{dateStyle:'medium'})),
            wait&&el('small',{class:'wait'},wait)))
          return box
        }
        return entry(who,plan+' · '+day(due,{dateStyle:'medium'}),
          s.last&&action(t('Riwayat otomatis','Automatic history'),()=>history(s,who)),
          action(t('Jadikan otomatis','Make automatic'),()=>{if(confirm(t('Terbitkan otomatis dan kirim ke email pelanggan? Tagihan pertama: ','Issue automatically and email the customer? First invoice: ')+(due<=new Date().toISOString().slice(0,10)?t('sekarang','now'):day(due,{dateStyle:'medium'}))))return submit({action:'auto',id:s.id})}),
          action(t('Kalender','Calendar'),()=>{
            const stamp=new Date().toISOString().replace(/[-:]/g,'').split('.')[0]+'Z'
            const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//DRACK Pay//Billing//EN','BEGIN:VEVENT','UID:'+s.id+'@drackpay.online','DTSTAMP:'+stamp,'DTSTART;VALUE=DATE:'+due.replaceAll('-',''),'RRULE:FREQ=DAILY;INTERVAL='+s.days,'SUMMARY:DRACK Pay '+s.token+' '+plain(s.units,s.token),'URL:https://merchant.drackpay.online/dashboard#subscriptions','END:VEVENT','END:VCALENDAR','']
            const href=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/calendar'}))
            el('a',{href,download:'drack-pay.ics'}).click()
            setTimeout(()=>URL.revokeObjectURL(href),5000)
          }),
          s.last&&action(t('Terakhir','Latest')+' · '+statusName(s.lastStatus||'—'),()=>openInvoice(s.last)),
          action(s.paused?t('Lanjutkan','Resume'):t('Jeda','Pause'),()=>submit({id:s.id,action:'pause',paused:!s.paused})),
          !s.paused&&due<=new Date().toLocaleDateString('sv-SE')&&action(t('Terbitkan tagihan','Issue invoice'),async()=>{
            if(!confirm(t('Buat tagihan untuk ','Issue invoice for ')+amount(s.units,s.token)+'?'))return
            const orderRef='SUB-'+s.id.slice(0,16)+'-'+s.next
            const row=await call('/api/invoices',{key:orderRef,expected:recipient(s.token),body:{orderRef,units:s.units,token:s.token,source:s.id}})
            await load()
            openInvoice(row.id)
          }),remove(s))
      }))]
  }
  if(kind==='team')return [box(t('Tambah staf','Add staff'),note(t('Staf hanya bisa melihat toko dan transaksi Anda.','Staff can only view your store and transactions.')),editor([email],t('Beri akses','Grant access'),submit),external('/admin',t('Masuk sebagai staf','Staff login'))),
    list(t('Staf toko','Store staff'),data.map(r=>entry(r.email,date(r.created),remove(r))))]
  if(kind==='services'){
    const names={Card:t('Pembelian dengan kartu','Card purchases'),Bank:t('Pencairan bank','Bank payouts'),Advance:t('Dana talangan','Early payouts'),CrossBorder:t('Transfer lintas negara','Cross-border payouts'),Automatic:t('Transfer otomatis','Automatic payouts'),Batch:t('Pencairan massal','Batch payouts'),FiatSell:t('Penjualan ke fiat','Fiat off-ramp')}
    const statuses={pending:t('Diajukan','Submitted'),review:t('Dalam tinjauan','In review'),waiting:t('Menunggu mitra','Awaiting partner'),
      needs_info:t('Perlu perbaikan','Changes requested'),cancelled:t('Dibatalkan','Cancelled'),referral:t('Lanjut di situs mitra','Continue with partner'),rejected:t('Ditolak','Declined')}
    const identity=r=>[field(t('Nama badan usaha','Legal business name'),'name','text',{value:r?.name}),
      field(t('Kode negara','Country code'),'country','text',{value:r?.country,pattern:'[A-Za-z]{2}',maxlength:2,placeholder:'ID'})]
    const available=Object.entries(names).filter(([service])=>!data.some(r=>r.service===service&&!['rejected','cancelled'].includes(r.status)))
    const details=r=>{
      const send=async body=>{
        await submit({...body,id:r.id,revision:r.revision})
        $('toolbox').close()
      }
      const pending=r.status==='needs_info'
      const actions=[]
      if(pending)actions.push(
        note(t('Jelaskan perubahan tanpa mencantumkan kredensial, nomor identitas, atau data kartu.','Describe the changes without credentials, identity numbers or card details.')),
        editor([...identity(r),field(t('Tanggapan','Response'),'note','text',{minlength:3,maxlength:240})],t('Kirim perbaikan','Resubmit'),
          d=>send({...d,country:d.country.toUpperCase(),action:'resubmit'})))
      if(r.status==='referral')actions.push(r.partner?
        el('a',{href:r.partner.url,target:'_blank',rel:'noopener noreferrer'},t('Lanjut ke ','Continue to ')+r.partner.host+' ↗'):
        note(t('Tautan mitra tidak tersedia.','Partner link unavailable.')))
      if(!['cancelled','rejected'].includes(r.status))actions.push(action(t('Batalkan pengajuan','Cancel application'),async()=>{
        if(confirm(t('Batalkan pengajuan ini di DRACK Pay?','Cancel this application in DRACK Pay?')))await send({action:'cancel'})
      }))
      popup(names[r.service],note(r.name+' · '+r.country),el('strong',{},statuses[r.status]),
        ...[...r.history].reverse().map(h=>entry(statuses[h.status]+' · '+moment(h.at),[h.name,h.country,h.note].filter(Boolean).join(' · '))),
        ...actions)
    }
    const review=report.review
    return [!focus&&box(t('Identitas dan risiko','Identity and risk'),
      entry(t('Identitas dan badan usaha','Individual and business verification'),'KYC / KYB',el('a',{href:'#verification'},t('Buka verifikasi','Open verification'))),
      entry(t('Email merchant','Merchant email'),t('Terverifikasi dengan OTP','Verified via OTP')),
      entry(t('Tagihan kurang atau lebih bayar','Underpaid or overpaid invoices'),String(review.count),el('a',{href:'#overview'},t('Tinjau','Review'))),
      ...review.items.map(r=>entry(r.orderRef||short(r.id),difference(r),action(t('Buka','Open'),()=>openInvoice(r.id))))),
      !focus&&box(t('Ajukan layanan','Request service'),note(t('Pengajuan ditinjau oleh DRACK Pay. Transaksi memerlukan persetujuan mitra.','DRACK Pay reviews applications. Transactions require partner approval.')),
        available.length?editor([choices(t('Layanan','Service'),'service',available),...identity()],t('Ajukan','Submit'),d=>submit({...d,country:d.country.toUpperCase()})):
          note(t('Semua layanan sudah diajukan.','All services requested.'))),
      list(t('Pengajuan','Applications'),data.map(r=>entry(names[r.service],r.name+' · '+r.country+' · '+date(r.created),
        el('strong',{},statuses[r.status]),action(r.status==='needs_info'?t('Perbaiki','Update'):t('Rincian','Details'),()=>details(r)))))]
  }
  if(kind==='refunds'){
    const statuses={pending:t('Diajukan','Requested'),approved:t('Disetujui','Approved'),rejected:t('Ditolak','Rejected'),recorded:t('TX ID tercatat, belum diverifikasi','TX ID recorded, unverified')}
    return [!focus&&box(t('Pengembalian manual','Manual refunds'),note(t('Buka transaksi lunas untuk mengajukan pengembalian. Persetujuan tidak mengirim dana.','Open a paid transaction to request a refund. Approval does not transfer funds.')),el('a',{href:'#payments'},t('Lihat transaksi','View transactions'))),
      list(t('Riwayat','History'),data.map(r=>entry(amount(r.units,r.token)+' · '+statuses[r.status],r.name+' · '+(r.tx||date(r.created)),
        action(r.orderRef,()=>openInvoice(r.invoice)),r.status==='pending'&&action(t('Setujui','Approve'),()=>submit({id:r.id,action:'approve'})),
        ['pending','approved'].includes(r.status)&&action(t('Tolak','Reject'),()=>submit({id:r.id,action:'reject'})),
        r.status==='approved'&&action(t('Catat TX ID','Record TX ID'),()=>popup(t('Transfer dari dompet toko','Transfer from store wallet'),editor([field('TX ID','tx')],save,async d=>{
          await submit({...d,id:r.id,action:'record'});$('toolbox').close()
        }))))))]
  }
  if(kind==='developers')return [
    box(t('Kunci API','API keys'),editor([field(t('Nama kunci','Key name'),'name','text',{maxlength:64}),choices(t('Akses','Scope'),'scope',[['test',t('Uji API','Sandbox')],['read',t('Baca laporan','Read reports')],['write',t('Baca, buat, dan cabut tagihan','Read, issue and revoke invoices')]])],t('Buat kunci','Create key'),submit),
      ...data.keys.map(r=>entry(r.name,r.scope+' · '+date(r.created),remove(r))),
      note(t('Gunakan Authorization: Bearer <key> dari server Anda. Kunci hanya tampil sekali. Mode uji menyimpan tagihan selama 24 jam tanpa alamat pembayaran.','Send Authorization: Bearer <key> from your server. Keys are shown once. Test orders have no payment address and expire in 24 hours.')),external('https://drackpay.online/sumber#api',t('Dokumentasi API','API documentation'))),
    box('Webhook',!data.url&&note(t('Tambahkan TXT pada _drackpay.<host webhook> dengan nilai berikut.','Add a TXT record at _drackpay.<webhook host> with this value.')),!data.url&&el('code',{},data.proof),data.url?entry(data.url,'HTTPS',action(t('Putuskan','Disconnect'),()=>{if(confirm(t('Hapus webhook dan riwayatnya?','Remove webhook and history?')))return submit({action:'disconnect'})})):
      editor([field('URL HTTPS','url','url',{maxlength:299,placeholder:'https://example.com/events'})],save,d=>submit({...d,action:'hook'})),
      note('Drack-Signature = HMAC-SHA256(secret, Drack-Timestamp + "." + rawBody) · hex')),
    list(t('Pengiriman terbaru','Recent deliveries'),data.logs.map(r=>entry(short(r.invoice)+' · '+statusName(r.state),r.attempts+' × · '+(r.code?'HTTP '+r.code:'—')+(r.due?' · '+moment(r.due):''),!r.due&&!(r.code>=200&&r.code<300)&&action(t('Kirim ulang','Retry'),()=>submit({id:r.id,action:'retry'})))))]
  return []
}


// Notify without replacing forms or clearing unsaved edits.
async function refreshOrders(){
  const target=$('orderNotice')
  if(document.hidden||!target||target.disabled)return
  try{
    const orders=await business('orders')
    const pending=orders.filter(o=>o.state==='issued')
    if(target!==$('orderNotice'))return
    target.hidden=target.dataset.refs===pending.map(o=>o.ref).join(',')
    target.textContent=t('Pesanan berubah · Muat ulang','Orders changed · Refresh')+' ('+pending.length+')'
  }catch(error){if(target===$('orderNotice'))problem(error)}
}
setInterval(refreshOrders,30000)
document.addEventListener('visibilitychange',refreshOrders)

// Merchant requests use the dashboard session.
function merchantSwap(){
  const panel=el('section',{class:'merchant-swap'})
  const providers={stealthex:['StealthEX','https://stealthex.io/terms/'],swapspace:['SwapSpace','https://swapspace.co/terms']}
  const labels={
    waiting:t('Menunggu USDT','Awaiting USDT'),confirming:t('Menunggu konfirmasi','Confirming'),
    exchanging:t('Penukaran berlangsung','Exchanging'),sending:t('Mengirim KAS','Sending KAS'),
    finished:t('Selesai menurut penyedia','Completed by provider'),failed:t('Gagal','Failed'),
    refunded:t('Dikembalikan oleh penyedia','Refunded by provider'),expired:t('Kedaluwarsa','Expired'),
    verifying:t('Pemeriksaan penyedia','Provider review'),review_required:t('Perlu pemeriksaan. Simpan ID pesanan dan hubungi dukungan.','Review needed. Save your order ID and contact support.')
  }
  let busy=false,expiryTimer,pollTimer,orderId,requestVersion=0
  const status=el('p',{role:'status',class:'swap-message'})
  const input=el('input',{name:'amount',inputmode:'decimal',placeholder:'0.00',maxlength:17,required:true,'aria-label':t('Jumlah USDT','USDT amount')})
  const result=el('output',{'aria-live':'polite'},'—')
  const side=(label,asset,network,control)=>el('div',{class:'swap-side'},
    el('small',{},label),el('div',{class:'swap-amount'},control,el('strong',{},el('img',{src:'/crypto/'+asset.toLowerCase()+'.png',width:25,height:25,alt:''}),asset)),
    el('small',{},network))
  const send=side(t('Kirim','You send'),'USDT','BNB Smart Chain · BEP-20',input)
  const receive=side(t('Estimasi diterima','Estimated receipt'),'KAS','Kaspa Mainnet',result)
  const calc=el('form',{class:'swap-form'},send,receive,el('button',{class:'primary'},t('Cek estimasi','Get estimate')))
  const left=box('USDT → KAS',calc,status)
  const right=box(t('Pesanan swap','Swap order'))
  const recent=el('div',{class:'box',hidden:true})
  const info=el('p',{role:'status'})
  const group=el('div',{class:'pair'},left,right)
  panel.append(group,recent)
  const until=ms=>new Date(ms).toLocaleString(locale,{dateStyle:'short',timeStyle:'medium'})
  const usdt=()=>{
    const v=input.value.trim().replace(',','.')
    if(!/^(0|[1-9]\d{0,7})(\.\d{1,8})?$/.test(v)||Number(v)<=0)throw Error(t('Periksa nominal USDT.','Check the USDT amount.'))
    return v
  }
  async function api(path,body){
    const r=await fetch('/api/swap/'+path,{method:body?'POST':'GET',redirect:'error',cache:'no-store',
      headers:{...(body&&{'Content-Type':'application/json'})},
      body:body&&JSON.stringify(body),signal:AbortSignal.timeout(25000)})
    if(!r.ok){
      const data=await r.json().catch(()=>({}))
      if(r.status===401&&data.error==='Unauthorized')location.replace('/login')
      const msg={401:t('Silakan masuk kembali.','Please sign in again.'),
        403:t('Wilayah ini belum didukung.','This region is not supported.'),
        409:t('Kuotasi berakhir. Minta yang baru.','Quote expired. Request a new one.'),
        423:t('Akun merchant dibekukan.','Merchant account suspended.'),
        429:t('Tunggu sebentar sebelum mencoba lagi.','Wait before trying again.')}
      throw Error(msg[r.status]||t('Periksa nominal dan alamat atau coba lagi nanti.','Check the amount and addresses or retry later.'))
    }
    return r.json()
  }
  function perform(task){
    return async event=>{
      event?.preventDefault()
      if(busy||!panel.isConnected)return
      busy=true
      const controls=all('input,select,button',panel).filter(n=>!n.disabled)
      controls.forEach(n=>n.disabled=true)
      status.textContent=t('Memuat…','Loading…')
      try{await task();if(status.textContent===t('Memuat…','Loading…'))status.textContent=''}
      catch(e){status.textContent=e.name==='Error'?e.message:t('Koneksi terputus. Coba lagi.','Connection lost. Retry.')}
      finally{busy=false;controls.forEach(n=>n.disabled=false)}
    }
  }
  const offers=el('div',{class:'swap-offers'})
  const clear=()=>{requestVersion++;clearTimeout(expiryTimer);offers.replaceChildren();info.textContent='';result.textContent='—';status.textContent=''}
  input.oninput=clear
  calc.onsubmit=perform(async()=>{
    clear()
    const v=usdt(),q=await api('estimate',{amount:v})
    if(q.expiresAt<=Date.now()||q.network!=='bsc'||q.to!=='KAS'||Number(q.amount)!==Number(v))throw Error(t('Estimasi tidak berlaku.','Invalid estimate.'))
    result.textContent='≈ '+(en?q.receive:String(q.receive).replace('.',','))
    status.textContent=t('Berlaku hingga ','Valid until ')+until(q.expiresAt)
    expiryTimer=setTimeout(()=>{result.textContent='—';if(!busy)status.textContent=t('Estimasi berakhir.','Estimate expired.')},q.expiresAt-Date.now())
  })
  const refresh=perform(async()=>showOrder(await api('orders/'+orderId)))
  function showOrder(o){
    clearTimeout(pollTimer)
    clearTimeout(expiryTimer)
    orderId=o.id
    const data=[entry(t('Status','Status'),labels[o.status]||o.status),entry(t('ID pesanan','Order ID'),o.id,copy(o.id)),
      entry(t('Penyedia','Provider'),providers[o.provider]?.[0]),entry(t('Penerima KAS','KAS recipient'),o.recipient),
      entry(t('Pengembalian USDT','USDT refund'),o.refund)]
    if(o.payoutTx)data.push(entry('Kaspa TX ID',o.payoutTx,copy(o.payoutTx)))
    const deposit=el('div',{class:'swap-offers'})
    if(o.status==='waiting'&&o.deposit&&o.expiresAt>Date.now()){
      deposit.append(entry(t('Kirim tepat ','Send exactly ')+o.amount+' USDT · '+o.networkLabel,o.deposit,copy(o.deposit)),
        note(t('Batas deposit ','Deposit deadline ')+until(o.expiresAt)))
      expiryTimer=setTimeout(()=>deposit.replaceChildren(note(t('Batas deposit berakhir. Jangan kirim dana.','Deposit expired. Do not send funds.'))),o.expiresAt-Date.now())
    }
    if(o.warning)data.push(note(o.warning))
    left.replaceChildren(el('h2',{},o.amount+' USDT → '+o.receive+' KAS'),deposit,status,el('button',{onclick:refresh},t('Perbarui status','Refresh status')))
    right.replaceChildren(el('h2',{},t('Rincian pesanan','Order details')),...data,el('button',{onclick:()=>loadConfig()},t('Kembali ke swap','Back to swap')))
    if(['waiting','confirming','exchanging','sending','verifying'].includes(o.status))pollTimer=setTimeout(refresh,20000)
  }
  function review(q){
    const [name,url]=providers[q.provider]
    const version=requestVersion
    const create=perform(async()=>{
      if(version!==requestVersion||q.expiresAt<=Date.now())throw Error(t('Minta kuotasi baru.','Request a fresh quote.'))
      clearTimeout(expiryTimer)
      orderId=q.id
      offers.replaceChildren(entry(t('ID pesanan','Order ID'),orderId,copy(orderId)),
        note(t('Jika koneksi terputus, periksa status sebelum membuat pesanan lain.','If disconnected, check status before placing another order.')),
        el('button',{onclick:refresh},t('Periksa status','Check status')))
      try{showOrder(await api('orders',{quoteId:q.id,accepted:true,timezoneOffset:new Date().getTimezoneOffset(),timezone:zone}))}
      catch(e){throw Error(t('Periksa status pesanan ','Check the status of order ')+orderId+'. '+e.message)}
    })
    offers.replaceChildren(entry(name+' · '+q.networkLabel,q.amount+' USDT → '+q.receive+' KAS'),
      entry(t('Tujuan KAS','KAS destination'),q.recipient),entry(t('Pengembalian USDT','USDT refund'),q.refund),
      note(t('Berlaku hingga ','Valid until ')+until(q.expiresAt)),
      note(t('Bayar gas terpisah. Penyedia menerima data transaksi dan koneksi Anda.','Gas is paid separately. The provider receives your transaction and connection data.')),
      external(url,t('Ketentuan penyedia','Provider terms')),
      el('button',{class:'primary',onclick:create},t('Setujui dan buat pesanan','Accept terms and create order')))
  }
  const loadConfig=perform(async()=>{
    clearTimeout(pollTimer)
    clear()
    right.replaceChildren(el('h2',{},t('Pesanan swap','Swap order')),el('button',{onclick:loadConfig},t('Muat ulang','Reload')))
    const config=await api('config')
    const available=config.eligible&&config.routes.some(r=>r.id==='bsc')
    const kas=field(t('Alamat penerima KAS','KAS recipient'),'recipient','text',{value:methods.nextAddress||'',spellcheck:'false',maxlength:100})
    const refund=field(t('Alamat pengembalian USDT · BEP-20','USDT refund address · BEP-20'),'refund','text',{value:methods.bscAddress||'',spellcheck:'false'})
    const form=el('form',{},kas,refund,el('button',{class:'primary'},t('Minta kuotasi tetap','Get fixed quote')))
    form.oninput=clear
    form.onsubmit=perform(async()=>{
      clear()
      const q=await api('quotes',{network:'bsc',amount:usdt(),recipient:kas.lastChild.value.trim(),refund:refund.lastChild.value.trim()})
      offers.replaceChildren(...q.offers.map(o=>el('button',{onclick:()=>review(o)},providers[o.provider][0]+' · '+o.receive+' KAS')))
      info.textContent=t('Pilih penyedia dan periksa alamat.','Choose a provider and check both addresses.')
    })
    left.replaceChildren(el('h2',{},'USDT → KAS'),calc,status)
    right.replaceChildren(el('h2',{},t('Pesanan swap','Swap order')),form,info,offers)
    if(!available)right.replaceChildren(el('h2',{},t('Pesanan swap','Swap order')),note(config.eligible?t('Penyedia swap belum tersedia.','Swap provider unavailable.'):t('Swap belum tersedia di wilayah ini.','Swaps are unavailable in this region.')),el('button',{onclick:loadConfig},t('Coba lagi','Retry')))
    recent.hidden=!config.recent?.length
    recent.replaceChildren(el('h2',{},t('Pesanan terakhir','Recent orders')),...(config.recent||[]).map(o=>
      entry(o.amount+' USDT → '+o.receive+' KAS',labels[o.status]+' · '+o.id,el('button',{onclick:perform(async()=>showOrder(await api('orders/'+o.id)))},t('Lihat','View')))))
  })
  queueMicrotask(loadConfig)
  return panel
}

async function merchantSettlement(){
  const panel=box(t('Pencairan KAS','KAS settlement'))
  async function page(before){
    const {rows,policy,totals,next}=await business('settlements'+(before?'?before='+before:''))
    panel.querySelector('.more')?.remove()
    const kas=n=>amount(n,'KAS')
    if(!before){
      panel.append(note(policy.enabled?t('DRACK Pay menerima dana lalu mengirim hasil bersih ke dompet toko. Biaya per pembayaran baru ','DRACK Pay receives funds and sends the net amount to your wallet. Fee per new payment ')+kas(policy.fee):t('Tagihan baru dibayar langsung ke toko.','New invoices pay the store directly.')),
        entry(t('Belum dicairkan','Awaiting payout'),kas(totals.due)),entry(t('Sudah dikirim','Sent'),kas(totals.sent)))
    }
    for(const r of rows)panel.append(entry((r.orderRef||r.invoice)+' · '+kas(r.net),
      kas(r.gross)+' − '+kas(r.fee)+' · '+(r.completed?t('Terkirim','Sent'):r.tx?t('Menunggu konfirmasi','Confirming'):r.started?t('Diproses','Processing'):t('Menunggu','Pending')),
      r.tx&&el('code',{class:'address'},r.tx)))
    if(next){
      const more=action(t('Tampilkan lagi','Show more'),()=>page(next))
      more.classList.add('more')
      panel.append(more)
    }
  }
  await page()
  return panel
}

// Simulasi di browser: tidak ada panggilan jaringan, dompet, atau dana.
const $=id=>document.getElementById(id)
const root=document.documentElement
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const systemDark=matchMedia('(prefers-color-scheme: dark)')
const STEP=240
const LIMIT=10n**12n // Batas 12 digit unit terkecil mengikuti gateway.

function remember(name,value){
  try{
    if(value===undefined)return localStorage.getItem(name)
    localStorage.setItem(name,value)
  }catch{return null}
}

const copy={
  id:{
    title:document.title,
    description:document.querySelector('meta[name=description]').content,
    rows:['Jaringan','Penerima','Aset','Nominal','Konfirmasi'],
    invoice:'Tagihan',transaction:'Transaksi',
    shop:'Toko Demo',other:'Alamat lain',required:'Diperlukan',reached:'Tercapai',none:'Belum ada',
    waiting:'Menunggu',match:'Sesuai',mismatch:'Tidak sesuai',skipped:'Tidak diperiksa',
    hint:n=>`Maksimal ${n} angka desimal.`,
    invalid:n=>`Masukkan nominal di atas nol dengan maksimal ${n} angka desimal.`,
    large:max=>`Nominal maksimal ${max}.`,
    states:{idle:'Menunggu pembayaran',running:'Memeriksa transaksi',ok:'Lunas',bad:'Belum lunas'},
    details:{idle:'Transaksi belum diperiksa.',running:'Data transaksi dicocokkan dengan tagihan.',
      ok:'Kelima pemeriksaan sesuai. Hasil simulasi, bukan bukti pembayaran.',
      amount:'Nominal transaksi kurang dari tagihan.',payee:'Transaksi tidak ditujukan ke alamat merchant.'}
  },
  en:{
    title:'DRACK Pay: digital asset payment verification without custody of funds',
    description:'DRACK Pay issues invoices in USDT, USDC and KAS, then matches the customer’s transaction against the invoice. The service is in development and is not open to the public.',
    rows:['Network','Recipient','Asset','Amount','Confirmations'],
    invoice:'Invoice',transaction:'Transaction',
    shop:'Demo Store',other:'Another address',required:'Required',reached:'Reached',none:'None yet',
    waiting:'Pending',match:'Match',mismatch:'Mismatch',skipped:'Not checked',
    hint:n=>`Up to ${n} decimal places.`,
    invalid:n=>`Enter an amount above zero with up to ${n} decimal places.`,
    large:max=>`The maximum amount is ${max}.`,
    states:{idle:'Awaiting payment',running:'Checking the transaction',ok:'Paid',bad:'Not paid'},
    details:{idle:'No transaction has been checked.',running:'Matching the transaction against the invoice.',
      ok:'All five checks match. This is a simulated result, not proof of payment.',
      amount:'The transaction amount is lower than the invoice.',payee:'The transaction was not sent to the merchant’s address.'}
  }
}

let lang='id',phase='idle',done=0,timer=0,error=''
let units=25000000n
const amount=$('amount')
const picked=name=>document.querySelector(`input[name="${name}"]:checked`).value
const decimals=()=>picked('token')==='KAS'?8:6

// Nominal dihitung dalam unit terkecil, sama seperti gateway, supaya tidak ada pembulatan.
function parse(text){
  const [group,point]=lang==='id'?['.',',']:[',','.']
  let value=text.trim()
  if(new RegExp(`^[1-9]\\d{0,2}(\\${group}\\d{3})+(\\${point}\\d+)?$`).test(value))value=value.replaceAll(group,'')
  const parts=value.match(/^(\d+)(?:[.,](\d+))?$/)
  if(!parts||(parts[2]||'').length>decimals())return null
  const total=BigInt(parts[1]+(parts[2]||'').padEnd(decimals(),'0'))
  return total>0n?total:null
}
function format(total){
  const text=total.toString().padStart(decimals()+1,'0')
  const whole=text.slice(0,-decimals()),rest=text.slice(-decimals()).replace(/0+$/,'').padEnd(2,'0')
  return whole.replace(/\B(?=(\d{3})+$)/g,lang==='id'?'.':',')+(lang==='id'?',':'.')+rest
}
const shortAmount=total=>total*24n/25n

function facts(){
  const t=copy[lang],asset=picked('token'),scenario=picked('case')
  const network=asset==='KAS'?'Kaspa Mainnet':'Anvil'
  return [
    [network,network,true],
    [t.shop,scenario==='payee'?t.other:t.shop,scenario!=='payee'],
    [asset,asset,true],
    [units?format(units):'–',units?format(scenario==='amount'?shortAmount(units):units):'–',scenario!=='amount'],
    [t.required,t.reached,true]
  ]
}
const firstMismatch=()=>facts().findIndex(row=>!row[2])
// KAS yang kurang bayar tetap dicatat dan dihitung konfirmasinya. Kasus lain berhenti di ketidaksesuaian pertama.
const lastRow=()=>{
  const stop=firstMismatch()
  return stop<0||(picked('token')==='KAS'&&picked('case')==='amount')?4:stop
}

function icon(ok){
  return `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ok?'M3 8.5l3.2 3.2L13 4.8':'M4 4l8 8M12 4l-8 8'}"/></svg>`
}

function draw(){
  const t=copy[lang],last=lastRow()
  const body=document.querySelector('#checks tbody')
  facts().forEach(([bill,sent,ok],i)=>{
    const row=body.rows[i]||body.insertRow()
    const checked=i<done&&i<=last
    const skipped=phase==='bad'&&i>last
    const css=checked?(ok?'ok':'bad'):''
    if(!row.cells.length){
      row.setAttribute('role','row')
      row.innerHTML='<th role="rowheader" scope="row"></th><td role="cell"></td><td role="cell"></td><td role="cell" class="result"></td>'
    }
    row.className=css
    const [name,left,right,result]=row.cells
    name.textContent=t.rows[i]
    left.textContent=bill
    left.dataset.th=t.invoice
    right.textContent=checked?sent:skipped?t.skipped:t.none
    right.dataset.th=t.transaction
    right.classList.toggle('empty',!checked)
    const label=checked?(ok?t.match:t.mismatch):skipped?'':t.waiting
    if(result.dataset.key!==css+label){
      result.dataset.key=css+label
      result.innerHTML=(checked?icon(ok):'')+'<span></span>'
      result.lastChild.textContent=label
    }
    result.classList.toggle('empty',!checked)
  })
  $('verdict').dataset.state=phase
  $('state').textContent=t.states[phase]
  $('detail').textContent=t.details[phase==='bad'?picked('case'):phase]
  $('unit').textContent=picked('token')
  $('hint').textContent=error?(error==='large'?t.large(format(LIMIT-1n)+' '+picked('token')):t.invalid(decimals())):t.hint(decimals())
  amount.closest('.field').classList.toggle('invalid',!!error)
  amount.setAttribute('aria-invalid',String(!!error))
}

function reset(){
  clearTimeout(timer)
  phase='idle';done=0;$('live').textContent=''
}

function run(announce){
  clearTimeout(timer)
  const last=lastRow()+1
  phase='running';done=0
  if(announce)$('live').textContent=''
  const advance=()=>{
    done=reduced.matches?last:done+1
    if(done>=last){
      phase=firstMismatch()<0?'ok':'bad'
      draw()
      if(announce)$('live').textContent=$('state').textContent+'. '+$('detail').textContent
      return
    }
    draw()
    timer=setTimeout(advance,STEP)
  }
  if(reduced.matches)return advance()
  draw()
  timer=setTimeout(advance,STEP)
}

function readAmount(){
  const value=parse(amount.value)
  error=value===null?'invalid':value>=LIMIT?'large':''
  units=error?null:value
  return !error
}

function setLang(next){
  const valid=!error&&parse(amount.value)
  lang=next
  if(valid)amount.value=format(valid)
  root.lang=lang
  document.title=copy[lang].title
  document.querySelector('meta[name=description]').content=copy[lang].description
  for(const e of document.querySelectorAll('[data-en]')){
    e.dataset.id??=e.textContent
    e.textContent=e.dataset[lang]
  }
  for(const e of document.querySelectorAll('[data-en-label]')){
    e.dataset.idLabel??=e.getAttribute('aria-label')
    e.setAttribute('aria-label',e.dataset[lang+'Label'])
  }
  for(const e of document.querySelectorAll('[data-en-th]')){
    e.dataset.idTh??=e.dataset.th
    e.dataset.th=e.dataset[lang+'Th']
  }
  for(const b of document.querySelectorAll('[data-lang]'))b.setAttribute('aria-pressed',String(b.dataset.lang===lang))
  draw()
}

const isDark=()=>root.dataset.theme?root.dataset.theme==='dark':systemDark.matches
const drawTheme=()=>$('theme').setAttribute('aria-pressed',String(isDark()))
$('theme').onclick=()=>{
  root.dataset.theme=isDark()?'light':'dark'
  remember('theme',root.dataset.theme)
  drawTheme()
}
systemDark.addEventListener('change',drawTheme)

for(const b of document.querySelectorAll('[data-lang]'))b.onclick=()=>{setLang(b.dataset.lang);remember('lang',lang)}

// Selama mengetik, pesan galat ditahan sampai tombol ditekan.
amount.oninput=()=>{readAmount();error='';reset();draw()}
$('setup').onchange=event=>{
  if(event.target===amount)return
  if(event.target.name==='token')readAmount()
  reset();draw()
}
$('setup').onsubmit=event=>{
  event.preventDefault()
  if(!readAmount()){reset();draw();$('live').textContent=$('hint').textContent;amount.focus();return}
  run(true)
}

$('start').onclick=()=>{if(readAmount())run(true)}

drawTheme()
const asked=new URLSearchParams(location.search).get('lang')
setLang(['id','en'].includes(asked)?asked:remember('lang')==='en'?'en':'id')
// Contoh pertama berjalan sendiri supaya tabel langsung menunjukkan hasilnya.
timer=setTimeout(()=>run(false),reduced.matches?0:500)

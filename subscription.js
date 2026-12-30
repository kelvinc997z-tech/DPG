const $=id=>document.getElementById(id)
const heading=document.querySelector('h1'),list=document.querySelector('dl'),pay=document.querySelector('a')
const [explain,control]=$('control').children
let en=!navigator.language.startsWith('id'),plan,failed=false
const t=(a,b)=>en?b:a
const date=at=>new Date(at).toLocaleDateString(t('id-ID','en-GB'),{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})
function money(units,token){
  const digits=token==='KAS'?8:18,text=units.padStart(digits+1,'0')
  return text.slice(0,-digits)+t(',','.')+text.slice(-digits).replace(/0+$/,'').padEnd(2,'0')+' '+token
}
function row(label,value){
  const dt=document.createElement('dt'),dd=document.createElement('dd')
  dt.textContent=label
  dd.textContent=value
  return [dt,dd]
}
function draw(){
  document.documentElement.lang=t('id','en')
  $('language').textContent=t('EN','ID')
  heading.textContent=plan?.shop||t('Langganan','Subscription')
  $('plan').hidden=$('control').hidden=!plan
  $('message').textContent=!plan?failed?t('Tautan tidak tersedia. Hubungi penjual.','Link unavailable. Contact the seller.'):t('Memuat…','Loading…'):
    plan.stopped?t('Tagihan otomatis dihentikan.','Automatic invoices are stopped.'):
    plan.active?t('Tagihan langganan Anda dari toko ini.','Your subscription invoices from this shop.'):
    t('Toko ini tidak lagi menerbitkan tagihan otomatis.','This shop no longer issues automatic invoices.')
  if(!plan)return
  const {bill}=plan,revoked=bill?.status==='revoked',open=bill&&bill.status!=='paid',running=plan.active&&!plan.stopped
  const status=bill&&({paid:t('Lunas','Paid'),revoked:t('Dicabut','Revoked'),underpaid:t('Kurang bayar','Underpaid'),confirming:t('Menunggu konfirmasi','Confirming')}[bill.status]||t('Belum dibayar','Awaiting payment'))
  list.replaceChildren(...[
    row(t('Nominal','Amount'),money(plan.units,plan.token)),
    row(t('Ditagih tiap','Billed every'),plan.days+t(' hari',' days')),
    bill&&row(t('Tagihan ','Invoice ')+date(bill.period),status),
    running&&row(t('Tagihan berikutnya','Next invoice'),date(plan.next))
  ].filter(Boolean).flat())
  pay.hidden=!bill||revoked
  if(bill)pay.href='/checkout#'+bill.id
  pay.textContent=open?t('Buka tagihan','Open invoice'):t('Lihat bukti pembayaran','View receipt')
  $('control').hidden=!plan.active&&!plan.stopped
  explain.textContent=plan.stopped?t('Toko ini tidak mengirim tagihan otomatis lagi ke email Anda. Tagihan yang sudah terbit tetap bisa dibuka.','This shop no longer emails you automatic invoices. Invoices already issued can still be opened.'):
    t('Tidak ada dana yang ditarik otomatis. Anda menyetujui setiap pembayaran dari dompet Anda.','Nothing is charged automatically. You approve every payment in your own wallet.')
  control.textContent=plan.stopped?t('Aktifkan lagi','Start again'):t('Hentikan tagihan otomatis','Stop automatic invoices')
}
async function load(action){
  const response=await fetch('/api/subscription',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:location.hash.slice(1),action})})
  if(!response.ok)throw Error()
  plan=await response.json()
  draw()
}
control.onclick=async()=>{
  control.disabled=true
  try{await load(plan.stopped?'resume':'stop')}
  catch{$('message').textContent=t('Gagal menyimpan. Coba lagi.','Could not save. Try again.')}
  finally{control.disabled=false}
}
$('language').onclick=()=>{en=!en;draw()}
window.onhashchange=()=>location.reload()
draw()
load().catch(()=>{failed=true;draw()})

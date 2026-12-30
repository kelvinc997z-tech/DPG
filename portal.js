const heading=document.querySelector('h1'),message=document.querySelector('p'),orders=document.querySelector('#orders'),language=document.querySelector('button')
let en=navigator.language.startsWith('en'),summary,failed=false
function draw(){
  const t=(a,b)=>en?b:a
  document.documentElement.lang=t('id','en')
  language.textContent=t('EN','ID')
  heading.textContent=summary?.shop||t('Tagihan','Invoices')
  if(!summary){
    message.textContent=failed?t('Tautan tidak tersedia. Hubungi merchant.','Link unavailable. Contact the merchant.'):t('Memuat…','Loading…')
    return
  }
  const date=at=>new Date(at).toLocaleDateString(t('id-ID','en-GB'),{dateStyle:'medium'})
  message.textContent=t('Tautan berlaku hingga ','Link expires ')+date(summary.expires)+' · '+new Date(summary.expires).toLocaleTimeString()
  orders.replaceChildren(...summary.items.map(r=>{
    const a=document.createElement('a'),left=document.createElement('span'),info=document.createElement('small'),right=document.createElement('strong')
    a.href=(r.paymentTag?'/checkout/v2#':'/checkout#')+r.id
    const digits=r.token==='KAS'?8:18,units=r.units.padStart(digits+1,'0')
    left.textContent=r.orderRef
    info.textContent=date(r.created)+' · '+({paid:t('Lunas','Paid'),revoked:t('Dicabut','Revoked'),underpaid:t('Kurang bayar','Underpaid'),pending:t('Belum dibayar','Pending'),confirming:t('Menunggu konfirmasi','Confirming')})[r.status]
    right.textContent=units.slice(0,-digits)+t(',','.')+units.slice(-digits).replace(/0+$/,'').padEnd(2,'0')+' '+r.token+' ↗'
    left.append(info)
    a.append(left,right)
    return a
  }))
}
language.onclick=()=>{en=!en;draw()}
window.onhashchange=()=>location.reload()
window.onpageshow=e=>{if(e.persisted)location.reload()}
draw()
fetch('/api/portal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:location.hash.slice(1)})})
  .then(r=>{if(!r.ok)throw Error();return r.json()})
  .then(data=>{summary=data;draw();setTimeout(()=>location.reload(),Math.max(1000,data.expires-Date.now()))})
  .catch(()=>{failed=true;draw()})

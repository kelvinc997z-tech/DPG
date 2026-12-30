// No order is created by a link preview, hidden tab or pre-render.
const $=id=>document.getElementById(id)
const [product,previous]=location.hash.slice(1).split('.')
const storageKey='product:'+product
let key=previous,busy=false,timer,en=localStorage.language==='en'
const t=(id,english)=>en?english:id
document.documentElement.lang=en?'en':'id'
$('language').textContent=t('EN','ID')
$('language').onclick=()=>{localStorage.language=en?'id':'en';location.reload()}
$('retry').textContent=t('Coba lagi','Retry')
$('retry').onclick=start
async function start(){
  if(document.hidden||busy||document.prerendering)return
  busy=true
  clearTimeout(timer)
  $('retry').hidden=true
  $('status').textContent=t('Menyiapkan QR pembayaran…','Preparing payment QR…')
  try{
    if(!/^[a-f0-9]{48}$/.test(product))throw Error(t('Tautan tidak valid.','Invalid link.'))
    if(!key){
      const saved=sessionStorage.getItem(storageKey)
      if(saved&&/^[a-f0-9]{64}$/.test(saved))key=saved
      else key=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('')
      sessionStorage.setItem(storageKey,key)
    }
    const response=await fetch('/api/product',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action:'checkout',product,key}),signal:AbortSignal.timeout(25000)})
    const data=await response.json()
    if(response.status===423)throw Error(t('Toko ini sementara tidak menerima pembayaran.','This store is not accepting payments at the moment.'))
    if(data.invoice&&/^0x[a-f0-9]{64}$/.test(data.invoice)){
      sessionStorage.setItem('source:'+data.invoice,storageKey)
      location.replace('/checkout#'+data.invoice)
      return
    }
    if(data.state==='busy'||response.status===429){
      $('status').textContent=data.state==='busy'?t('Semua alamat toko sedang digunakan untuk nominal ini. QR akan muncul saat tersedia.','All store addresses are in use for this amount. The QR will appear when available.'):t('Mencoba lagi dalam satu menit…','Retrying in one minute…')
      timer=setTimeout(start,data.state==='busy'?12000:60000)
      return
    }
    if(response.status===404||data.state==='expired'||data.state==='declined')throw Error(t('Tautan tidak tersedia. Hubungi toko.','Link unavailable. Contact the store.'))
    throw Error(t('QR belum tersedia. Coba lagi.','QR unavailable. Please retry.'))
  }catch(error){
    $('status').textContent=error.message
    $('retry').hidden=false
  }finally{busy=false}
}
document.addEventListener('visibilitychange',start)
document.addEventListener('prerenderingchange',start)
window.onhashchange=()=>location.reload()
start()

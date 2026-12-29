const $=id=>document.getElementById(id)
const [product,initial]=location.hash.slice(1).split('.')
let key=initial,order,en=localStorage.language==='en',timer,busy=false,tries=0
const t=(a,b)=>en?b:a
function render(){
  document.documentElement.lang=en?'en':'id'
  $('language').textContent=t('EN','ID')
  if(!order)return
  const {state,token,units,ref,invoice}=order
  const digits=token==='KAS'?8:18,number=units.padStart(digits+1,'0')
  $('shop').textContent=order.shop
  document.querySelector('h1').textContent=order.name
  $('amount').textContent=number.slice(0,-digits)+t(',','.')+number.slice(-digits).replace(/0+$/,'').padEnd(2,'0')+' '+token
  $('network').textContent=token==='KAS'?'Kaspa':'BNB Smart Chain · BEP-20'
  $('ref').textContent=ref||''
  $('status').textContent=({
    pending:t('Menunggu persetujuan toko. Simpan alamat halaman ini untuk memeriksa pesanan Anda.','Awaiting store approval. Save this page address to check your order.'),
    issued:t('Tagihan siap dibayar. Periksa statusnya di checkout.','Your invoice is ready. Check its status at checkout.'),
    declined:t('Pesanan ditolak oleh toko.','The store declined your order.'),
    expired:t('Permintaan kedaluwarsa.','Request expired.')
  })[state]||t('Toko akan meninjau pesanan sebelum Anda membayar. Permintaan berlaku 24 jam.','The store reviews your order before payment. Requests expire after 24 hours.')
  $('request').hidden=!!state&&state!=='pending'
  $('request').textContent=state?t('Periksa status','Check status'):t('Pesan sekarang','Request order')
  $('again').hidden=!state||state==='pending'
  $('again').textContent=t('Pesan lagi','Order again')
  $('checkout').hidden=!invoice
  if(invoice){
    $('checkout').href='/checkout#'+invoice
    $('checkout').textContent=t('Buka checkout','Open checkout')
  }
}
async function load(action){
  if(busy)return
  busy=$('request').disabled=true
  clearTimeout(timer)
  $('error').textContent=''
  try{
    const response=await fetch('/api/product',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,product,key})})
    if(!response.ok){
      if(response.status===404)throw Error(t('Tautan tidak tersedia. Hubungi toko.','Link unavailable. Contact the store.'))
      throw Error(t('Coba lagi sebentar lagi.','Please try again later.'))
    }
    order=await response.json()
    if(order.ref)history.replaceState(null,'','#'+product+'.'+key)
    render()
    if(order.state==='pending'&&++tries<=12)timer=setTimeout(()=>{if(!document.hidden)load('status')},15000)
  }catch(error){$('error').textContent=error.message}
  finally{busy=$('request').disabled=false}
}
$('language').onclick=()=>{en=!en;localStorage.language=en?'en':'id';render()}
$('request').onclick=()=>{
  if(order?.state)return load('status')
  key??=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('')
  load('request')
}
$('again').onclick=()=>{location.hash=product}
window.onhashchange=()=>location.reload()
document.onvisibilitychange=()=>{if(!document.hidden&&order?.state==='pending')load('status')}
load(key?'status':'preview')

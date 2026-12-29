const $=id=>document.getElementById(id)
const [product,initial]=location.hash.slice(1).split('.')
const form=document.querySelector('form')
let key=initial,order,en=localStorage.language==='en',busy=false
const t=(a,b)=>en?b:a
function render(){
  document.documentElement.lang=en?'en':'id'
  $('language').textContent=t('EN','ID')
  if(!order)return
  const {state,token,units,ref,invoice}=order
  const kas=token==='KAS',digits=kas?8:18,number=units.padStart(digits+1,'0')
  $('shop').textContent=order.shop
  document.querySelector('h1').textContent=order.name
  $('amount').textContent=number.slice(0,-digits)+t(',','.')+number.slice(-digits).replace(/0+$/,'').padEnd(2,'0')+' '+token
  $('network').textContent=kas?'Kaspa':'BNB Smart Chain · BEP-20'
  $('ref').textContent=ref||''
  $('label').textContent=t('Alamat publik dompet pengirim','Public sending address')
  $('sender').placeholder=kas?'kaspa:…':'0x…'
  $('request').textContent=t('Lanjut ke pembayaran','Continue to checkout')
  $('again').textContent=t('Pesan lagi','Order again')
  const recent=sessionStorage.getItem('invoice:'+product)
  form.hidden=!!state&&state!=='pending'
  $('again').hidden=!form.hidden
  $('checkout').hidden=!invoice
  if(!invoice&&/^0x[a-f0-9]{64}$/.test(recent)){
    $('checkout').hidden=false
    $('checkout').href='/checkout#'+recent
    $('checkout').textContent=t('Lihat tagihan sebelumnya','View previous invoice')
  }
  if(invoice){
    $('status').textContent=t('Tagihan sudah dibuat.','Invoice created.')
    $('checkout').href='/checkout#'+invoice
    $('checkout').textContent=t('Buka checkout','Open checkout')
  }else $('status').textContent=form.hidden?t('Pesanan sudah ditutup.','Order closed.'):kas
    ?t('Gunakan dompet Kaspa yang mengirim dari satu alamat. Hindari penarikan dari bursa.','Use a single-address Kaspa wallet. Avoid exchange withdrawals.')
    :t('Gunakan alamat yang akan mengirim USDT. Hindari penarikan dari bursa.','Use the address you will send USDT from. Avoid exchange withdrawals.')
}
async function load(action){
  if(busy)return
  busy=$('request').disabled=true
  $('error').textContent=''
  try{
    const response=await fetch('/api/product',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,product,key,sender:$('sender').value.trim()})})
    const result=await response.json()
    if(!response.ok){
      if(response.status===404)throw Error(t('Tautan tidak tersedia. Hubungi toko.','Link unavailable. Contact the store.'))
      if(result.error==='Invalid sending wallet')throw Error(t('Periksa alamat pengirim dan jaringan.','Check your sending address and network.'))
      if(result.error==='An invoice for this amount is still open')throw Error(t('Masih ada tagihan dengan nominal yang sama. Buka kembali checkout sebelumnya atau hubungi toko.','An invoice for this amount is still open. Reopen the previous checkout or contact the store.'))
      throw Error(t('Checkout belum tersedia. Coba lagi sebentar lagi.','Checkout unavailable. Try again later.'))
    }
    order=result
    render()
    if(action==='checkout'&&order.invoice){
      history.replaceState(null,'','#'+product+'.'+key)
      sessionStorage.setItem('invoice:'+product,order.invoice)
      location.assign('/checkout#'+order.invoice)
    }
  }catch(error){
    if(!order)$('status').textContent=''
    $('error').textContent=error.message
  }
  finally{busy=$('request').disabled=false}
}
$('language').onclick=()=>{en=!en;localStorage.language=en?'en':'id';render()}
form.onsubmit=e=>{
  e.preventDefault()
  key??=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('')
  load('checkout')
}
$('again').onclick=()=>{location.hash=product}
window.onhashchange=()=>location.reload()
load(key?'status':'preview')

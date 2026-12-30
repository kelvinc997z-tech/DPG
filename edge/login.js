const merchantDestination='/dashboard'+(['#verification','#verification/verification','#verification/verificationUpdates','#services','#subscriptions','#products','#payouts','#overview'].includes(location.hash)?location.hash:'')
const $=id=>document.getElementById(id)
const unavailable='Pengiriman OTP belum tersedia. Silakan coba lagi nanti atau hubungi support@drack.site.'
const errors={
  'Merchant frozen':'Akun merchant dibekukan. Hubungi support@drack.site.',
  'Email unavailable':unavailable,
  'Invalid email':'Periksa alamat email Anda.',
  'Invalid or expired code':'Kode salah atau kedaluwarsa. Periksa kembali atau minta kode baru.',
  'Invalid Kaspa mainnet address':'Periksa alamat Kaspa Mainnet atau BNB Smart Chain Anda.',
  'Invalid BSC address':'Periksa alamat BNB Smart Chain Anda.',
  'Invalid shop name':'Nama bisnis harus diawali huruf atau angka. Gunakan 2–60 karakter.',
  'Address unavailable':'Gunakan alamat baru yang belum pernah didaftarkan.',
  'Verify email again':'Verifikasi kedaluwarsa. Muat ulang halaman untuk memulai lagi.',
  'Unauthorized':'Merchant key tidak valid.'
}
let challenge,grant,interval
function step(id,title,note){
  for(const form of ['emailForm','verify','business'])$(form).hidden=form!==id
  $('title').textContent=title
  $('note').textContent=note
  $(id).querySelector('input').focus()
}
async function request(path,body){
  const res=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  const data=await res.json()
  if(!res.ok)throw Error(res.status===429?'Terlalu banyak permintaan. Tunggu beberapa menit sebelum mencoba lagi.':errors[data.error]||'Permintaan gagal. Coba lagi nanti.')
  return data
}
function action(work){
  return async event=>{
    event.preventDefault()
    const form=event.currentTarget.closest('form')
    const box=form.id==='auth'?form.nextElementSibling:$('alert')
    box.textContent=''
    const buttons=[...form.querySelectorAll('button:not(:disabled)')]
    buttons.forEach(b=>b.disabled=true)
    try{await work()}
    catch(e){box.textContent=e.message}
    finally{buttons.forEach(b=>b.disabled=b.id==='resend'&&!!interval)}
  }
}
async function send(){
  const email=$('email').value.trim()
  challenge=(await request('email/request',{email,mode:location.hash==='#merchant'?'merchant':'auto'})).challenge
  $('code').value=''
  step('verify','Periksa email Anda','Masukkan kode yang dikirim ke '+email+'. Kode berlaku 5 menit.')
  let left=60
  $('resend').disabled=true
  clearInterval(interval)
  interval=setInterval(()=>{
    $('resend').textContent='Kirim ulang ('+ --left+' dtk)'
    if(!left){
      clearInterval(interval)
      interval=null
      $('resend').textContent='Kirim ulang'
      $('resend').disabled=false
    }
  },1000)
}
$('emailForm').onsubmit=action(send)
$('resend').onclick=action(send)
$('change').onclick=()=>location.reload()
$('verify').onsubmit=action(async()=>{
  const data=await request('email/verify',{challenge,code:$('code').value})
  if(data.role==='owner')return location.replace('/admin')
  if(data.ok)return location.replace(merchantDestination)
  grant=data.grant
  step('business','Daftarkan bisnis Anda','Gunakan alamat dompet toko. Jangan masukkan kunci privat atau seed phrase.')
})
$('address').oninput=()=>{
  $('confirm').checked=false
  $('addressText').textContent=$('address').value
}
$('business').onsubmit=action(async()=>{
  await request('register',{grant,name:$('shop').value.trim(),address:$('address').value.trim()})
  location.replace(merchantDestination)
})
$('auth').onsubmit=action(async()=>{
  await request('login',{key:$('auth').elements[0].value})
  location.replace(merchantDestination)
})
if(location.hash==='#merchant')$('title').textContent='Masuk sebagai merchant'
if(location.hash==='#register')$('title').textContent='Daftar merchant'
fetch('/api/registration').then(r=>r.json()).then(data=>{
  if(data.enabled)$('emailForm').querySelector('button').disabled=false
  else $('alert').textContent=unavailable
}).catch(()=>{$('alert').textContent='Koneksi gagal. Muat ulang halaman.'})

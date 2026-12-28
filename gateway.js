const $=id=>document.getElementById(id)
const en=localStorage.language==='en',t=(id,english)=>en?english:id
if(localStorage.language==='en')for(const a of document.querySelectorAll('.legal-links a')){a.textContent=a.dataset.en;a.href+='?lang=en'}
const checkout=location.pathname==='/checkout'||location.pathname==='/'
const api='/api/invoices'
let current,requestId,timer,shown,checkoutOrigin
document.documentElement.lang=en?'en':'id'
$('language').textContent=t('EN','ID')
$('language').onclick=()=>{localStorage.language=t('en','id');location.reload()}
$('title').textContent=checkout?t('Pembayaran','Checkout'):t('Tagihan','Invoices')
function networkNotice(kas){
 $('mode').textContent=kas?'KAS · Mainnet':'Testnet'
 $('notice').classList.toggle('real',kas)
 $('notice').textContent=kas
   ?t('Kaspa Mainnet menggunakan dana NYATA. Transfer tidak dapat dibatalkan. Periksa alamat penerima dan nominal. Jangan kirim koin testnet.','Kaspa Mainnet uses REAL funds. Transfers are irreversible. Verify the recipient address and amount. Never send testnet coins.')
   :t('USDT dan USDC hanya untuk jaringan uji. Jangan kirim dana nyata.','USDT and USDC are testnet only. Never send real funds.')
}
$('assetLabel').textContent=t('Aset','Asset')
const decimals=token=>token==='KAS'?8:6
function updateAmount(){
 networkNotice($('token').value==='KAS')
 const digits=decimals($('token').value)
 $('amountLabel').textContent=t('Nominal · hingga '+digits+' desimal','Amount · up to '+digits+' decimal places')
 $('units').pattern='[0-9]{1,'+(12-digits)+'}([.,][0-9]{1,'+digits+'})?'
}
$('token').onchange=updateAmount
updateAmount()
$('new').textContent=t('Tagihan baru','New invoice')
$('logout').textContent=t('Keluar','Sign out')
$('submit').textContent=t('Buat tagihan','Create invoice')
$('history').textContent=t('Tagihan terakhir','Recent invoices')
$('demo').textContent=t('Buka dasbor simulasi multi-mata uang','Open multi-currency demo')
$('logout').onclick=action(async()=>{
 const result=await fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
 if(!result.ok)throw Error(t('Gagal keluar','Logout failed'))
 location.replace('/login')
})
function action(fn){
 return async e=>{
   e.preventDefault()
   const button=e.submitter||e.currentTarget
   button.disabled=true
   $('msg').textContent=''
   try{await fn(e)}catch(err){$('msg').textContent=err.message}
   finally{button.disabled=false}
 }
}
async function call(path='',body,rid){
 const headers={'Content-Type':'application/json'}
 if(rid)headers['Idempotency-Key']=rid
 const res=await fetch(api+path,{headers,method:body?'POST':'GET',body:JSON.stringify(body)})
 if(res.status===401&&!checkout)location.replace('/login')
 const data=await res.json()
 if(!res.ok)throw Error(data.error)
 return data
}
function amount(r,value=r.units){
 const digits=decimals(r.token)
 const units=String(value).padStart(digits+1,'0')
 const fraction=units.slice(-digits).replace(/0+$/,'')
 return units.slice(0,-digits)+(fraction?'.'+fraction:'')+' '+r.token
}
const over=r=>/^[1-9]/.test(r.excess||'')
function status(r){
 const label={paid:t('Lunas','Paid'),confirming:t('Menunggu finalisasi','Confirming'),underpaid:t('Kurang bayar','Underpaid')}[r.status]||t('Menunggu','Pending')
 return over(r)?label+' · '+t('Lebih bayar','Overpaid'):label
}
async function list(){
 const rows=await call()
 $('merchant').hidden=false
 $('items').replaceChildren()
 for(const r of rows){
   const b=document.createElement('button')
   b.textContent=r.id.slice(0,10)+'… · '+amount(r)+' · '+status(r)
   b.onclick=action(async()=>show(await call('/'+r.id)))
   $('items').append(b)
 }
}
$('refresh').onclick=action(list)
$('create').oninput=()=>requestId=null
$('create').onsubmit=action(async e=>{
 const [whole,fraction='']=$('units').value.split(/[.,]/)
 const token=$('token').value
 const units=BigInt(whole+fraction.padEnd(decimals(token),'0')).toString()
 if(units==='0')throw Error(t('Nominal harus positif','Enter a positive amount'))
 requestId??=crypto.randomUUID()
 const r=await call('',{units,token},requestId)
 requestId=null
 e.target.reset()
 $('token').value=token
 updateAmount()
 show(r)
 await list()
})
async function verify(r,hash){
 localStorage[r.id]=hash
 const result=await call('/'+r.id+'/verify',{hash})
 if(current!==r.id)return
 show(result)
 if(!checkout)await list()
}
if(checkout){
 if(location.hostname==='pay.drackpay.online')networkNotice(true)
 $('demo').hidden=true
 $('merchant').remove()
 const id=location.hash.slice(1)
 if(/^0x[a-f0-9]{64}$/.test(id))call('/'+id).then(show).catch(e=>$('msg').textContent=e.message)
 else $('msg').textContent=t('Buka tautan pembayaran dari merchant untuk melihat tagihan.','Open the payment link from your merchant to view the invoice.')
}else{
 fetch('/api/methods').then(async res=>{
   if(!res.ok)return
   const methods=await res.json()
   if(methods.stable===false)$('token').replaceChildren()
   if(methods.kaspa)$('token').add(new Option('KAS · Mainnet','KAS'))
   checkoutOrigin=methods.checkout||''
   if(shown)linkTo(shown)
   updateAmount()
 }).catch(()=>{}) // A missing capability endpoint leaves Kaspa disabled.
 list().catch(e=>$('msg').textContent=e.message)
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
}

function linkTo(r){
 const link=(checkoutOrigin||location.origin)+'/checkout#'+r.id
 $('copy').hidden=$('link').hidden=checkout
 $('linkNote').hidden=checkout||checkoutOrigin!==''
 $('linkNote').textContent=t('Tautan ini hanya terbuka di komputer ini. Atur PUBLIC_URL agar pelanggan bisa membukanya.','This link opens only on this computer. Set PUBLIC_URL so customers can open it.')
 $('link').href=link
 $('copy').textContent=t('Salin tautan','Copy link')
 $('copy').onclick=action(async()=>{
   await navigator.clipboard.writeText(link)
   if(current===r.id)$('copy').textContent=t('Disalin','Copied')
 })
}
// What arrived at a KAS address, against what the invoice asked for.
function payments(r){
 const lines=r.payments.map(p=>amount(r,p.amount)+' · '+(p.status==='confirmed'
   ?t('Terkonfirmasi','Confirmed')
   :t('Konfirmasi ','Confirmations ')+p.confirmations+'/'+r.required)+'\n'+p.tx)
 lines.forEach((line,i)=>proof(r.payments.length>1?t('Pembayaran ','Payment ')+(i+1):t('Pembayaran','Payment'),line))
 let note=''
 if(r.status==='underpaid')note=t('Diterima ','Received ')+amount(r,r.received)+t(', kurang ',', short by ')+amount(r,r.missing)+'. '+(checkout
   ?t('Kirim kekurangannya ke alamat yang sama.','Send the remainder to the same address.')
   :t('Pembayar bisa mengirim kekurangannya ke alamat yang sama.','The payer can send the remainder to the same address.'))
 if(over(r))note=t('Diterima ','Received ')+amount(r,r.received)+t(', lebih ',', over by ')+amount(r,r.excess)+'. '+(checkout
   ?t('Dana sudah masuk ke alamat penjual. Hubungi penjual untuk kelebihannya.','The funds are at the merchant address. Contact the merchant about the excess.')
   :t('DRACK Pay tidak memegang dana dan tidak bisa mengembalikannya. Selesaikan langsung dengan pembayar.','DRACK Pay holds no funds and cannot refund them. Settle this with the payer directly.'))
 $('difference').textContent=note
 $('difference').hidden=!note
}
function proof(label,value){
 if(!value)return
 const code=document.createElement('code')
 code.textContent=value
 $('proof').append(label,code)
}
function progress(r,message){
 if(current!==r.id)throw Error(t('Tagihan berubah','Invoice changed'))
 $('progress').textContent=message
}
async function walletAction(r,register){
 const wallet=window.ethereum
 if(!wallet)throw Error(t('Dompet EVM tidak ditemukan','EVM wallet missing'))
 const provider=(method,params=[])=>wallet.request({method,params})
 const [from]=await provider('eth_requestAccounts')
 const checkNetwork=async()=>{
   if(r.chain!=='0xaa36a7'||await provider('eth_chainId')!==r.chain)
     throw Error(t('Pilih jaringan Ethereum Sepolia','Switch to Ethereum Sepolia'))
   const [account]=await provider('eth_accounts')
   if(!from||account?.toLowerCase()!==from.toLowerCase())
     throw Error(t('Akun dompet berubah','Wallet account changed'))
   if(current!==r.id)throw Error(t('Tagihan berubah','Invoice changed'))
 }
 const send=async(to,data)=>{
   await checkNetwork()
   return provider('eth_sendTransaction',[{from,to,data,chainId:r.chain,value:'0x0'}])
 }
 const waitForSuccess=async(hash,label)=>{
   progress(r,label+' · '+t('Menunggu konfirmasi','Awaiting confirmation')+'\n'+hash)
   for(let i=0;i<90;i++){
     await checkNetwork()
     const receipt=await provider('eth_getTransactionReceipt',[hash])
     if(receipt){
       if(receipt.status!=='0x1'||receipt.transactionHash?.toLowerCase()!==hash.toLowerCase())
         throw Error(t('Transaksi gagal atau bukti tidak sesuai','Transaction failed or receipt mismatch'))
       return
     }
     await new Promise(resolve=>setTimeout(resolve,3000))
   }
   throw Error(t('Belum terkonfirmasi. Periksa transaksi di dompet sebelum mencoba lagi.','Not confirmed yet. Check your wallet before retrying.'))
 }
 if(register){
   if(from?.toLowerCase()!==r.recipient.toLowerCase())
     throw Error(t('Pilih akun penerima tagihan untuk mendaftar','Select the invoice recipient account to register'))
   const hash=await send(r.contract,r.registerData)
   await waitForSuccess(hash,t('Pendaftaran','Registration'))
   progress(r,t('Tagihan terdaftar. Bagikan tautan checkout.','Invoice registered. Share the checkout link.')+'\n'+hash)
   $('register').hidden=true
   return
 }
 // Limit this token approval to exactly the invoice and gateway spender.
 const expected='0x095ea7b3'+r.contract.slice(2).toLowerCase().padStart(64,'0')+BigInt(r.units).toString(16).padStart(64,'0')
 if(r.approveData.toLowerCase()!==expected)throw Error(t('Izin token tidak sesuai','Token approval mismatch'))
 const approval=await send(r.tokenAddress,r.approveData)
 await waitForSuccess(approval,t('Persetujuan token','Token approval'))
 progress(r,t('Izin terkonfirmasi. Tinjau pembayaran di dompet.','Approval confirmed. Review payment in your wallet.')+'\n'+approval)
 const hash=await send(r.contract,r.payData)
 localStorage[r.id]=hash
 progress(r,t('Pembayaran dikirim','Payment submitted')+'\n'+hash)
 $('verify').elements[0].value=hash
 $('pay').hidden=true
 await verify(r,hash.toLowerCase())
}
function poll(r){
 timer=setTimeout(async()=>{
   try{
     const next=await call('/'+r.id)
     if(current!==r.id)return
     if(JSON.stringify({...next,checkedAt:0})!==JSON.stringify({...r,checkedAt:0}))return show(next)
   }catch(e){if(current===r.id)$('msg').textContent=e.message}
   if(current===r.id)poll(r)
 },10000)
}
function show(r){
 clearTimeout(timer)
 const repeat=current===r.id
 current=r.id
 shown=r
 const paid=r.status==='paid',local=r.chain==='0x7a69',sepolia=r.chain==='0xaa36a7'
 const kas=r.token==='KAS'
 if(kas&&(r.chain!=='kaspa-mainnet'||!/^kaspa:[a-z0-9]+$/.test(r.recipient))){
   $('detail').hidden=true
   throw Error(t('Jaringan atau alamat Kaspa tidak valid','Invalid Kaspa network or address'))
 }
 if(checkout)networkNotice(kas)
 $('invoiceWarning').hidden=!kas||checkout
 $('invoiceWarning').textContent=kas&&!checkout?t('Dana NYATA · Transfer tidak dapat dibatalkan. Verifikasi alamat penerima. Jangan gunakan koin testnet.','REAL funds · Transfers are irreversible. Check the recipient address. Do not use testnet coins.'):''
 const pending=!kas&&!paid&&!r.tx&&!!r.contract
 const box=$('detail')
 box.hidden=false
 $('amount').textContent=amount(r)
 $('status').textContent=status(r)
 $('network').textContent=kas?'Kaspa · Mainnet':local?t('Anvil · Token simulasi lokal','Anvil · Local mock tokens'):sepolia?'Ethereum Sepolia':t('Jaringan tidak didukung','Unsupported network')
 $('proof').replaceChildren()
 proof(t('Nama toko (diisi merchant)','Shop name (merchant provided)'),r.shop)
 proof(kas?t('Alamat sekali pakai','Single-use address'):t('Penerima','Recipient'),r.recipient)
 proof(t('Nomor pesanan','Order reference'),r.orderRef)
 proof(t('Referensi tagihan','Invoice reference'),r.id)
 if(!kas){
   proof(t('Kontrak pembayaran','Payment contract'),r.contract)
   proof(t('Alamat token','Token address'),r.tokenAddress)
 }
 $('difference').hidden=true
 if(kas)payments(r)
 else{
   proof(t('Hash transaksi','Transaction hash'),r.tx)
   proof(t('Bukti blok · hash','Block proof · hash'),r.blockHash)
 }
 $('progress').textContent=''
 $('instructions').textContent=''
 $('copyRecipient').hidden=!kas||!['pending','underpaid'].includes(r.status)
 $('copyRecipient').textContent=t('Salin alamat','Copy address')
 $('copyRecipient').onclick=action(async()=>{
   await navigator.clipboard.writeText(r.recipient)
   if(current===r.id)$('copyRecipient').textContent=t('Disalin','Copied')
 })
 if(kas&&r.status==='confirming'){
   $('instructions').textContent=t('Pembayaran diterima dan menunggu '+r.required+' konfirmasi, sekitar dua menit. Jangan kirim ulang. Halaman ini boleh ditutup.','Payment received, waiting for '+r.required+' confirmations, about two minutes. Do not pay again. You can close this page.')
 }else if(kas&&r.status==='pending'){
   $('instructions').textContent=t('Gunakan dompet Kaspa Mainnet. Kirim tepat '+amount(r)+' satu kali ke alamat di atas. Bayar biaya jaringan terpisah. Pembayaran terdeteksi otomatis. Jika belum muncul setelah beberapa menit, tempel ID transaksi 64 digit heksadesimal tanpa 0x.','Use a Kaspa Mainnet wallet. Send exactly '+amount(r)+' once to the address above. Pay network fees separately. The payment is detected automatically. If it does not show after a few minutes, paste the 64-digit hexadecimal transaction ID without 0x.')
 }
 linkTo(r)
 $('register').hidden=!(pending&&sepolia&&!checkout&&r.registerData)
 $('register').textContent=t('Daftarkan di Sepolia','Register on Sepolia')
 $('register').onclick=action(()=>walletAction(r,true))
 const localPay=local&&r.local&&!checkout
 const walletPay=sepolia&&checkout&&r.tokenAddress&&r.approveData&&r.payData
 $('pay').hidden=!(pending&&(localPay||walletPay))
 $('pay').textContent=local?t('Bayar via Anvil','Pay via Anvil'):t('Setujui lalu bayar','Approve then pay')
 if(pending){
   if(local&&checkout)$('instructions').textContent=t('Pembayaran Anvil dijalankan di dasbor merchant.','Anvil payments run from the merchant dashboard.')
   if(sepolia&&!checkout)$('instructions').textContent=t('Daftarkan tagihan sekali dari dompet merchant sebelum membagikan tautan.','Register once with the merchant wallet before sharing this invoice.')
   if(walletPay)$('instructions').textContent=t('Periksa dua permintaan di dompet. Izinkan kontrak menggunakan tepat '+amount(r)+', lalu konfirmasi pembayaran.','Review both wallet requests. Approve exactly '+amount(r)+' for the contract, then confirm payment.')
 }
 $('pay').onclick=action(async()=>{
   if(localPay){
     const result=await call('/'+r.id+'/local-pay',{})
     if(current===r.id)show(result)
     await list()
   }else if(walletPay)await walletAction(r,false)
 })
 $('verify').hidden=paid||(kas&&r.status==='confirming')
 $('verifyButton').textContent=t('Verifikasi transaksi','Verify transaction')
 if(!repeat)box.scrollIntoView({block:'nearest'})
 if(kas)poll(r)
 if(paid){localStorage.removeItem(r.id);return}
 const input=$('verify').elements[0]
 input.pattern=kas?'[a-fA-F0-9]{64}':'0x[a-fA-F0-9]{64}'
 input.placeholder=kas?'Kaspa Tx ID':'0x… Tx hash'
 // Keep what the payer is typing when the page refreshes itself.
 if(!kas||!repeat)input.value=(!kas&&r.tx)||localStorage[r.id]||''
 $('verify').onsubmit=action(()=>verify(r,input.value.toLowerCase()))
 if(!kas&&r.tx)timer=setTimeout(()=>verify(r,r.tx).catch(e=>$('msg').textContent=e.message),15000)
}

const $=id=>document.getElementById(id)
const en=localStorage.language==='en',t=(id,english)=>en?english:id
if(localStorage.language==='en')for(const a of document.querySelectorAll('.legal-links a')){a.textContent=a.dataset.en;a.href+='?lang=en'}
const checkout=location.pathname==='/checkout/v2'||location.pathname==='/checkout'||location.pathname==='/'
const api='/api/invoices'
let current,requestId,timer,shown,checkoutOrigin
document.documentElement.lang=en?'en':'id'
$('language').textContent=t('EN','ID')
$('language').onclick=()=>{localStorage.language=t('en','id');location.reload()}
$('title').textContent=checkout?t('Pembayaran','Checkout'):t('Tagihan','Invoices')
function networkNotice(kas){
 $('mode').textContent=kas?'KAS · Mainnet':'Testnet'
 $('notice').hidden=kas
 $('notice').textContent=kas?'':t('Token uji tanpa nilai.','Test tokens have no value.')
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
 if(!res.ok)throw Object.assign(Error(mismatch.includes(data.error)?t('Transaksi belum diterima jaringan atau nominalnya berbeda dari pesanan ini. Jika sudah mengirim, jangan kirim ulang. Berikan TX ID ini ke toko.','The transaction is not accepted yet, or its amount differs from this order. If you already sent it, do not send again. Give this transaction ID to the store.'):data.error),{status:res.status})
 return data
}
const mismatch=['Transfer does not match order or is not yet accepted','USDT transfer does not match invoice','USDT order mismatch']
function amount(r,value=r.units){
 const digits=r.chain==='0x38'?18:decimals(r.token)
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
 hideWallet()
 const result=await call('/'+r.id+'/verify',{hash,orderRef:r.orderRef})
 if(current!==r.id)return
 show(result)
 if(!checkout)await list()
}
if(checkout){
 $('mode').textContent=$('notice').textContent=''
 window.addEventListener('hashchange',()=>location.reload())
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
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

// One tap from this page to DRACK Wallet on Android. The link carries only the invoice ID, and
// naming the package keeps other apps from answering it. Without the app, Chrome opens the fallback.
const walletPackage='com.aistudio.kaspintar.vfruqk'
const walletMissing=checkout&&new URLSearchParams(location.search).has('nowallet')
if(walletMissing)history.replaceState(null,'',location.pathname+location.hash)
function hideWallet(){
 $('wallet').hidden=true
 $('walletLink').removeAttribute('href')
}
if(checkout)window.addEventListener('storage',e=>{
 if(e.key===current&&e.newValue)hideWallet()
})
function walletButton(r){
 // Only the official gateway can supply invoices that the Android app will read back.
 const kas=r.token==='KAS'&&r.chain==='kaspa-mainnet'
 const usdt=r.token==='USDT'&&r.chain==='0x38'
 if(!checkout||location.origin!=='https://pay.drackpay.online'||!/Android/i.test(navigator.userAgent)
    ||!/^0x[a-f0-9]{64}$/.test(r.id)||r.id!==location.hash.slice(1)||(!kas&&!usdt)
    ||r.status!=='pending'||r.tx||r.senderBound||localStorage[r.id]
    ||(r.received??(usdt?'0':null))!=='0'||(r.paymentTag!=null&&!/^44504701[a-f0-9]{32}$/.test(r.paymentTag))
    ||!(kas?/^[1-9][0-9]{0,11}$/:/^[1-9][0-9]{0,23}$/).test(r.units))return hideWallet()
 $('wallet').hidden=false
 const fallback=encodeURIComponent(location.origin+(r.paymentTag?'/checkout/v2':'/checkout')+'?nowallet=1#'+r.id)
 $('walletLink').href='intent://pay/'+r.id+'#Intent;scheme=drackwallet;package='+walletPackage+';S.browser_fallback_url='+fallback+';end'
 $('walletLink').textContent=t('Bayar di DRACK Wallet','Pay in DRACK Wallet')
 $('walletNote').hidden=!walletMissing
 if(!walletMissing)return
 const get=document.createElement('a')
 get.href='https://drack.site'
 get.textContent='drack.site'
 $('walletNote').replaceChildren(t('DRACK Wallet belum terpasang atau perlu diperbarui di HP ini. Unduh di ','DRACK Wallet is not installed or needs an update on this phone. Get it at '),get,r.paymentTag?'.':t(', atau bayar dari dompet lain.',', or pay from another wallet.'))
}
function linkTo(r){
 const link=(checkoutOrigin||location.origin)+(r.paymentTag?'/checkout/v2#':'/checkout#')+r.id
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
     walletButton(next)
   }catch(e){if(current===r.id){hideWallet();$('msg').textContent=e.message}}
   if(current===r.id)poll(r)
 },10000)
}
const bscToken='0x55d398326f99059ff775485246999027b3197955'
function validBscInvoice(r){
 return r.chain==='0x38'&&r.token==='USDT'&&r.contract?.toLowerCase()===bscToken
   &&/^0x[a-fA-F0-9]{40}$/.test(r.recipient)&&!/^0x0{40}$/.test(r.recipient)
   &&r.recipient.toLowerCase()!==bscToken&&/^[1-9][0-9]{0,77}$/.test(r.units)
   &&['pending','paid'].includes(r.status)&&r.required===15
}
// A transfer is made in the payer's wallet. Only verification is retried here.
async function verifyBsc(r,hash,attempt=0){
 clearTimeout(timer)
 const input=$('verify').elements[0]
 if(current!==r.id||shown.status==='paid'||hash!==input.value.toLowerCase())return
 $('progress').textContent=t('Memeriksa transaksi di BNB Smart Chain…','Checking the transaction on BNB Smart Chain…')
 $('msg').textContent=''
 $("copyAmount").hidden=$("copyRecipient").hidden=true
 $('instructions').textContent=t('Sudah mengirim USDT? Jangan kirim ulang.','If you sent USDT, do not send it again.')
 try{
   await verify(r,hash)
 }catch(error){
   if(current!==r.id||shown.status==='paid'||hash!==input.value.toLowerCase())return
   const waiting=error.status===425
   if(waiting&&attempt<12){
     $('progress').textContent=t('Menunggu 15 konfirmasi. Status akan diperbarui otomatis.','Waiting for 15 confirmations. Status updates automatically.')
     timer=setTimeout(()=>verifyBsc(r,hash,attempt+1),11000)
   }else{
     $('progress').textContent=''
     $('msg').textContent=error.status===409||error.status===400?
       t('Transaksi tidak cocok. Periksa hash, nominal, dan alamat penerima. Hubungi merchant jika dana sudah terkirim.','Transaction mismatch. Check the hash, amount and recipient. Contact the merchant if funds have left your wallet.'):
       t('Belum dapat diverifikasi. Periksa status transaksi di dompet dan coba verifikasi lagi nanti.','Verification pending. Check your wallet and retry verification later.')
     poll(r)
   }
 }
}
// The link no longer asks for payment. Someone who already sent can still report the transfer.
function showRevoked(r){
 const repeat=current===r.id&&shown?.status==='revoked',box=$('detail'),form=$('verify'),late=!!r.tx
 current=r.id
 shown=r
 for(const node of box.children)node.hidden=true
 $('invoice-qr').replaceChildren()
 $('proof').replaceChildren()
 $('goods')?.remove()
 $('mode').textContent=$('msg').textContent=$('progress').textContent=''
 box.hidden=$('status').parentNode.hidden=$('proof').hidden=$('instructions').hidden=$('progress').hidden=false
 $('amount').textContent=t('Tautan pembayaran dicabut','Payment link revoked')
 $('status').hidden=true
 proof(t('Nama toko','Store name'),r.shop)
 if(r.settlement)proof(t('Alur dana','Settlement'),t('DRACK Pay menerima KAS dan meneruskan dana ke toko setelah dipotong biaya.','DRACK Pay receives KAS and pays the store after fees.'))
 proof(t('Nomor pesanan','Order reference'),r.orderRef)
 proof(t('Dana yang diterima toko','Received by the store'),late&&amount(r,r.received)+'\n'+r.tx)
 $('notice').hidden=false
 $('notice').className='real'
 $('notice').textContent=late?t('Jangan kirim lagi.','Do not send again.'):t('Jangan kirim dana untuk tautan ini.','Do not send funds for this link.')
 $('instructions').textContent=late?t('Transfer Anda sudah tercatat di toko. Hubungi toko untuk melanjutkan pesanan atau pengembalian dana.','The store can see your transfer. Contact the store to continue the order or to arrange a refund.'):
   t('Toko mencabut tautan ini. Hubungi toko jika Anda masih ingin membayar.','The store revoked this link. Contact the store if you still want to pay.')
 form.hidden=late
 $('hashLabel').textContent=t('Terlanjur mengirim? Masukkan TX ID supaya toko bisa melihatnya','Already sent? Enter the transaction ID so the store can see it')
 $('verifyButton').textContent=t('Kirim TX ID','Submit transaction ID')
 const input=form.elements[0],kas=r.token==='KAS'
 input.pattern=kas?'[a-fA-F0-9]{64}':'0x[a-fA-F0-9]{64}'
 input.placeholder=kas?'Kaspa Tx ID':'0x… Tx hash'
 if(!repeat)input.value=localStorage[r.id]||''
 form.onsubmit=action(async()=>{
   try{await verify(r,input.value.toLowerCase())}
   catch(error){
     throw error.status===425?Error(t('Transfer belum ditemukan atau belum cukup konfirmasi. Periksa TX ID, lalu coba lagi dalam satu menit.','The transfer was not found or needs more confirmations. Check the ID and try again in a minute.')):
       error.status===409||error.status===422?Error(t('Transfer ini tidak bisa dicocokkan. Hubungi toko dan sertakan TX ID.','This transfer could not be matched. Contact the store and include the transaction ID.')):error
   }
 })
 if(late)localStorage.removeItem(r.id)
 // Opening the product again starts a new order.
 const source=sessionStorage.getItem('source:'+r.id)
 if(source){sessionStorage.removeItem(source);sessionStorage.removeItem('source:'+r.id)}
 poll(r)
}
function show(r){
 clearTimeout(timer)
 hideWallet()
 if(checkout&&r.status==='suspended'&&r.id===location.hash.slice(1)){
   current=r.id
   shown=r
   $('detail').hidden=true
   $('invoice-qr').replaceChildren()
   $('proof').replaceChildren()
   $('mode').textContent=''
   $('notice').hidden=false
   $('notice').textContent=t('Pembayaran dihentikan sementara. Jangan kirim dana.','Payments are paused. Do not send funds.')
   $('msg').textContent=''
   const form=$('verify')
   if(form.parentNode===$('detail'))$('detail').after(form)
   form.hidden=false
   $('hashLabel').textContent=t('Sudah membayar? Masukkan TX ID','Already paid? Enter TX ID')
   $('verifyButton').textContent=t('Periksa transaksi','Check transaction')
   form.elements[0].pattern=r.token==='KAS'?'[a-fA-F0-9]{64}':'0x[a-fA-F0-9]{64}'
   form.elements[0].placeholder=r.token==='KAS'?'Kaspa Tx ID':'0x…'
   form.onsubmit=action(()=>verify(r,form.elements[0].value.toLowerCase()))
   poll(r)
   return
 }
 if(r.status==='revoked'&&r.id===location.hash.slice(1))return showRevoked(r)
 if(shown?.status==='revoked')return location.reload()
 if(checkout&&$('verify').parentNode!==$('detail'))$('detail').append($('verify'))
 const repeat=current===r.id&&shown?.status!=='suspended'
 current=r.id
 shown=r
 const paid=r.status==='paid',local=r.chain==='0x7a69',sepolia=r.chain==='0xaa36a7'
 const kas=r.token==='KAS',bsc=r.chain==='0x38'
 if((checkout&&r.id!==location.hash.slice(1))||(bsc&&!validBscInvoice(r))||(!kas&&!bsc&&!local&&!sepolia)
    ||(checkout&&location.hostname==='pay.drackpay.online'&&!kas&&!bsc)){
   $('detail').hidden=true
   $('mode').textContent=$('notice').textContent=''
   throw Error(t('Tagihan tidak valid. Jangan kirim dana.','Invalid invoice. Do not send funds.'))
 }
 if(kas&&(r.chain!=='kaspa-mainnet'||!/^kaspa:[a-z0-9]+$/.test(r.recipient))){
   $('detail').hidden=true
   throw Error(t('Jaringan atau alamat Kaspa tidak valid','Invalid Kaspa network or address'))
 }
 if(checkout&&r.paymentTag&&location.pathname!=='/checkout/v2')history.replaceState(null,'','/checkout/v2#'+r.id)
 if(bsc){
   $('mode').textContent='USDT · BEP-20'
   $('notice').hidden=!paid
   $('notice').textContent=paid?t('Tagihan lunas. Jangan kirim ulang.','Invoice paid. Do not send again.'):''
 }else if(checkout)networkNotice(kas)
 const pending=!kas&&!paid&&!r.tx&&!!r.contract
 const box=$('detail')
 box.hidden=false
 $('amount').textContent=amount(r)
 $('status').textContent=status(r)
 $('status').classList.toggle('paid',paid)
 $('network').textContent=bsc?'BNB Smart Chain · Mainnet · BEP-20':kas?'Kaspa · Mainnet':local?t('Anvil · Token simulasi lokal','Anvil · Local mock tokens'):sepolia?'Ethereum Sepolia':t('Jaringan tidak didukung','Unsupported network')
 $('proof').replaceChildren()
 proof(t('Nama toko','Store name'),r.shop)
 if(!r.paymentTag||paid)proof(r.settlement?t('Dompet DRACK Pay','DRACK Pay wallet'):kas||bsc?t('Alamat dompet toko','Store wallet address'):t('Penerima','Recipient'),r.recipient)
 if(r.settlement)proof(t('Alur dana','Settlement'),t('DRACK Pay menerima KAS dan meneruskan dana ke toko setelah dipotong biaya.','DRACK Pay receives KAS and pays the store after fees.'))
 proof(t('Nomor pesanan','Order reference'),r.orderRef)
 if(r.senderBound&&!paid)proof(t('Dompet pengirim','Sending wallet'),t('Gunakan alamat yang Anda masukkan saat checkout.','Use the address you entered at checkout.'))
 if(!bsc&&!r.orderRef)proof(t('Referensi tagihan','Invoice reference'),r.id)
 if(bsc)proof(t('Kontrak token · jangan kirim ke sini','Token contract · do not send here'),r.contract)
 else if(!kas){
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
 $('copyAmount').hidden=!!r.paymentTag||!(bsc||kas)||r.status!=='pending'
 $('copyAmount').textContent=t('Salin nominal','Copy amount')
 $('copyAmount').onclick=action(async()=>{
   await navigator.clipboard.writeText(amount(r).split(' ')[0])
   if(current===r.id)$('copyAmount').textContent=t('Disalin','Copied')
 })
 $('copyRecipient').hidden=!!r.paymentTag||(!kas&&!bsc)||!['pending','underpaid'].includes(r.status)
 $('copyRecipient').textContent=t('Salin alamat','Copy address')
 $('copyRecipient').onclick=action(async()=>{
   await navigator.clipboard.writeText(r.recipient)
   if(current===r.id)$('copyRecipient').textContent=t('Disalin','Copied')
 })
 if(kas&&r.status==='confirming'){
   $('instructions').textContent=t('Pembayaran diterima dan menunggu '+r.required+' konfirmasi, sekitar dua menit. Jangan kirim ulang. Halaman ini boleh ditutup.','Payment received, waiting for '+r.required+' confirmations, about two minutes. Do not pay again. You can close this page.')
 }else if(kas&&r.shared&&r.status==='pending'){
   $('instructions').textContent=t('Kirim tepat '+amount(r)+' dalam satu transfer. Masukkan TX ID untuk memverifikasi pesanan ini.','Send exactly '+amount(r)+' in one transfer. Enter the transaction ID to verify this order.')
 }else if(kas&&r.status==='pending'){
   $('instructions').textContent=t('Gunakan dompet Kaspa Mainnet. Kirim tepat '+amount(r)+' satu kali ke alamat di atas. Bayar biaya jaringan terpisah. Pembayaran terdeteksi otomatis. Jika belum muncul setelah beberapa menit, tempel ID transaksi 64 digit heksadesimal tanpa 0x.','Use a Kaspa Mainnet wallet. Send exactly '+amount(r)+' once to the address above. Pay network fees separately. The payment is detected automatically. If it does not show after a few minutes, paste the 64-digit hexadecimal transaction ID without 0x.')
 }
 // The last digits belong to this order alone, so its payment is recognised by the amount.
 const own=r.status==='pending'&&!r.paymentTag&&r.price&&r.price!==r.units
 $('exact').hidden=!own
 if(own)$('exact').textContent=t('Kirim persis '+amount(r)+'. Harganya '+amount(r,r.price)+', ditambah '+amount(r,String(BigInt(r.units)-BigInt(r.price)))+' sebagai penanda pesanan Anda. Jangan dibulatkan.',
   'Send exactly '+amount(r)+'. The price is '+amount(r,r.price)+', plus '+amount(r,String(BigInt(r.units)-BigInt(r.price)))+' that marks your order. Do not round it.')
 linkTo(r)
 if(kas&&r.automatic&&r.status==='pending')$('instructions').textContent=t((own?'Kirim':'Kirim tepat '+amount(r))+' dalam satu transfer. Pembayaran tercatat sendiri, halaman ini boleh ditutup.',(own?'Send it':'Send exactly '+amount(r))+' in one transfer. The payment is recorded by itself. You can close this page.')
 if(r.paymentTag&&r.status==='pending')$('instructions').textContent=t('Pindai QR dengan DRACK Wallet versi terbaru. Nomor pesanan disertakan otomatis.','Scan with the latest DRACK Wallet. The order reference is included automatically.')
 if(paid){
   const source=sessionStorage.getItem('source:'+r.id)
   if(/^product:[a-f0-9]{48}$/.test(source)){
     sessionStorage.removeItem(source)
     $('again').hidden=false
     $('again').href='/product#'+source.slice(8)
     $('again').textContent=t('Pesan lagi','Order again')
   }
   sessionStorage.removeItem('source:'+r.id)
 }
 const qrBox=$('invoice-qr')
 if(!repeat||r.status!=='pending'){
   qrBox.replaceChildren()
   if(!r.paymentTag&&r.automatic&&checkout&&r.status==='pending'){
     const mode=document.createElement('button')
     mode.type='button'
     let alternate=0
     function draw(){
       const qr=!alternate?invoiceQR(r,location.origin,en):walletQR(r,en,bsc&&alternate===2)
       mode.textContent=kas?(alternate?'DRACK Wallet':t('Dompet Kaspa lain','Other Kaspa wallets')):
         [t('Dompet BSC lain','Other BSC wallets'),t('QR alamat saja','Address QR'),'DRACK Wallet'][alternate]
       if(qr)qrBox.replaceChildren(qr,mode)
     }
     mode.onclick=()=>{alternate=(alternate+1)%(kas?2:3);draw()}
     draw()
   }else{
     const qr=typeof invoiceQR==='function' && invoiceQR(r,checkout?location.origin:checkoutOrigin,en)
     if(qr)qrBox.append(qr)
   }
 }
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
 $('printReceipt').hidden=!paid
 $('printReceipt').textContent=t('Cetak bukti pembayaran','Print receipt')
 $('printReceipt').onclick=()=>window.print()
 $('manual').hidden=!r.automatic||paid||r.status!=='pending'
 $('manual').textContent=t('Sudah bayar? Periksa TX ID','Already paid? Check TX ID')
 $('manual').onclick=()=>{$('verify').hidden=false;$('manual').hidden=true;$('verify').elements[0].focus()}
 $('verify').hidden=!!r.automatic||paid||(kas&&r.status==='confirming')
 $('hashLabel').textContent=kas?'Kaspa Tx ID':t('Hash transaksi','Transaction hash')
 $('verifyButton').textContent=t('Verifikasi transaksi','Verify transaction')
 if(typeof showGoods==='function')showGoods(r)
 if(!repeat&&!checkout)box.scrollIntoView({block:'nearest'})
 walletButton(r)
 if(kas)poll(r)
 if(paid){$('msg').textContent='';localStorage.removeItem(r.id);return}
 const input=$('verify').elements[0]
 input.pattern=kas?'[a-fA-F0-9]{64}':'0x[a-fA-F0-9]{64}'
 input.placeholder=kas?'Kaspa Tx ID':'0x… Tx hash'
 // Keep what the payer is typing when the page refreshes itself.
 if((!kas&&!bsc)||!repeat)input.value=(!kas&&r.tx)||localStorage[r.id]||''
 if(bsc){
   if(!r.paymentTag)$('instructions').textContent=input.value?t('Sudah mengirim USDT? Jangan kirim ulang. Verifikasi hash transaksi di bawah.','If you sent USDT, do not send it again. Verify the hash below.'):
     t('Kirim tepat '+amount(r)+' dari dompet pribadi dalam satu transfer. Siapkan BNB untuk biaya jaringan. Tempel hash transaksi setelah mengirim.','Send exactly '+amount(r)+' in one transfer from a personal wallet. Keep BNB for gas. Paste the hash after sending.')
   if(r.automatic&&!r.paymentTag)$('instructions').textContent=t((own?'Kirim':'Kirim tepat '+amount(r))+' lewat BNB Smart Chain (BEP-20) dalam satu transfer. Pembayaran tercatat sendiri, halaman ini boleh ditutup.',(own?'Send it':'Send exactly '+amount(r))+' on BNB Smart Chain (BEP-20) in one transfer. The payment is recorded by itself. You can close this page.')
   if(input.value)$('copyRecipient').hidden=$('copyAmount').hidden=true
   input.oninput=()=>{$('progress').textContent='';clearTimeout(timer);poll(r)}
   $('verify').onsubmit=action(()=>verifyBsc(r,input.value.toLowerCase()))
   poll(r)
   return
 }
 $('verify').onsubmit=action(()=>verify(r,input.value.toLowerCase()))
 if(!kas&&r.tx)timer=setTimeout(()=>verify(r,r.tx).catch(e=>$('msg').textContent=e.message),15000)
}

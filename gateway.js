const $=id=>document.getElementById(id)
const en=localStorage.language==='en',t=(id,english)=>en?english:id
const checkout=location.pathname==='/checkout'
const api='/api/invoices'
let current,requestId,timer
document.documentElement.lang=en?'en':'id'
$('language').textContent=t('EN','ID')
$('language').onclick=()=>{localStorage.language=t('en','id');location.reload()}
$('title').textContent=checkout?t('Pembayaran token','Token checkout'):t('Tagihan token','Token invoices')
$('notice').textContent=t('USDT dan USDC uji saja. Gunakan dompet uji dan ETH uji untuk biaya gas.','Test USDT and USDC only. Use a test wallet and test ETH for gas.')
$('amountLabel').textContent=t('Nominal · hingga 6 desimal','Amount · up to 6 decimal places')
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
function amount(r){
 const units=String(r.units).padStart(7,'0')
 const fraction=units.slice(-6).replace(/0+$/,'')
 return units.slice(0,-6)+(fraction?'.'+fraction:'')+' '+r.token
}
const status=r=>r.status==='paid'?t('Lunas','Paid'):r.status==='confirming'?t('Menunggu finalisasi','Confirming'):t('Menunggu','Pending')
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
 const units=BigInt(whole+fraction.padEnd(6,'0')).toString()
 if(units==='0')throw Error(t('Nominal harus positif','Enter a positive amount'))
 const token=$('token').value
 requestId??=crypto.randomUUID()
 const r=await call('',{units,token},requestId)
 requestId=null
 e.target.reset()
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
 $('demo').hidden=true
 $('merchant').remove()
 const id=location.hash.slice(1)
 if(/^0x[a-f0-9]{64}$/.test(id))call('/'+id).then(show).catch(e=>$('msg').textContent=e.message)
 else $('msg').textContent='Invalid invoice'
}else{
 list().catch(e=>$('msg').textContent=e.message)
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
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
function show(r){
 clearTimeout(timer)
 current=r.id
 const paid=r.status==='paid',local=r.chain==='0x7a69',sepolia=r.chain==='0xaa36a7'
 const pending=!paid&&!r.tx&&!!r.contract
 const box=$('detail')
 box.hidden=false
 $('amount').textContent=amount(r)
 $('status').textContent=status(r)
 $('network').textContent=local?t('Anvil · Token simulasi lokal','Anvil · Local mock tokens'):sepolia?'Ethereum Sepolia':t('Jaringan tidak didukung','Unsupported network')
 $('proof').replaceChildren()
 proof(t('Penerima','Recipient'),r.recipient)
 proof(t('Referensi tagihan','Invoice reference'),r.id)
 proof(t('Kontrak pembayaran','Payment contract'),r.contract)
 proof(t('Alamat token','Token address'),r.tokenAddress)
 proof(t('Hash transaksi','Transaction hash'),r.tx)
 proof(t('Bukti blok · hash','Block proof · hash'),r.blockHash)
 $('progress').textContent=''
 $('instructions').textContent=''
 const link=location.origin+'/checkout#'+r.id
 $('copy').hidden=$('link').hidden=checkout
 $('link').href=link
 $('copy').textContent=t('Salin tautan','Copy link')
 $('copy').onclick=action(async()=>{
   await navigator.clipboard.writeText(link)
   if(current===r.id)$('copy').textContent=t('Disalin','Copied')
 })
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
 $('verify').hidden=paid
 $('verifyButton').textContent=t('Verifikasi transaksi','Verify transaction')
 box.scrollIntoView({block:'nearest'})
 if(paid){localStorage.removeItem(r.id);return}
 const input=$('verify').elements[0]
 input.value=r.tx||localStorage[r.id]||''
 $('verify').onsubmit=action(()=>verify(r,input.value.toLowerCase()))
 if(r.tx)timer=setTimeout(()=>verify(r,r.tx).catch(e=>$('msg').textContent=e.message),15000)
}

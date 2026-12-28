const $=id=>document.getElementById(id)
const en=localStorage.language==='en',t=(id,english)=>en?english:id
const checkout=location.pathname==='/checkout'
const api='/api/invoices'
let key='',current,requestId,timer
document.documentElement.lang=en?'en':'id'
$('language').textContent=t('EN','ID')
$('language').onclick=()=>{localStorage.language=t('en','id');location.reload()}
$('title').textContent=checkout?t('Pembayaran ETH','ETH checkout'):t('Tagihan ETH','ETH invoices')
$('notice').textContent=t('Hanya ETH uji. Jangan gunakan dana nyata.','Test ETH only. Never send real funds.')
$('connect').textContent=t('Masuk','Sign in')
$('new').textContent=t('Tagihan baru','New invoice')
$('logout').textContent=t('Keluar','Sign out')
$('submit').textContent=t('Buat tagihan','Create invoice')
$('history').textContent=t('Tagihan terakhir','Recent invoices')
$('demo').textContent=t('Buka dasbor simulasi multi-mata uang','Open multi-currency demo')
$('logout').onclick=()=>location.reload()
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
 if(key)headers.Authorization='Bearer '+key
 if(rid)headers['Idempotency-Key']=rid
 const res=await fetch(api+path,{headers,method:body?'POST':'GET',body:JSON.stringify(body)})
 const data=await res.json()
 if(!res.ok)throw Error(data.error)
 return data
}
const amount=r=>'0.'+r.wei.padStart(18,'0').replace(/0+$/,'')+' ETH'
const status=r=>r.status==='paid'?t('Lunas','Paid'):r.status==='confirming'?t('Menunggu finalisasi','Confirming'):t('Menunggu','Pending')
async function list(){
 const rows=await call()
 $('login').hidden=true
 $('merchant').hidden=false
 $('items').replaceChildren()
 for(const r of rows){
   const b=document.createElement('button')
   b.textContent=r.id.slice(0,10)+'… · '+amount(r)+' · '+status(r)
   b.onclick=action(async()=>show(await call('/'+r.id)))
   $('items').append(b)
 }
}
$('auth').onsubmit=action(async e=>{
 key=e.target.elements[0].value
 await list()
 e.target.reset()
})
$('refresh').onclick=action(list)
$('create').oninput=()=>requestId=null
$('create').onsubmit=action(async e=>{
 const wei=BigInt(e.target.elements[0].value.slice(2).padEnd(18,'0')).toString()
 requestId??=crypto.randomUUID()
 const r=await call('',{wei},requestId)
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
 if(key)await list()
}
function show(r){
 clearTimeout(timer)
 current=r.id
 const paid=r.status==='paid',local=r.chain==='0x7a69'
 const box=$('detail')
 const link=location.origin+'/checkout#'+r.id
 box.hidden=false
 box.innerHTML=`<div class="flex"><h2>${amount(r)}</h2><b>${status(r)}</b></div>
 <p>${local?'Anvil · Local':'Ethereum Sepolia'}</p>
 ${t('Penerima','Recipient')}<code>${r.recipient}</code>
 ${t('Referensi wajib','Required reference')} · data<code>${r.id}</code>
 ${r.tx?'<p>Tx</p><code>'+r.tx+'</code>':''}
 <div class="actions">
 ${key?'<a href="'+link+'" target="_blank" rel="noopener">Checkout ↗</a><button id="copy">'+t('Salin tautan','Copy link')+'</button>':''}
 ${!paid&&!r.tx&&(!local||key)?'<button id="pay" class="primary">'+(local?t('Bayar via Anvil','Pay via Anvil'):t('Bayar dengan dompet','Pay with wallet'))+'</button>':''}
 </div>
 ${paid?'':'<form id="verify"><input aria-label="Tx hash" placeholder="0x… Tx hash" required pattern="0x[a-fA-F0-9]{64}"><button>'+t('Verifikasi transaksi','Verify transaction')+'</button></form>'}`
 if(key)$('copy').onclick=action(async()=>{await navigator.clipboard.writeText(link);$('copy').textContent=t('Disalin','Copied')})
 box.scrollIntoView({block:'nearest'})
 if(paid){localStorage.removeItem(r.id);return}
 const input=$('verify').elements[0]
 input.value=r.tx||localStorage[r.id]||''
 $('verify').onsubmit=action(()=>verify(r,input.value.toLowerCase()))
 if(r.tx)timer=setTimeout(()=>verify(r,r.tx).catch(e=>$('msg').textContent=e.message),15000)
 if($('pay'))$('pay').onclick=action(async e=>{
   if(local){
     const result=await call('/'+r.id+'/local-pay',{})
     if(current===r.id)show(result)
     await list()
     return
   }
   const wallet=window.ethereum
   if(!wallet)throw Error(t('Dompet EVM tidak ditemukan','EVM wallet missing'))
   const [from]=await wallet.request({method:'eth_requestAccounts'})
   if(await wallet.request({method:'eth_chainId'})!=='0xaa36a7')throw Error('Switch to Ethereum Sepolia')
   const hash=await wallet.request({method:'eth_sendTransaction',params:[{from,to:r.recipient,data:r.id,chainId:r.chain,value:'0x'+BigInt(r.wei).toString(16)}]})
   input.value=hash
   if(current===r.id)$('pay')?.remove()
   await verify(r,hash)
 })
}
if(checkout){
 const id=location.hash.slice(1)
 if(/^0x[a-f0-9]{64}$/.test(id))call('/'+id).then(show).catch(e=>$('msg').textContent=e.message)
 else $('msg').textContent='Invalid invoice'
}else $('login').hidden=false

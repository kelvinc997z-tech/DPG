import {stable,tokenApi} from './stable.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {gateway,rpc} from './server.js'
import {local} from './dev.js'
import {once} from 'node:events'

test('Anvil + merchant API',async t=>{
 const c=await local(18546)
 const server=gateway(c).listen(0,'127.0.0.1')
 t.after(()=>{server.close();c.stop()})
 await once(server,'listening')
 async function request(path='',data,code=200,merchant=false,rid='invoice-A'){
   const headers={'content-type':'application/json','idempotency-key':rid}
   if(merchant)headers.authorization='Bearer '+c.key
   const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/invoices'+path,
    {method:data?'POST':'GET',body:data?JSON.stringify(data):undefined,headers})
   const item=await res.json()
   assert.equal(res.status,code,JSON.stringify(item))
   return item
 }
 await request('',null,401)
 await request('',{wei:'0'},400,true)
 await request('',{wei:'1',currency:'IDR'},400,true)
 const order={token:'USDT',units:'25000000',orderRef:'SHOP-123'}
 for(const bad of [{token:'ETH',units:'1'},{token:'USDT',units:'0'},{token:'USDC',units:'0.1'}])
  await request('',bad,400,true)
 await request('',{...order,orderRef:'=BAD'},400,true)
 const a=await request('',order,200,true)
 assert.equal((await request('/'+a.id)).orderRef,'SHOP-123')
 await request('',{...order,orderRef:'SHOP-124'},409,true)
 assert.equal((await request('',order,200,true)).id,a.id)
 await request('',{...order,units:'124'},409,true)
 const b=await request('',{...order,token:'USDC'},200,true,'invoice-B')
 const path='/'+a.id
 await request(path+'/local-pay',{},401)
 const send=(to,data)=>rpc(c.url,'eth_sendTransaction',[{from:c.localPayer,to,data}])
 const balance=async token=>BigInt(await rpc(c.url,'eth_call',[{to:token,data:tokenApi.encodeFunctionData('balanceOf',[c.address])},'latest']))
 await send(a.tokenAddress,a.approveData)
 for(const args of [[a.id,b.tokenAddress,a.units],[a.id,a.tokenAddress,'1']]){
   const data=stable.encodeFunctionData('pay',args)
   await assert.rejects(rpc(c.url,'eth_call',[{from:c.localPayer,to:c.contract,data},'latest']))
 }
 assert.equal(await balance(a.tokenAddress),0n)
 const hash=await send(c.contract,a.payData)
 const result=await request(path+'/verify',{hash})
 assert.equal(result.status,'paid')
 assert.equal(await balance(a.tokenAddress),25000000n)
 assert.deepEqual(await request(path+'/verify',{hash}),result)
 await send(a.tokenAddress,a.approveData)
 await assert.rejects(rpc(c.url,'eth_call',[{from:c.localPayer,to:c.contract,data:a.payData},'latest']))
 await request('/'+b.id+'/verify',{hash},422)
 assert.equal((await request('/'+b.id+'/local-pay',{},200,true)).status,'paid')
 assert.equal(await balance(b.tokenAddress),25000000n)
 assert.equal((await request('',null,200,true)).length,2)
})

test('Sepolia RPC fixture waits for finality and retains payment across restart',async t=>{
 const {mkdtempSync}=await import('node:fs')
 const {tmpdir}=await import('node:os')
 const config={contract:'0x'+'4'.repeat(40),tokens:{USDT:'0x'+'5'.repeat(40),USDC:'0x'+'6'.repeat(40)},key:'x'.repeat(40),address:'0x'+'1'.repeat(40),url:'https://example.invalid',file:mkdtempSync(tmpdir()+'/drack-test-')+'/test.sqlite'}
 const fetchApi=globalThis.fetch
 const chainId='0xaa36a7',hash='0x'+'2'.repeat(64),blockHash='0x'+'3'.repeat(64)
 let final=false,id
 t.mock.method(globalThis,'fetch',async(url,{body})=>{
   assert.equal(url,config.url)
   const {method,params}=JSON.parse(body)
   const fields={blockHash,blockNumber:'0xb'}
   const payer='0x'+'7'.repeat(40)
   const token=config.tokens.USDC
   if(method==='eth_call'){
     const {to,data}=params[0]
     const fn=to===config.contract?stable.parseTransaction({data}).name:'decimals'
     const value={merchant:config.address,usdt:config.tokens.USDT,usdc:token,decimals:6}[fn]
     return Response.json({result:(fn==='decimals'?tokenApi:stable).encodeFunctionResult(fn,[value])})
   }
   const args=[id||hash,token,'1']
   const logs=[{address:config.contract,...stable.encodeEventLog('Paid',[args[0],token,payer,config.address,1])},
     {address:token,...tokenApi.encodeEventLog('Transfer',[payer,config.address,1])}]
   const result={
     eth_chainId:chainId,eth_blockNumber:'0xa',
     eth_getTransactionByHash:{...fields,chainId,hash,input:stable.encodeFunctionData('pay',args),from:payer,to:config.contract,value:'0x0'},
     eth_getTransactionReceipt:{...fields,status:'0x1',transactionHash:hash,logs},
     eth_getBlockByNumber:params[0]==='finalized'?{number:final?'0xb':'0xa'}:{hash:blockHash,transactions:[hash]}
   }[method]
   return Response.json({result})
 })
 let server
 const start=async()=>{server=gateway(config).listen(0,'127.0.0.1');await once(server,'listening')}
 await start()
 t.after(()=>server.close())
 async function request(path,body){
   const res=await fetchApi('http://127.0.0.1:'+server.address().port+'/api/invoices'+path,{
     headers:{authorization:'Bearer '+config.key,'content-type':'application/json','idempotency-key':'sepolia-test'},
     method:body?'POST':'GET',body:JSON.stringify(body)})
   assert.equal(res.status,200)
   return res.json()
 }
 id=(await request('',{token:'USDC',units:'1'})).id
 assert.equal((await request('/'+id+'/verify',{hash})).status,'confirming')
 assert.equal((await request('/'+id)).status,'pending')
 final=true
 assert.equal((await request('/'+id+'/verify',{hash})).status,'paid')
 server.close()
 await once(server,'close')
 await start()
 assert.equal((await request('/'+id)).tx,hash)
})

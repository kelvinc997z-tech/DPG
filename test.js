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
 const a=await request('',{wei:'123'},200,true)
 assert.equal((await request('',{wei:'123'},200,true)).id,a.id)
 await request('',{wei:'124'},409,true)
 const b=await request('',{wei:'123'},200,true,'invoice-B')
 const path='/'+a.id
 await request(path+'/local-pay',{},401)
 const send=overrides=>rpc(c.url,'eth_sendTransaction',[{from:c.localPayer,to:c.address,value:'0x7b',data:a.id,...overrides}])
 for(const bad of [{value:'0x7c'},{to:c.localPayer},{data:b.id}]){
  await request(path+'/verify',{hash:await send(bad)},422)
 }
 assert.equal((await request(path)).status,'pending')
 const hash=await send({})
 const result=await request(path+'/verify',{hash})
 assert.equal(result.status,'paid')
 assert.deepEqual(await request(path+'/verify',{hash}),result)
 await request('/'+b.id+'/verify',{hash},422)
 assert.equal((await request('/'+b.id+'/local-pay',{},200,true)).status,'paid')
 assert.equal((await request('',null,200,true)).length,2)
})

test('Sepolia RPC fixture waits for finality and retains payment across restart',async t=>{
 const {mkdtempSync}=await import('node:fs')
 const {tmpdir}=await import('node:os')
 const config={key:'x'.repeat(40),address:'0x'+'1'.repeat(40),url:'https://example.invalid',file:mkdtempSync(tmpdir()+'/drack-test-')+'/test.sqlite'}
 const fetchApi=globalThis.fetch
 const chainId='0xaa36a7',hash='0x'+'2'.repeat(64),blockHash='0x'+'3'.repeat(64)
 let final=false,id
 t.mock.method(globalThis,'fetch',async(url,{body})=>{
   assert.equal(url,config.url)
   const {method,params}=JSON.parse(body)
   const fields={blockHash,blockNumber:'0xb'}
   const result={
     eth_chainId:chainId,eth_blockNumber:'0xa',
     eth_getTransactionByHash:{...fields,chainId,hash,input:id,to:config.address,value:'0x1'},
     eth_getTransactionReceipt:{...fields,status:'0x1',transactionHash:hash},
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
 id=(await request('',{wei:'1'})).id
 assert.equal((await request('/'+id+'/verify',{hash})).status,'confirming')
 assert.equal((await request('/'+id)).status,'pending')
 final=true
 assert.equal((await request('/'+id+'/verify',{hash})).status,'paid')
 server.close()
 await once(server,'close')
 await start()
 assert.equal((await request('/'+id)).tx,hash)
})

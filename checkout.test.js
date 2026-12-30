import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {request as http} from 'node:http'
import {PublicKey} from 'kaspa-wasm'
import {gateway} from './server.js'

const key='x'.repeat(40), origin='https://pay.example.test'
const address=new PublicKey('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798').toAddress(0).toString()
const config=extra=>({key,kaspa:[address],file:mkdtempSync(tmpdir()+'/drack-test-')+'/test.sqlite',...extra})

async function start(t,extra){
  const server=gateway(config(extra))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  if(server.checkout){server.checkout.listen(0,'127.0.0.1');await once(server.checkout,'listening')}
  t.after(()=>server.close())
  // fetch() will not send another Host header, and these tests are about that header.
  const send=target=>(path,{method='GET',host,headers={},body}={})=>new Promise((resolve,reject)=>{
    const req=http({port:target.address().port,host:'127.0.0.1',path,method,
      headers:{host:host??'127.0.0.1:'+target.address().port,...headers}},async res=>{
      let text=''
      for await(const part of res)text+=part
      let json;try{json=JSON.parse(text)}catch{}
      resolve({status:res.statusCode,headers:res.headers,text,json})
    })
    req.on('error',reject)
    req.end(body)
  })
  const local=send(server), open=server.checkout&&send(server.checkout)
  return {server,local,open:open&&((path,options)=>open(path,{host:'pay.example.test',...options}))}
}
function kaspaApi(t,txs=[]){
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('blue-score'))return Response.json({blueScore:1000})
    return url.includes('/addresses/')?Response.json(txs):new Response('',{status:404})
  })
}
const merchant={authorization:'Bearer '+key,'content-type':'application/json'}
const create=async local=>(await local('/api/invoices',{method:'POST',headers:{...merchant,'idempotency-key':'order-secret-1'},
  body:JSON.stringify({token:'KAS',units:'100000000'})})).json

test('Public checkout is off unless the operator sets an https origin',async t=>{
  const {server,local}=await start(t)
  assert.equal(server.checkout,null)
  assert.equal((await local('/api/methods',{headers:merchant})).json.checkout,null)
  assert.equal((await local('/checkout')).status,200)
  assert.equal((await local('/checkout',{host:'pay.example.test'})).status,403)
  for(const publicUrl of ['http://pay.example.test','https://pay.example.test/shop','https://a:b@pay.example.test','pay.example.test'])
    assert.throws(()=>gateway(config({publicUrl})),/PUBLIC_URL/,publicUrl)
})

test('Turning it on leaves the merchant listener on loopback names only',async t=>{
  const {local}=await start(t,{publicUrl:origin})
  for(const path of ['/login','/dashboard','/checkout','/api/invoices'])
    assert.equal((await local(path,{host:'pay.example.test',headers:merchant})).status,403,path)
  assert.equal((await local('/api/invoices')).status,401)
  assert.equal((await local('/api/methods',{headers:merchant})).json.checkout,origin)
})

test('The public listener has no merchant route, even with the merchant key',async t=>{
  kaspaApi(t)
  const {local,open}=await start(t,{publicUrl:origin})
  const invoice=await create(local)
  const auth={headers:merchant}
  for(const path of ['/','/login','/login.js','/dashboard','/demo','/demo.html','/dashboard.js','/dashboard.css','/report.js','/api/report','/api/report/invoices','/server.js','/package.json','/.env.kaspa','/gateway.sqlite',
    '/api/invoices','/api/methods','/api/login','/api/logout','/checkout/../dashboard','/api/invoices/'+invoice.id+'/local-pay']){
    assert.equal((await open(path)).status,404,path)
    assert.equal((await open(path,auth)).status,404,path+' with key')
    const post=await open(path,{method:'POST',headers:{...merchant,origin,'idempotency-key':'order-secret-2'},body:JSON.stringify({token:'KAS',units:'1',key})})
    assert.equal(post.status,404,'POST '+path)
    assert.equal(post.headers['set-cookie'],undefined)
  }
  assert.equal((await local('/api/invoices',auth)).json.length,1)
})

test('A customer can open an invoice by link and nothing else',async t=>{
  kaspaApi(t)
  const {local,open}=await start(t,{publicUrl:origin})
  const invoice=await create(local)
  const page=await open('/checkout?utm_source=chat')
  assert.equal(page.status,200)
  assert.match(page.headers['content-security-policy'],/frame-ancestors 'none'/)
  assert.match(page.headers['strict-transport-security'],/max-age/)
  assert.match(page.headers['x-robots-tag'],/noindex/)
  assert.equal(page.headers['cache-control'],'no-store')
  for(const path of ['/qr-lib.js','/invoice-qr.js','/gateway.js','/style.css','/assets/logo.png','/assets/Onest-var.woff2'])assert.equal((await open(path)).status,200,path)
  const seen=await open('/api/invoices/'+invoice.id)
  assert.equal(seen.status,200)
  assert.equal(seen.json.recipient,address)
  assert.ok(!seen.text.includes('order-secret-1'),'the merchant order reference stays private')
  assert.equal((await open('/api/invoices/0x'+'0'.repeat(64))).status,404)
  for(const host of ['127.0.0.1','localhost','evil.test','pay.example.test.evil.test','pay.example.test:444'])
    assert.equal((await open('/api/invoices/'+invoice.id,{host})).status,403,host)
})

test('Public verification reports payments, refuses other origins and is rate limited',async t=>{
  const hash='a'.repeat(64)
  const txs=[]
  kaspaApi(t,txs)
  const {local,open}=await start(t,{publicUrl:origin})
  const invoice=await create(local)
  txs.push({transaction_id:hash,is_accepted:true,subnetwork_id:'0'.repeat(40),inputs:[{}],accepting_block_hash:'b'.repeat(64),
    accepting_block_blue_score:1001,outputs:[{index:0,script_public_key_address:address,amount:40000000}]})
  const verify=(from=origin,body=JSON.stringify({hash}))=>open('/api/invoices/'+invoice.id+'/verify',{method:'POST',
    headers:{'content-type':'application/json',...(from&&{origin:from})},body})
  assert.equal((await verify('https://evil.test')).status,403)
  const result=await verify()
  assert.equal(result.status,200)
  assert.equal(result.json.status,'underpaid')
  assert.equal(result.json.missing,'60000000')
  assert.equal((await verify(origin,'x'.repeat(5000))).status,413)
  const codes=[]
  for(let i=0;i<8;i++)codes.push((await verify()).status)
  assert.equal(codes[0],200)
  assert.equal(codes.at(-1),429)
  assert.equal((await open('/api/invoices/'+invoice.id)).status,200,'reading the invoice still works')
})

import {PrivateKey,signMessage} from 'kaspa-wasm'
test('Signed KAS registration isolates shops, addresses, checkout and credentials',async t=>{
  kaspaApi(t)
  const host='merchant.example.test',from='https://'+host
  const {local,open}=await start(t,{publicUrl:origin,registration:true,merchantUrl:from,kaspa:[]})
  const send=(path,body,token)=>local('/api/'+path,{host,method:body?'POST':'GET',
    headers:{origin:from,'content-type':'application/json','idempotency-key':'same-order',...(token?{authorization:'Bearer '+token}:{})},
    body:JSON.stringify(body)})
  async function proof(n,name,token){
    const privateKey=new PrivateKey(n.repeat(64)),publicKey=privateKey.toKeypair().publicKey
    const address=new PublicKey(publicKey).toAddress(0).toString()
    const {json:{message,expires}}=await send(token?'wallets/message':'register/message',{name,address},token)
    return {name,address,publicKey,expires,signature:signMessage({message,privateKey})}
  }
  const first=await proof('1','Toko A'),second=await proof('2','Toko B')
  assert.equal((await send('register',{...first,name:'Other'})).status,400)
  assert.equal((await send('register',{...first,signature:second.signature})).status,400)
  const a=(await send('register',first)).json.key,b=(await send('register',second)).json.key
  assert.match(a,/^dp_/)
  assert.equal((await send('register',first)).status,409)
  const login=await send('login',{key:a})
  assert.match(login.headers['set-cookie'][0],/Secure/)
  const cookie=login.headers['set-cookie'][0].split(';')[0]
  assert.equal((await local('/api/methods',{host,headers:{cookie}})).json.shop,'Toko A')
  const order={token:'KAS',units:'123'}
  const invoice=(await send('invoices',order,a)).json
  assert.equal(invoice.recipient,first.address)
  assert.equal((await send('invoices',order,b)).json.recipient,second.address)
  assert.equal((await send('report',undefined,a)).json.invoices,1)
  assert.equal((await send('report',undefined,key)).json.invoices,0)
  assert.equal((await send('invoices/'+invoice.id,undefined,b)).status,404)
  assert.equal((await send('invoices',{...order,token:'USDC'},a)).status,403)
  const seen=await open('/api/invoices/'+invoice.id)
  assert.equal(seen.json.shop,'Toko A')
  assert.equal(seen.json.recipient,first.address)
  assert.ok(!seen.text.includes(a)&&!seen.text.includes(first.signature))
  assert.equal((await open('/api/register')).status,404)
  const next=await proof('3',undefined,a)
  assert.equal((await send('wallets',next,b)).status,400)
  assert.equal((await send('wallets',next,a)).status,200)
  assert.equal((await send('methods',undefined,a)).json.nextAddress,next.address)
})

test('QR contains only a pending mainnet invoice link on the canonical checkout host',async()=>{
  const {runInNewContext}=await import('node:vm')
  const {readFileSync}=await import('node:fs')
  const values=[]
  const renderer=runInNewContext(readFileSync('invoice-qr.js','utf8')+';invoiceQR',{
    qrcode:()=>({addData:v=>values.push(v),make(){},getModuleCount:()=>0}),
    document:{createElement:()=>({style:{},append(){},getContext:()=>({fillRect(){}})})}
  })
  const row={token:'KAS',chain:'kaspa-mainnet',status:'pending',id:'0x'+'a'.repeat(64),recipient:'private',orderRef:'hidden'}
  const host='https://pay.drackpay.online'
  for(const bad of [{status:'paid'},{status:'confirming'},{status:'underpaid'},{id:row.id+'?x'},{chain:'0x38'}]){
    assert.equal(renderer({...row,...bad},host),null)
  }
  assert.equal(renderer(row,host+'.invalid'),null)
  renderer(row,host)
  renderer({...row,token:'USDT',chain:'0x38'},host)
  assert.deepEqual(values,[host+'/checkout#'+row.id,host+'/checkout#'+row.id])
  const marked={...row,paymentTag:'44504701'+'ab'.repeat(16)}
  renderer(marked,host)
  assert.equal(values.at(-1),host+'/checkout/v2#'+row.id)
  const native=runInNewContext(readFileSync('invoice-qr.js','utf8')+';walletQR',{qrcode:()=>{throw Error('unsafe fallback')}})
  assert.equal(native({...marked,units:'5',recipient:'kaspa:'+'a'.repeat(61)},false),null)
})

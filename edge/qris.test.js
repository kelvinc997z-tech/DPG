import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {midtransSandbox,qrisRoute,qrisSandbox} from './qris.js'

const providerId = '0d8178e1-c6c7-4ab4-81a6-893be9d924ab'
const requestId = '11111111-1111-4111-8111-111111111111'
const email = 'test@example.org'
const req = new Request('https://pay.drackpay.online/qris')
const providerResult = (id, status, changes = {}) => ({
  order_id: 'drack-qris-' + id, transaction_id: providerId, gross_amount: '27500.00',
  payment_type: 'qris', currency: 'IDR', transaction_status: status,
  status_code: status === 'pending' ? '201' : '200', ...changes,
})

test('Midtrans adapter uses only sandbox, creates exact IDR amount, and validates settlement', async () => {
  let transaction
  const provider = midtransSandbox('sandbox-key', async (url, options) => {
    assert.equal(new URL(url).origin, 'https://api.sandbox.midtrans.com')
    assert.equal(options.redirect, 'manual')
    assert.match(options.headers.Authorization, /^Basic /)
    if (url.endsWith('/charge')) {
      transaction = JSON.parse(options.body)
      return Response.json(providerResult(requestId, 'pending'))
    }
    if (url.endsWith('/qr-code')) {
      assert.match(url, new RegExp(providerId + '/qr-code$'))
      return new Response(null, {headers: {'Content-Type': 'image/png'}})
    }
    return Response.json(providerResult(requestId, 'settlement'))
  })
  const row = {id: requestId, amount: 27500}
  assert.deepEqual(await provider.charge(row), {providerId, status: 'pending'})
  assert.deepEqual(transaction, {
    payment_type: 'qris', transaction_details: {order_id: 'drack-qris-' + requestId, gross_amount: 27500},
    qris: {acquirer: 'gopay'},
  })
  assert.equal((await provider.image(providerId)).headers.get('Content-Type'), 'image/png')
  assert.equal((await provider.status({...row, providerId})).status, 'paid')
  const mismatched = midtransSandbox('sandbox-key', async () =>
    Response.json(providerResult(requestId, 'settlement', {gross_amount: '1.00'})))
  await assert.rejects(() => mismatched.status(row), /Unexpected/)
  for(const changes of [{fraud_status:'deny'},{status_code:'202'},{currency:'USD'},{order_id:'other'}]){
    const invalid=midtransSandbox('sandbox-key',async()=>Response.json(providerResult(requestId,'settlement',changes)))
    await assert.rejects(()=>invalid.status(row),/Unexpected/)
  }
})

test('sandbox checkout is allowlisted, idempotent and only becomes paid from provider status', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const env = {MIDTRANS_SANDBOX_SERVER_KEY: 'sandbox-key', QRIS_SANDBOX_MERCHANT_EMAIL: email}
  const check = (valid, status, message) => {
    if (!valid) throw Object.assign(new Error(message), {status})
  }
  const disabled = qrisSandbox(db, {}, check, Response.json, () => {})
  assert.equal(disabled.allowed(email), false)
  let charges = 0
  const service = qrisSandbox(db, env, check, (body, status) => Response.json(body, {status}), () => {}, () => ({
    async charge() { charges++; return {providerId, status: 'pending'} },
    async status() { return {providerId, status: 'paid'} },
  }))
  await assert.rejects(() => service.create('other', 'other@example.org', requestId, {amount: 27500}), {status: 404})
  const first = await (await service.create('merchant', email, requestId, {amount: 27500})).json()
  const retry = await (await service.create('merchant', email, requestId, {amount: 27500})).json()
  await assert.rejects(() => service.create('merchant', email, requestId, {amount: 30000}), {status: 409})
  assert.deepEqual(first, {id: retry.id, amount: 27500, status: 'pending', sandbox: true})
  assert.equal(charges, 1)
  const route = ('/api/qris/' + first.id).match(qrisRoute)
  assert.equal((await (await service.checkout(route, 'peer', req)).json()).status, 'pending')
  db.prepare('UPDATE qris_sandbox SET updated=0 WHERE id=?').run(first.id)
  assert.equal((await (await service.checkout(route, 'peer', req)).json()).status, 'paid')
})

test('owner quotes QRIS to buyer KAS, rechecks settlement and simulates only once', async t => {
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const env={MIDTRANS_SANDBOX_SERVER_KEY:'sandbox-key',QRIS_SANDBOX_MERCHANT_EMAIL:email}
  const check=(ok,status,message)=>{if(!ok)throw Object.assign(Error(message),{status})}
  let status='pending',charges=0
  const service=qrisSandbox(db,env,check,x=>x,()=>{},()=>({
    async charge(){charges++;return {providerId,status}},
    async status(){return {providerId,status}},
  }))
  const {PublicKey}=await import('kaspa-wasm')
  const address=new PublicKey('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798').toAddress(0).toString()
  const quote={id:requestId,action:'quote',amount:27500,units:'125000000',address}
  const call=data=>service.purchases(email,data)
  await assert.rejects(call({...quote,address:'kaspa:invalid'}),{status:400})
  const {id}=await call(quote)
  assert.equal((await call(quote)).id,id)
  assert.equal(charges,1)
  await assert.rejects(call({...quote,units:'1'}),{status:409})
  const act=action=>call({action,id})
  await assert.rejects(act('review'),{status:409})
  status='paid'
  await assert.rejects(act('simulate'),{status:409})
  assert.equal((await act('review')).purchase.step,'reviewed')
  status='pending'
  await assert.rejects(act('simulate'),{status:503})
  status='paid'
  const second=await call({...quote,id:crypto.randomUUID()})
  await call({action:'review',id:second.id})
  status='refunded'
  const retryRefunded=()=>call({action:'simulate',id:second.id})
  await assert.rejects(retryRefunded(),{status:409})
  status='paid'
  await assert.rejects(retryRefunded(),{status:409})
  assert.equal((await act('simulate')).purchase.step,'simulated')
  await assert.rejects(act('simulate'),{status:409})
  const result=await service.checkout(('/api/qris/'+id).match(qrisRoute),'peer',req)
  assert.deepEqual(result.purchase,{address,units:quote.units,step:'simulated'})
  assert.equal(result.sandbox,true)
  assert.equal(result.reviewer,undefined)
})

test('Wallet QRIS uses the owner rate, requires a current pilot code, and reuses the order', async t => {
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const env={MIDTRANS_SANDBOX_SERVER_KEY:'sandbox-key',QRIS_SANDBOX_MERCHANT_EMAIL:email}
  const check=(ok,status,message)=>{if(!ok)throw Object.assign(Error(message),{status})}
  let charges=0
  const service=qrisSandbox(db,env,check,x=>x,()=>{},()=>({
    async charge(){charges++;return {providerId,status:'pending'}},
  }))
  const url='https://pay.drackpay.online/api/qris/kas'
  const read=()=>service.walletPurchase(new Request(url),null,'peer')
  const post=(code,data)=>service.walletPurchase(new Request(url,{method:'POST',headers:{Authorization:'Bearer '+code}}),data,'peer')
  assert.deepEqual(await read(),{sandbox:true,enabled:false})
  await assert.rejects(()=>service.purchases(email,{action:'set-rate',rate:0}),{status:400})
  await service.purchases(email,{action:'set-rate',rate:2000})
  const {code}=await service.purchases(email,{action:'issue-code'})
  assert.deepEqual(await read(),{sandbox:true,enabled:true,rate:2000})
  const address='kaspa:qpumuen7l8wthtz45p3ftn58pvrs9xlumvkuu2xet8egzkcklqtes4ypce9sf'
  const data={id:requestId,amount:25000,rate:2000,address,units:'1'}
  await assert.rejects(post('0'.repeat(64),data),{status:401})
  await assert.rejects(post(code,{...data,rate:1000}),{status:409})
  const order=await post(code,data)
  assert.equal(order.purchase.units,'1250000000')
  assert.equal((await post(code,data)).id,order.id)
  assert.equal(charges,1)
  const replacement=await service.purchases(email,{action:'issue-code'})
  await assert.rejects(post(code,data),{status:401})
  assert.equal((await post(replacement.code,data)).id,order.id)
})

test('automatic Wallet simulation requires matching settlement, survives retries, and stays out of merchant invoices', async t => {
  const {world,body}=await import('./world.js')
  const w=await world(t,{MIDTRANS_SANDBOX_SERVER_KEY:'sandbox-key',QRIS_SANDBOX_MERCHANT_EMAIL:'pilot@example.com'})
  const shop=w.shop('pilot','Pilot','0x'+'1'.repeat(40))
  const other=w.shop('other','Other','0x'+'2'.repeat(40))
  const owner=data=>w.gateway.qris.purchases('owner@example.com',data)
  assert.equal((await body(await owner())).walletReady,false)
  await owner({action:'set-rate',rate:2000})
  const {code}=await body(await owner({action:'issue-code'}))
  assert.equal((await body(await owner())).walletReady,true)
  let mismatch=true, status='settlement', checks=0
  const originalFetch=globalThis.fetch
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(!url.startsWith('https://api.sandbox.midtrans.com/'))return originalFetch(url,options)
    if(url.endsWith('/charge')){
      const id=JSON.parse(options.body).transaction_details.order_id.slice('drack-qris-'.length)
      return Response.json(providerResult(id,'pending'))
    }
    const [,id]=url.match(/drack-qris-([0-9a-f-]+)\/status$/)
    checks++
    return Response.json(providerResult(id,status,mismatch?{gross_amount:'1.00'}:{}))
  })
  const address='kaspa:qpumuen7l8wthtz45p3ftn58pvrs9xlumvkuu2xet8egzkcklqtes4ypce9sf'
  const order={id:requestId,amount:27500,rate:2000,address}
  const buy=()=>w.call('pay',{Authorization:'Bearer '+code},'/api/qris/kas',order)
  const {id}=await body(await buy())
  assert.equal(w.alarm(),Date.now()+30000)
  await w.until(Date.now()+30000)
  assert.equal(checks,1)
  assert.equal((await body(await owner())).orders[0].completed,null)
  mismatch=false
  await w.until(Date.now()+30000)
  assert.equal(checks,2)
  assert.equal(w.alarm(),null)
  const receipt=await body(await buy())
  assert.equal(receipt.id,id)
  assert.deepEqual(receipt.purchase,{units:'1375000000',step:'simulated',address})
  const [record]=(await body(await owner())).orders
  assert.equal(record.source,'wallet')
  assert.equal(record.rate,2000)
  assert.equal(record.completed,Date.now())
  await w.until(Date.now()+15000)
  await owner({action:'refresh',id})
  assert.equal((await body(await owner())).orders[0].completed,record.completed)
  await assert.rejects(owner({action:'simulate',id}),{status:409})
  status='refund'
  assert.equal((await body(await owner({action:'refresh',id}))).purchase.step,'unsettled')
  assert.deepEqual(await body(await shop('/api/qris')),{sandbox:true,orders:[]})
  assert.equal((await other('/api/qris')).status,404)
  assert.equal((await w.call('merchant',{},'/api/qris')).status,401)
  assert.equal((await w.call('pay',{},'/api/qris')).status,404)
  const invoice=await shop('/api/qris',{amount:27500},{'Idempotency-Key':requestId})
  assert.equal(invoice.status,201)
  const merchantOrder=await invoice.json()
  assert.notEqual(merchantOrder.id,id)
  const simulator = '/api/qris/'+merchantOrder.id+'/simulator'
  assert.deepEqual(await body(await shop(simulator)),{
    sandbox:true,imageUrl:'https://api.sandbox.midtrans.com/v2/qris/'+providerId+'/qr-code'
  })
  assert.equal((await other(simulator)).status,404)
  assert.equal((await shop('/api/qris/'+id+'/simulator')).status,404)
  assert.equal((await w.call('pay',{},simulator)).status,404)
  assert.equal((await w.call('merchant',{},simulator)).status,401)
  status='settlement'
  await w.until(Date.now()+30000)
  const history=await body(await shop('/api/qris'))
  assert.equal(history.orders.length,1)
  assert.equal(history.orders[0].id,merchantOrder.id)
  assert.equal(history.orders[0].status,'paid')
  assert.equal((await shop(simulator)).status,409)
  assert.equal(history.orders[0].providerId,undefined)
  assert.equal(w.alarm(),null)
})

test('missing sandbox configuration is visible only to the owner and never reveals a secret',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const service=qrisSandbox(db,{MIDTRANS_SANDBOX_SERVER_KEY:'secret',QRIS_SANDBOX_MERCHANT_EMAIL:'  '},assert.ok,x=>x,()=>{})
  const detail=await service.purchases(email)
  assert.deepEqual(detail.configured,{midtrans:true,merchant:false})
  assert.equal(detail.enabled,false)
  assert.equal(JSON.stringify(detail).includes('secret'),false)
  assert.deepEqual(await service.walletPurchase(new Request('https://pay.drackpay.online/api/qris/kas')), {sandbox:true,enabled:false})
})

const notifyPath='/api/qris/midtrans/notify'
test('notification endpoint is sandbox-only and requires a dedicated signature key',async t=>{
  const {world,body}=await import('./world.js')
  const w=await world(t,{MIDTRANS_SANDBOX_SERVER_KEY:'server',QRIS_SANDBOX_MERCHANT_EMAIL:email})
  const detail=await body(await w.gateway.qris.purchases(email))
  assert.equal(detail.enabled,true)
  assert.deepEqual(detail.notifications,{configured:false,lastVerified:null})
  assert.equal((await w.call('pay',{},notifyPath)).status,405)
  assert.equal((await w.call('merchant',{},notifyPath,{})).status,404)
  assert.equal((await w.call('pay',{},notifyPath,{})).status,503)
  assert.equal((await w.call('pay',{},notifyPath,{padding:'a'.repeat(16384)})).status,413)
})

test('signed QRIS callbacks use a fresh provider status and protect order and refund state',async t=>{
  const {world,body}=await import('./world.js')
  const {createHash}=await import('node:crypto')
  const secret='sandbox-notification-secret'
  const w=await world(t,{MIDTRANS_SANDBOX_SERVER_KEY:'server',QRIS_SANDBOX_MERCHANT_EMAIL:'pilot@example.com',
    MIDTRANS_SANDBOX_SIGNATURE_KEY:secret})
  const shop=w.shop('pilot','Pilot','0x'+'1'.repeat(40))
  const owner=async()=>body(await w.gateway.qris.purchases(email))
  const details=await owner()
  assert.deepEqual(details.notifications,{configured:true,lastVerified:null})
  assert.ok(!JSON.stringify(details).includes(secret))
  let checks=0,status='pending',changes={}
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(new URL(url).origin,'https://api.sandbox.midtrans.com')
    if (url.endsWith('/charge')) {
      const ref=JSON.parse(options.body).transaction_details.order_id
      return Response.json(providerResult(ref.slice('drack-qris-'.length),'pending'))
    }
    assert.equal(url,'https://api.sandbox.midtrans.com/v2/drack-qris-'+id+'/status')
    assert.equal(options.method,'GET')
    checks++
    return Response.json(providerResult(id,status,changes))
  })
  const {id}=await (await shop('/api/qris',{amount:27500},{'Idempotency-Key':requestId})).json()
  const current=()=>w.sql.prepare('SELECT status FROM qris_sandbox WHERE id=?').get(id).status
  const send=payload=>w.call('pay',{},notifyPath,payload)
  function signed(overrides={},key=secret){
    const data=providerResult(id,'settlement',overrides)
    const source=data.order_id+data.status_code+data.gross_amount+key
    return {...data,signature_key:createHash('sha512').update(source).digest('hex')}
  }
  assert.equal((await send(signed({},'server'))).status,403)
  assert.equal((await send({...signed(),signature_key:'a'})).status,403)
  assert.equal((await send({...signed(),gross_amount:'27500'})).status,403)
  assert.equal((await send(signed({gross_amount:'27501.00'}))).status,404)
  assert.equal((await send(signed({transaction_id:crypto.randomUUID()}))).status,409)
  assert.equal((await send(signed({order_id:'qt_'+'0'.repeat(32)}))).status,400)
  assert.equal((await send(signed({currency:'USD'}))).status,400)
  assert.equal(checks,0)
  changes={gross_amount:'1.00'}
  assert.equal((await send(signed())).status,503)
  assert.equal((await owner()).notifications.lastVerified,null)
  changes={}
  assert.deepEqual(await body(await send(signed({extra:'x'.repeat(3000)}))),{sandbox:true,received:true})
  assert.equal(current(),'pending')
  status='settlement'
  await w.until(Date.now()+1000)
  // A provider callback need not have an Origin header.
  const callback=new Request('https://pay.drackpay.online'+notifyPath,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(signed())})
  assert.equal((await w.gateway.fetch(callback)).status,200)
  assert.equal(current(),'paid')
  assert.equal(w.gateway.qris.next(),null)
  const stamp=Date.now()
  await w.until(stamp+1000)
  await body(await send(signed()))
  assert.equal((await owner()).notifications.lastVerified,stamp)
  assert.equal(checks,4)
  status='pending'
  assert.equal((await send(signed())).status,503)
  assert.equal(current(),'paid')
  status='partial_refund'
  await body(await send(signed()))
  assert.equal(current(),'partially_refunded')
  status='refund'
  await body(await send(signed()))
  assert.equal(current(),'refunded')
  status='settlement'
  assert.equal((await send(signed())).status,409)
  assert.equal(current(),'refunded')
  assert.equal(w.sql.prepare('SELECT COUNT(*) n FROM qris_notifications').get().n,1)
  for (const table of ['kas_purchase_tests','deliveries','kas_orders','bsc_invoices'])
    assert.equal(w.sql.prepare('SELECT count(*) n FROM '+table).get().n,0,table)
})

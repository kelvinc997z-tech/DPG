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
  status='refunded'
  await assert.rejects(act('simulate'),{status:409})
  status='paid'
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

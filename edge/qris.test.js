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

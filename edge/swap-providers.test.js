import test from 'node:test'
import assert from 'node:assert/strict'
import { stealthEx } from './swap-providers.js'

const input = { route: { stealthex: 'bsc' }, amount: '100' }

test('StealthEX uses a fixed USDT BEP-20 to KAS estimate on Workers', async () => {
  const expiresAt = Date.now() + 60000
  const provider = stealthEx('test', async (url, options) => {
    assert.equal(url, 'https://api.stealthex.io/v4/rates/estimated-amount')
    assert.equal(options.headers.Authorization, 'Bearer test')
    assert.equal(options.redirect, 'manual')
    assert.equal(options.method, 'POST')
    assert.deepEqual(JSON.parse(options.body), {
      route: { from: {symbol:'usdt',network:'bsc'}, to: {symbol:'kas',network:'mainnet'} },
      amount: 100, estimation: 'direct', rate: 'fixed',
    })
    return Response.json({estimated_amount:4304.28972412,rate:{id:'sample',valid_until:new Date(expiresAt).toISOString()}})
  })
  assert.deepEqual(await provider.quote(input), {receive:'4304.28972412',rateId:'sample',expiresAt})
})

test('provider redirects are rejected without forwarding authorization', async () => {
  const provider = stealthEx('test', async (_, options) => {
    assert.equal(options.redirect, 'manual')
    return Response.redirect('https://example.org/', 307)
  })
  await assert.rejects(provider.quote(input), /provider unavailable/)
})

import { swapPilot, swapRoute } from './swap.js'
test('public estimates cannot grant order access or persist wallet data', async t => {
  const check = (ok,status) => { if(!ok) throw Error(String(status)) }
  let calls = 0
  t.mock.method(globalThis,'fetch',async (url,init) => {
    calls++
    assert.equal(url,'https://api.stealthex.io/v4/rates/estimated-amount')
    assert.equal(JSON.parse(init.body).route.from.network,'bsc')
    return Response.json({estimated_amount:123,rate:{id:'internal',valid_until:new Date(Date.now()+60000).toISOString()}})
  })
  const handle = swapPilot({exec(){}},{STEALTHEX_API_KEY:'test'},check,body=>body,()=>{})
  const submit = (path,data) => handle(new Request('https://pay.drackpay.online'+path,{method:'POST'}),path,path.match(swapRoute),data,'127.0.0.1')
  const path = '/api/swap/estimate'
  const result = await submit(path,{amount:'100.00'})
  assert.equal(result.receive,'123')
  assert.equal(result.amount,'100')
  assert.equal(result.rateId,undefined)
  for (const data of [{amount:'0'},{amount:'1e4'},{amount:'10',recipient:'x'},{amount:'100',network:'eth'}]) {
    await assert.rejects(submit(path,data),/400/)
  }
  await assert.rejects(submit('/api/swap/orders',{}),/503/)
  assert.equal(calls,1)
})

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

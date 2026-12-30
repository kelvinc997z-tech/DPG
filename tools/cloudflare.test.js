import test from 'node:test'
import assert from 'node:assert/strict'
import {audit, publicCheck} from './cloudflare.js'

test('Public checks omit credentials and flag challenges even with HTTP 200', async () => {
  const rows = await publicCheck(async (url, opts) => {
    assert.equal(opts.headers, undefined)
    assert.equal(opts.redirect, 'error')
    const headers = {'cf-ray':'example','content-type':url.includes('/api/')?'application/json':'text/html'}
    if (url.endsWith('/swap')) headers['cf-mitigated']='challenge'
    return new Response('', {status:url.endsWith('/me')?401:200, headers})
  })
  assert.deepEqual(rows.filter(r=>!r.ok).map(r=>r.path), ['pay.drackpay.online/swap'])
})

test('Missing access is distinct from empty rules or a missing entry point', async () => {
  await assert.rejects(audit(''), /TOKEN/)
  const report = await audit('demo', async (url, opts) => {
    assert.equal(new URL(url).origin,'https://api.cloudflare.com')
    assert.equal(opts.redirect,'error')
    assert.equal(opts.headers.Authorization,'Bearer demo')
    if (url.endsWith('?name=drackpay.online')) return Response.json({success:true,result:[{name:'drackpay.online',id:'a'.repeat(32)}]})
    const phase=url.split('/').at(-2)
    if (phase==='ddos_l7') return Response.json({}, {status:404})
    if (phase==='http_request_firewall_custom') return Response.json({}, {status:403})
    return Response.json({success:true,result:{phase,rules:[{action:'execute',expression:'true',enabled:false,action_parameters:{id:'a'.repeat(32)}}]}})
  })
  assert.equal(report.ddos_l7,'HTTP 404')
  assert.equal(report.http_request_firewall_custom,null)
  assert.equal(report.http_request_firewall_managed[0].enabled,false)
  assert.equal(report.http_request_firewall_managed[0].ruleset,'aaaaaaaa')
})

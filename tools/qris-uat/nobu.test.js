import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHmac} from 'node:crypto'
import {runNobu} from './nobu.js'

// No bank connection. The data below is deliberately synthetic, including a non-payable QR.
async function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'drack-nq-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const env={DUITKU_UAT_PARTNER_ID:'DTEST',DUITKU_UAT_ACCESS_TOKEN:'sample-access',
    DUITKU_UAT_CLIENT_SECRET:'sample-secret',DUITKU_UAT_QR_NAME:'UAT LAB',
    DUITKU_UAT_RETURN_URL:'https://checkout.example.invalid/uat'}
  const calls=[]
  const run=(action,respond,config=env)=>runNobu(action,config,dir,(url,opts)=>{
    calls.push({url,opts})
    return respond(JSON.parse(opts.body))
  })
  await run('prepare')
  const order=()=>JSON.parse(readFileSync(join(dir,'order.json'),'utf8'))
  return {calls,run,order,env}
}
const create=({partnerReferenceNo})=>Response.json({partnerReferenceNo,referenceNo:'TEST-NQ-1',
  qrContent:'00020101021253033605405275005802ID5907UAT LAB6304A2DD',responseCode:'2004700'})
const reply=(code,overrides={})=>refs=>Response.json({...refs,responseCode:'2005100',
  amount:{value:'27500.00',currency:'IDR'},latestTransactionStatus:code,...overrides})

test('NQ dry checks cannot contact a bank or create an order', async t=>{
  const {calls,run,env}=await setup(t)
  await run('check')
  await assert.rejects(run('create',create,{}),/DUITKU_UAT_PARTNER_ID/)
  await assert.rejects(run('create',create,{...env,DUITKU_UAT_RETURN_URL:'http://example.invalid/'}))
  await assert.rejects(run('query',reply('00')))
  await assert.rejects(run('live',create))
  assert.equal(calls.length,0)
})
test('NQ generates and checks one sandbox order with signed JSON and distinct request IDs',async t=>{
  const {calls,run,order}=await setup(t)
  await run('create',create)
  assert.equal(order().state,'created')
  let release
  const waiting=run('query',body=>new Promise(resolve=>{release=()=>resolve(reply('03')(body))}))
  await assert.rejects(run('query',reply('00')),{code:'EEXIST'})
  release()
  await waiting
  assert.equal(order().state,'pending')
  await run('query',reply('00'))
  await run('query',reply('00'))
  assert.equal(order().state,'paid')
  const ids=new Set()
  for (const [i,{url,opts}] of calls.entries()) {
    const endpoint='/merchant/qris/v1.0/qr/qr-mpm-'+(i?'query':'generate')
    assert.equal(url,'https://snapdev.duitku.com'+endpoint)
    assert.equal(opts.redirect,'error')
    assert.equal(opts.method,'POST')
    const h=opts.headers
    assert.equal(h['CHANNEL-ID'],'NQ')
    assert.equal(h['X-PARTNER-ID'],'DTEST')
    assert.equal(h.Authorization,'Bearer sample-access')
    ids.add(h['X-EXTERNAL-ID'])
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(opts.body))
    const input=['POST',endpoint,'sample-access',Buffer.from(bytes).toString('hex'),h['X-TIMESTAMP']].join(':')
    assert.equal(h['X-SIGNATURE'],createHmac('sha512','sample-secret').update(input).digest('base64'))
    const body=JSON.parse(opts.body)
    if (i) assert.deepEqual(body,{originalReferenceNo:'TEST-NQ-1',originalPartnerReferenceNo:order().orderRef,serviceCode:'47'})
    else assert.deepEqual(body.amount,{value:'27500.00',currency:'IDR'})
  }
  assert.equal(ids.size,4)
  assert.doesNotMatch(JSON.stringify(order()),/sample-access|sample-secret/)
  await assert.rejects(run('query',reply('03')))
  await run('query',reply('04'))
  assert.equal(order().state,'refunded')
  await assert.rejects(run('query',reply('00')))
})
test('NQ rejects incorrect references, channel, service, currency, status and amount',async t=>{
  const {run,order,env}=await setup(t)
  await run('create',create)
  for (const fields of [{originalReferenceNo:'other'},{originalPartnerReferenceNo:'other'},
    {serviceCode:'01'},{additionalInfo:{paymentMethod:'SP'}},{amount:{currency:'IDR',value:'27501.00'}},
    {amount:{currency:'USD',value:'27500.00'}},{latestTransactionStatus:'07'},{responseCode:'2005101'}])
    await assert.rejects(run('query',reply('00',fields)))
  await assert.rejects(run('query',reply('00'),{...env,DUITKU_UAT_PARTNER_ID:'OTHER'}))
  assert.equal(order().state,'created')
  await run('query',reply('06'))
  await assert.rejects(run('query',reply('00')))
  assert.equal(order().state,'failed')
})
test('NQ never automatically reissues an ambiguous or rejected charge',async t=>{
  for (const failure of [()=>{throw Error('sample-secret')},()=>new Response('sample-access',{status:503}),
    ()=>new Response('sample-secret'),()=>Response.json({responseCode:'2004700',partnerReferenceNo:'other'}),
    ({partnerReferenceNo})=>Response.json({responseCode:'2004700',partnerReferenceNo,referenceNo:'test',qrContent:'bad'})]) {
    const {calls,run,order}=await setup(t)
    await assert.rejects(run('create',failure),err=>!err.message.includes('sample-'))
    await assert.rejects(run('create',create),{code:'EEXIST'})
    assert.throws(order)
    assert.equal(calls.length,1)
  }
})

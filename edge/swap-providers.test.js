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
  await assert.rejects(submit('/api/swap/orders',{}),/401/)
  assert.equal(calls,1)
})

import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { PublicKey } from 'kaspa-wasm'
import { administration } from './admin.js'

test('pilot codes isolate quotes and orders, enforce country, expiry and revocation',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const check=(ok,status)=>{if(!ok)throw Error(String(status))}
  const env={STEALTHEX_API_KEY:'test',DRACKPAY_SWAP_COUNTRIES:'ID'}
  administration(db,env,{},check,body=>body)
  const codes=['1'.repeat(64),'2'.repeat(64)]
  codes.forEach((code,i)=>db.prepare('INSERT INTO swap_invites VALUES(?,?,?,?)')
    .run('user'+i,createHash('sha256').update(code).digest('hex'),'ID',Date.now()+60000))
  const call=(name,data,index=0,country='ID',merchant=null)=>{
    const path='/api/swap/'+name
    const req=new Request('https://pay.drackpay.online'+path,{method:data?'POST':'GET',
      headers:{...(!merchant&&{authorization:'Bearer '+codes[index]}),'CF-IPCountry':country}})
    return handle(req,path,path.match(swapRoute),data,'127.0.0.1',merchant)
  }
  const recipient=new PublicKey('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798').toAddress(0).toString()
  const refund='0x'+'a'.repeat(40),deposit='0x'+'b'.repeat(40)
  const request={amount:'100',network:'bsc',recipient,refund}
  let created=0
  const end=new Date(Date.now()+600000).toISOString()
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url.endsWith('/estimated-amount'))return Response.json({estimated_amount:4200,rate:{id:'rate',valid_until:end}})
    assert.equal(url,'https://api.stealthex.io/v4/exchanges')
    assert.equal(JSON.parse(options.body).rate_id,'rate')
    created++
    return Response.json({id:'provider-id',status:'waiting',rate:'fixed',expires_at:end,refund_address:refund,
      deposit:{symbol:'usdt',network:'bsc',expected_amount:100,address:deposit},
      withdrawal:{symbol:'kas',network:'mainnet',expected_amount:4200,address:recipient}})
  })
  const handle=swapPilot(db,env,check,body=>body,()=>{})
  await assert.rejects(call('quotes',request,0,'XX'),/403/)
  const [offer]=(await call('quotes',request)).offers
  const confirm={quoteId:offer.id,accepted:true,timezoneOffset:0,timezone:'UTC'}
  await assert.rejects(call('orders',confirm,1),/404/)
  await assert.rejects(call('orders',confirm,0,'AU'),/403/)
  await assert.rejects(call('orders',{...confirm,accepted:false}),/400/)
  const [order]=await Promise.all([call('orders',confirm),call('orders',confirm)])
  assert.equal(order.deposit,deposit)
  assert.equal(order.refund,refund)
  assert.equal(created,1)
  await assert.rejects(call('orders/'+offer.id,null,1),/404/)
  assert.equal((await call('orders/'+offer.id,null,0,'AU')).deposit,null)
  const shop=(m,name,d)=>call(name,d,0,'ID',m)
  await assert.rejects(call('quotes',request,0,'XX','alpha'),/403/)
  assert.equal((await shop('alpha','config')).eligible,true)
  const [merchantOffer]=(await shop('alpha','quotes',request)).offers
  const accept={...confirm,quoteId:merchantOffer.id}
  await assert.rejects(shop('bravo','orders',accept),/404/)
  await assert.rejects(call('orders',accept),/404/)
  await assert.rejects(shop('alpha','orders',confirm),/404/)
  const ownOrder=await shop('alpha','orders',accept)
  assert.equal(ownOrder.deposit,deposit)
  assert.equal((await shop('alpha','config')).recent[0].id,merchantOffer.id)
  assert.deepEqual((await shop('bravo','config')).recent,[])
  await assert.rejects(shop('bravo','orders/'+ownOrder.id),/404/)
  db.exec("DELETE FROM swap_invites WHERE id='user0'; UPDATE swap_invites SET expires=1")
  await assert.rejects(call('config'),/401/)
  await assert.rejects(call('config',null,1),/401/)
})

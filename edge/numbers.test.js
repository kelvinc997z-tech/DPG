// Invoice numbers a shop does not have to type, through the real Worker.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {world,body} from './world.js'

const kaspa='kaspa:qpumuen7l8wthtz45p3ftn58pvrs9xlumvkuu2xet8egzkcklqtes4ypce9sf',bsc='0x'+'a'.repeat(40)

async function setup(t){
  const w=await world(t),api=w.shop('m','Kopi Senja',kaspa)
  w.sql.prepare('INSERT INTO wallets VALUES(?,?)').run(bsc,'m')
  const indexer=globalThis.fetch
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(!options?.body||!JSON.parse(options.body).jsonrpc)return indexer(url,options)
    return Response.json({jsonrpc:'2.0',id:1,result:JSON.parse(options.body).method==='eth_chainId'?'0x38':'0x99'})
  })
  let n=0
  return {...w,api,
    next:async()=>(await body(await api('/api/methods'))).nextNumber,
    make:(orderRef,token='KAS',units='2500000000')=>api('/api/invoices',{token,units,orderRef},
      {'Idempotency-Key':'request-'+n++,'X-Expected-Recipient':token==='KAS'?kaspa:bsc})}
}

test('links can be made one after another, each with its own number',async t=>{
  const w=await setup(t),made=[]
  assert.equal(await w.next(),'INV-000001')
  // The same amount every other time: that is a different order, not a repeat.
  for(let i=0;i<12;i++)made.push(await body(await w.make(await w.next(),i%3?'KAS':'USDT',i%2?'500':'700')))
  assert.deepEqual(made.map(r=>r.orderRef),Array.from({length:12},(_,i)=>'INV-'+String(i+1).padStart(6,'0')))
  assert.equal(new Set(made.map(r=>r.id)).size,12)
  const list=(await body(await w.api('/api/report/invoices'))).items
  assert.equal(list.length,12)
  assert.ok(list.every(r=>r.status==='pending'&&(r.chain==='0x38'||r.shared)),'the list can offer to revoke each of them')
})

test('numbering carries on from the number the shop typed itself, per shop',async t=>{
  const w=await setup(t)
  w.sql.prepare('INSERT INTO kas_invoices(id,requestId,recipient,units,created,startScore,orderRef,paidAt) VALUES(?,?,?,?,?,1,?,1)')
    .run('old','old',kaspa,'1260000000',Date.now(),'INV-018282')
  assert.equal(await w.next(),'INV-018283')
  for(const own of ['ORD-990000','INV-20261230','INV-020000-B','inv-030000','INV-'])await body(await w.make(own))
  assert.equal(await w.next(),'INV-018283','other schemes do not move it')
  const other=w.shop('x','Lain','kaspa:other')
  assert.equal((await body(await other('/api/methods'))).nextNumber,'INV-000001')
})

test('a revoked number is not handed out again, and a taken one is refused',async t=>{
  const w=await setup(t),first=await body(await w.make(await w.next()))
  await body(await w.api('/api/invoices/'+first.id+'/revoke',{}))
  assert.equal(await w.next(),'INV-000002')
  // Two tabs hold the same suggestion. The page asks for a new number on this answer.
  await body(await w.make('INV-000002'))
  const late=await w.make('INV-000002')
  assert.equal(late.status,409)
  assert.equal((await late.json()).error,'Order reference already used')
  assert.equal((await body(await w.make(await w.next()))).orderRef,'INV-000003')
})

test('numbering rolls over seven digits without repeating or jumping to a date',async t=>{
  const w=await setup(t)
  for(const ref of ['INV-9999999','INV-20261230','INV-10000001'])await body(await w.make(ref))
  assert.equal(await w.next(),'INV-10000000')
  await body(await w.make(await w.next()))
  assert.equal(await w.next(),'INV-10000002')
})

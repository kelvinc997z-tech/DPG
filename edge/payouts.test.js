import {PublicKey} from 'kaspa-wasm'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {atomic} from '../atomic.js'
import {payouts} from './payouts.js'
import {BSC_USDT} from '../bsc.js'

test('Payout plans isolate stores, validate batches atomically and never mark a manual TX as paid',t=>{
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  const db={prepare:s=>sql.prepare(s),exec:s=>sql.exec(s),transactionSync:f=>atomic(sql,f)}
  const check=(ok,status,message)=>{if(!ok)throw Error(message)}
  const now=Date.now(),run=(data,shop='a',time=now)=>payouts(db,check,shop,data,time)
  const kas={ref:'k1',token:'KAS',units:'12345678',recipient:new PublicKey('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798').toAddress(0).toString()}
  const usdt={ref:'b1',token:'USDT',units:'1234567890123456789',recipient:'0x'+'d'.repeat(40)}
  const plan={action:'plan',interval:7,due:now,items:[kas,usdt]}
  for(const bad of [{...usdt,recipient:BSC_USDT},{...kas,recipient:'kaspa:q'},{...usdt,units:'0'},kas]){
    assert.throws(()=>run({...plan,items:[kas,bad]}))
    assert.deepEqual(run(),[])
  }
  assert.equal(run(plan).planned,2)
  assert.throws(()=>run(plan),/Duplicate/)
  assert.deepEqual(run(null,'b'),[])
  const [b,k]=run()
  assert.equal(b.contract,BSC_USDT)
  const record={id:b.id,action:'record',tx:'0x'+'e'.repeat(64)}
  assert.throws(()=>run(record,'b'),/Schedule/)
  assert.throws(()=>run(record,'a',now-1),/TX ID/)
  assert.throws(()=>run({...record,id:k.id}),/TX ID/)
  run(record)
  assert.throws(()=>run(record),/Schedule/)
  const next=run().find(r=>r.due>now)
  assert.equal(next.due,now+7*86400000)
  assert.throws(()=>run({...record,id:next.id},'a',next.due),/Duplicate/)
  run({action:'cancel',id:next.id})
  assert.equal(run().find(r=>r.id===b.id).state,'recorded')
  assert.equal(run().find(r=>r.id===next.id).state,'cancelled')
})

test('Merchant gateway exposes only its own plans and partner applications',async t=>{
  const {world,body}=await import('./world.js')
  const {shop,call}=await world(t)
  const first=shop('alpha','Alpha','kaspa:alpha'),other=shop('beta','Beta','kaspa:beta')
  const url='/api/business/payouts'
  const plan={action:'plan',due:Date.now(),interval:0,items:[{token:'USDT',units:'1',ref:'to-1',recipient:'0x'+'b'.repeat(40)}]}
  assert.equal((await call('merchant',{},url,plan)).status,401)
  assert.equal((await call('pay',{},url,plan)).status,404)
  assert.equal((await body(await first(url,plan))).planned,1)
  assert.equal((await body(await first(url)))[0].state,'planned')
  assert.deepEqual(await body(await other(url)),[])
  const services='/api/business/services'
  for(const service of ['Advance','Automatic','Batch','CrossBorder','FiatSell']){
    await body(await first(services,{service,country:'ID',name:'Alpha'}))
  }
  const list=await body(await first(services))
  assert.equal(list.length,5)
  assert.ok(list.every(item=>item.status==='pending'))
  assert.deepEqual(await body(await other(services)),[])
})

test('Outgoing confirmation is shop scoped, replay safe, and rechecks a freeze after network I/O',async t=>{
  const {world,body}=await import('./world.js')
  const {shop,sql,gateway}=await world(t)
  const address=new PublicKey('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798').toAddress(0).toString()
  const other=new PublicKey('02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5').toAddress(0).toString()
  const first=shop('alpha','Shop A',address),second=shop('beta','Shop B',other)
  const url='/api/business/payouts'
  const plan={action:'plan',due:Date.now(),interval:0,items:['ref1','ref2'].map(ref=>({ref,recipient:other,units:'100',token:'KAS'}))}
  await body(await first(url,plan))
  const [a,b]=await body(await first(url))
  const original='a'.repeat(64),tx='b'.repeat(64)
  await body(await first(url,{action:'record',id:a.id,tx:original}))
  await body(await first(url,{action:'record',id:b.id,tx:'c'.repeat(64)}))
  const verify={action:'verify',id:a.id,original,tx}
  let from=other,freeze=false
  const proof=t.mock.method(gateway.kas,'payoutProof',async data=>{
    assert.equal(data.recipient,other)
    assert.equal(data.units,'100')
    if(freeze)sql.exec("INSERT INTO merchant_freezes VALUES('alpha',1,'review')")
    return {from,blockHash:'e'.repeat(64)}
  })
  assert.equal((await second(url,verify)).status,409)
  assert.equal(proof.mock.callCount(),0)
  assert.equal((await first(url,verify)).status,409)
  assert.equal((await body(await first(url))).find(r=>r.id===a.id).tx,original)
  from=address
  await body(await first(url,verify))
  const done=(await body(await first(url))).find(r=>r.id===a.id)
  assert.equal(done.state,'verified')
  assert.equal(done.proof.previous,original)
  assert.equal(done.proof.from,from)
  assert.equal((await first(url,verify)).status,409)
  const otherRow={...verify,id:b.id,original:'c'.repeat(64)}
  assert.equal((await first(url,otherRow)).status,409)
  freeze=true
  assert.equal((await first(url,{...otherRow,tx:'d'.repeat(64)})).status,423)
  assert.equal(sql.prepare('SELECT state FROM payout_plans WHERE id=?').get(b.id).state,'recorded')
})

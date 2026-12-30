import {test} from 'node:test'
import assert from 'node:assert/strict'
import {WATCH} from './monitor.js'
import {world,body,start} from './world.js'

const kaspa='kaspa:qpumuen7l8wthtz45p3ftn58pvrs9xlumvkuu2xet8egzkcklqtes4ypce9sf',minute=60000
async function setup(t){
  const w=await world(t),api=w.shop('m','Kopi Senja',kaspa)
  const link=async(ref,units='500')=>body(await api('/api/invoices',{token:'KAS',units,orderRef:ref},{'Idempotency-Key':'rid-'+ref+'-000','X-Expected-Recipient':kaspa}))
  const open=async id=>body(await w.call('pay',{},'/api/invoices/'+id))
  const watched=id=>w.sql.prepare('SELECT * FROM product_watch WHERE id=?').get(id)
  let n=0
  const transfer=(amount,extra={})=>{
    const transaction_id=(++n).toString(16).padStart(64,'0')
    w.net.tip+=10
    w.net.txs.unshift({transaction_id,block_time:Date.now(),is_accepted:true,subnetwork_id:'0'.repeat(40),payload:'',
      inputs:[{previous_outpoint_hash:'a'.repeat(64),previous_outpoint_index:'0',previous_outpoint_address:'kaspa:buyer'}],
      accepting_block_hash:'e'.repeat(64),accepting_block_blue_score:w.net.tip,
      outputs:[{index:0,script_public_key_address:kaspa,amount:Number(amount)}],...extra})
    return transaction_id
  }
  return {...w,api,link,open,watched,transfer,later:ms=>w.until(Date.now()+ms)}
}

test('An ordinary payment link is paid without a TX ID and with every page closed',async t=>{
  const w=await setup(t),first=await w.link('A'),second=await w.link('B')
  assert.deepEqual([first.price,second.price],['500','500'])
  assert.notEqual(first.units,second.units,'two open links at one price')
  assert.equal(second.paymentTag,undefined)
  assert.equal((await w.open(first.id)).automatic,true)
  await w.later(5*minute)
  const tx=w.transfer(first.units)
  await w.later(minute)
  assert.deepEqual([(await w.open(first.id)).status,(await w.open(first.id)).tx],['confirming',tx])
  w.net.tip+=1300
  await w.later(minute)
  assert.equal((await w.open(first.id)).status,'paid')
  assert.equal((await w.open(second.id)).status,'pending')
  // The customer pays the first link again. That amount belongs to no other order.
  w.transfer(first.units)
  w.net.tip+=1300
  await w.later(10*minute)
  assert.equal((await w.open(second.id)).status,'pending')
})

test('An invoice mailed by a schedule is paid by itself days later',async t=>{
  const w=await setup(t)
  const customer=(await body(await w.api('/api/business/customers',{name:'Rara',email:'buyer@example.com'}))).id
  await body(await w.api('/api/business/subscriptions',{customer,token:'KAS',units:'700',days:30,next:start,auto:true}))
  await w.until(start+2*24*60*minute)
  const [bill]=await body(await w.api('/api/invoices'))
  w.transfer(bill.units)
  w.net.tip+=1300
  await w.later(61*minute)
  assert.equal((await w.open(bill.id)).status,'paid')
})

test('An unpaid order rests after three days, and opening it starts the search again',async t=>{
  const w=await setup(t),order=await w.link('A')
  await w.later(WATCH-minute)
  assert.ok(w.watched(order.id).due)
  await w.later(2*60*minute)
  assert.equal(w.watched(order.id).due,null)
  await w.later(24*60*minute)
  assert.equal(w.alarm(),null,'an idle shop costs nothing')
  w.transfer(order.units) // While nobody looked.
  w.net.tip+=1300
  assert.equal((await w.open(order.id)).status,'pending')
  await w.later(minute)
  assert.equal((await w.open(order.id)).status,'paid')
})

test('A network outage pauses the search, loses nothing and ends with the order',async t=>{
  const w=await setup(t),paid=await w.link('A'),never=await w.link('B','600')
  await w.later(minute)
  w.net.chain=false
  w.transfer(paid.units)
  await w.later(3*60*minute)
  w.net.chain=true
  w.net.tip+=1300
  await w.later(2*minute)
  assert.equal((await w.open(paid.id)).status,'paid')
  w.net.chain=false
  await w.later(WATCH+60*minute)
  assert.equal(w.watched(never.id).due,null)
})

test('A link that replaces a revoked one never takes its late transfer',async t=>{
  const w=await setup(t),old=await w.link('A')
  await body(await w.api('/api/invoices/'+old.id+'/revoke',{}))
  const fresh=await w.link('B')
  assert.equal((await w.open(fresh.id)).automatic,true)
  const tx=w.transfer(old.units)
  w.net.tip+=1300
  await w.later(10*minute)
  assert.equal((await w.open(fresh.id)).status,'pending')
  const late=await w.open(old.id)
  assert.deepEqual([late.status,late.tx],['revoked',tx],'found for the revoked link, where the merchant decides')
})

test('An order from before unique amounts is paid by itself only while no newer order could be rounded to it',async t=>{
  const w=await setup(t),old=await w.link('A')
  w.sql.prepare("UPDATE kas_orders SET price=NULL,units='500'").run()
  assert.deepEqual([(await w.open(old.id)).automatic,(await w.open(old.id)).price],[true,'500'])
  const fresh=await w.link('B')
  const rounded=w.transfer(500)
  w.net.tip+=1300
  await w.later(10*minute)
  for(const id of [old.id,fresh.id])assert.equal((await w.open(id)).status,'pending','a rounded payment is nobody\'s until the shop says so')
  assert.equal((await w.open(old.id)).automatic,false)
  assert.equal((await w.open(fresh.id)).automatic,true)
  assert.deepEqual((await body(await w.api('/api/report'))).near.map(n=>n.orders.map(o=>o.orderRef).sort()),[['A','B']])
  assert.equal((await body(await w.call('pay',{},'/api/invoices/'+old.id+'/verify',{hash:rounded,orderRef:'A'}))).status,'paid','the TX ID still settles the old one')
  const third=await w.link('C'),again=w.transfer(500)
  w.sql.prepare("UPDATE kas_orders SET price=NULL,units='500' WHERE id=?").run(third.id)
  w.net.tip+=1300
  assert.equal((await body(await w.api('/api/invoices/'+fresh.id+'/verify',{hash:again,orderRef:'B'}))).status,'paid','the shop may also name the newer one')
  assert.equal((await w.open(third.id)).status,'pending')
})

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
      outputs:[{index:0,script_public_key_address:kaspa,amount}],...extra})
    return transaction_id
  }
  return {...w,api,link,open,watched,transfer,later:ms=>w.until(Date.now()+ms)}
}

test('An ordinary payment link is paid without a TX ID and with every page closed',async t=>{
  const w=await setup(t),first=await w.link('A'),second=await w.link('B')
  assert.equal(first.paymentTag,undefined)
  assert.ok(second.paymentTag,'a second open link at one price')
  assert.equal((await w.open(first.id)).automatic,true)
  await w.later(5*minute)
  const tx=w.transfer(500)
  await w.later(minute)
  assert.deepEqual([(await w.open(first.id)).status,(await w.open(first.id)).tx],['confirming',tx])
  w.net.tip+=1300
  await w.later(minute)
  assert.equal((await w.open(first.id)).status,'paid')
  assert.equal((await w.open(second.id)).status,'pending')
  // The customer pays the first link again: the open order at that price has a tag, so it is left alone.
  w.transfer(500)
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
  w.transfer(700)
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
  w.transfer(500) // While nobody looked.
  w.net.tip+=1300
  assert.equal((await w.open(order.id)).status,'pending')
  await w.later(minute)
  assert.equal((await w.open(order.id)).status,'paid')
})

test('A network outage pauses the search, loses nothing and ends with the order',async t=>{
  const w=await setup(t),paid=await w.link('A'),never=await w.link('B','600')
  await w.later(minute)
  w.net.chain=false
  w.transfer(500)
  await w.later(3*60*minute)
  w.net.chain=true
  w.net.tip+=1300
  await w.later(2*minute)
  assert.equal((await w.open(paid.id)).status,'paid')
  w.net.chain=false
  await w.later(WATCH+60*minute)
  assert.equal(w.watched(never.id).due,null)
})

test('A link that replaces one revoked for the same amount never takes its late transfer',async t=>{
  const w=await setup(t),old=await w.link('A')
  await body(await w.api('/api/invoices/'+old.id+'/revoke',{}))
  const fresh=await w.link('B'),free=await w.link('C','900')
  assert.equal(fresh.paymentTag,undefined)
  assert.equal((await w.open(fresh.id)).automatic,false)
  assert.equal((await w.open(free.id)).automatic,true,'another amount is not affected')
  const tx=w.transfer(500)
  w.net.tip+=1300
  await w.later(10*minute)
  assert.equal((await w.open(fresh.id)).status,'pending')
  // The TX ID says which link the money was for.
  assert.equal((await body(await w.call('pay',{},'/api/invoices/'+fresh.id+'/verify',{hash:tx,orderRef:'B'}))).status,'paid')
  await w.later(24*60*minute)
  assert.equal((await w.open((await w.link('D')).id)).automatic,true,'a day later the amount is free again')
})

import {test} from 'node:test'
import assert from 'node:assert/strict'
import {letter} from './recurring.js'
import {world,body,start} from './world.js'

const day=86400000
const kaspa='kaspa:qpumuen7l8wthtz45p3ftn58pvrs9xlumvkuu2xet8egzkcklqtes4ypce9sf'

async function subscribe(api,{email='buyer@example.com',units='500000000',next=start,auto=true,days=30}={}){
  const customer=(await body(await api('/api/business/customers',{name:'Rara',email}))).id
  return (await body(await api('/api/business/subscriptions',{customer,token:'KAS',units,days,next,auto}))).id
}
const list=async api=>body(await api('/api/business/subscriptions'))

test('Each period issues one invoice and mails its link, and an unpaid one holds the next',async t=>{
  const w=await world(t),api=w.shop('m','Kopi Senja',kaspa),id=await subscribe(api)
  await w.until(start-60000)
  assert.equal(w.mails.length,0,'nothing before the first period')
  await w.until(start+3600000)
  assert.equal(w.mails.length,1)
  const [first]=await body(await api('/api/invoices'))
  assert.equal(first.orderRef,'SUB-'+id.slice(0,16)+'-'+start)
  assert.equal(first.recipient,kaspa)
  assert.deepEqual(w.mails[0].to,['buyer@example.com'])
  assert.ok(w.mails[0].text.includes('https://pay.drackpay.online/checkout#'+first.id))
  assert.equal(first.price,'500000000')
  assert.match(w.mails[0].text,/5,00\d{1,2} KAS/)
  assert.match(w.mails[0].text,/Kirim nominal persis/)
  assert.deepEqual((await body(await api('/api/business/customers')))[0].invoices,[first.id])
  let [plan]=await list(api)
  assert.equal(plan.next,start+30*day)
  assert.deepEqual([plan.auto,plan.bill.status,plan.note],[true,'pending',null])
  // Unpaid at the next period: no second invoice and no second mail, however long it takes.
  await w.until(start+95*day)
  assert.equal(w.mails.length,1)
  assert.equal((await body(await api('/api/invoices'))).length,1)
  assert.equal((await list(api))[0].note,'unpaid')
  // Paid after three periods: only the current period is billed.
  w.pay(first.id)
  await w.until(start+97*day)
  assert.equal(w.mails.length,2)
  assert.deepEqual((await list(api)).map(s=>[s.next,s.bill.period]),[[start+120*day,start+90*day]])
  w.pay((await body(await api('/api/invoices')))[0].id)
  await w.until(start+119*day)
  assert.equal(w.mails.length,2)
  await w.until(start+120*day+60000)
  assert.equal(w.mails.length,3)
  assert.equal(new Set(w.mails.map(m=>m.key)).size,3)
})

test('A schedule is automatic only when the merchant says so, and can be switched off and on',async t=>{
  const w=await world(t),api=w.shop('m','Kopi Senja',kaspa),id=await subscribe(api,{auto:false})
  await w.until(start+2*day)
  assert.equal(w.mails.length,0)
  assert.equal((await list(api))[0].auto,undefined)
  await body(await api('/api/business/subscriptions',{action:'auto',id}))
  assert.equal((await api('/api/business/subscriptions',{action:'advance',id,next:start,invoice:'x'})).status,409)
  await w.until(start+2*day+60000)
  assert.equal(w.mails.length,1)
  await body(await api('/api/business/subscriptions',{action:'manual',id}))
  w.pay((await body(await api('/api/invoices')))[0].id)
  await w.until(start+40*day)
  assert.equal(w.mails.length,1)
  await body(await api('/api/business/subscriptions',{action:'auto',id}))
  await body(await api('/api/business/subscriptions',{action:'remove',id}))
  await w.until(start+80*day)
  assert.equal(w.mails.length,1)
  assert.equal(w.sql.prepare('SELECT (SELECT count(*) FROM schedules)+(SELECT count(*) FROM bills) n').get().n,0)
  assert.equal(w.alarm(),null,'no alarm is left behind')
})

test('The customer can stop and restart, and a link opens only its own subscription',async t=>{
  const w=await world(t),api=w.shop('m','Kopi Senja',kaspa)
  await subscribe(api)
  await w.until(start+60000)
  const token=w.mails[0].text.match(/langganan#(\S+)/)[1]
  const customer=(token,action)=>w.call('pay',{},'/api/subscription',{token,action})
  const seen=await body(await customer(token))
  assert.deepEqual([seen.shop,seen.units,seen.active,seen.stopped,seen.bill.status],['Kopi Senja','500000000',true,false,'pending'])
  assert.ok(!JSON.stringify(seen).includes('example.com'))
  assert.equal((await customer(token.slice(0,-1)+(token.endsWith('0')?'1':'0'))).status,404)
  assert.equal((await customer('x')).status,404)
  assert.equal((await w.call('pay',{},'/api/subscription')).status,405)
  assert.equal((await body(await customer(token,'stop'))).stopped,true)
  w.pay(seen.bill.id)
  await w.until(start+70*day)
  assert.equal(w.mails.length,1)
  const [plan]=await list(api)
  assert.equal(plan.note,'stopped')
  // The merchant cannot switch it back on for this customer, not even with a new schedule.
  await body(await api('/api/business/subscriptions',{action:'manual',id:plan.id}))
  assert.equal((await api('/api/business/subscriptions',{action:'auto',id:plan.id})).status,409)
  assert.equal((await api('/api/business/subscriptions',{customer:plan.customer,token:'KAS',units:'7',days:30,next:Date.now(),auto:true})).status,409)
  assert.equal((await list(api)).length,1)
  await body(await customer(token,'resume'))
  await body(await api('/api/business/subscriptions',{action:'auto',id:plan.id}))
  await w.until(start+71*day)
  assert.equal(w.mails.length,2)
})

test('Bills take a fixed share of the daily mail, and the rest go out the next day',async t=>{
  const w=await world(t,{RESEND_API_KEY:'test',BILL_MAILS_PER_DAY:'6'})
  const shops=['a','b','c','d'].map((id,i)=>w.shop(id,'Shop '+id,'kaspa:test'+i))
  for(const api of shops)for(let n=1;n<=3;n++)await subscribe(api,{email:'c'+n+'@example.com',units:String(n)})
  await w.until(start+20*3600000)
  assert.equal(w.mails.length,6)
  assert.equal(w.sql.prepare('SELECT max(n) n FROM (SELECT count(*) n FROM bill_mails GROUP BY merchant)').get().n,2,'one shop gets a third at most')
  assert.equal(w.sql.prepare('SELECT count(*) n FROM kas_orders').get().n,12,'every invoice is issued on time')
  assert.equal(w.sql.prepare("SELECT count(*) n FROM schedules WHERE note='quota'").get().n,6)
  await w.until(start+day+3600000)
  assert.equal(w.mails.length,11,'the share per shop holds on the second day too')
  await w.until(start+2*day+3600000)
  assert.equal(w.mails.length,12)
  assert.equal(new Set(w.mails.map(m=>m.key)).size,12)
})

test('A failed mail, network or address is retried and told to the merchant',async t=>{
  const w=await world(t),api=w.shop('m','Kopi Senja',kaspa),id=await subscribe(api)
  w.net.chain=false
  await w.until(start+60000)
  assert.equal((await list(api))[0].note,'network')
  w.net.chain=true
  w.net.mail=429
  await w.until(start+3600000)
  assert.equal((await list(api))[0].note,'mail')
  assert.equal(w.sql.prepare('SELECT count(*) n FROM kas_orders').get().n,1)
  w.net.mail=200
  await w.until(start+day)
  assert.equal(w.mails.length,1)
  assert.equal(w.sql.prepare('SELECT count(*) n FROM kas_orders').get().n,1,'a retry never issues twice')
  const again=()=>api('/api/business/subscriptions',{action:'resend',id})
  await body(await again())
  await w.until(start+day+3600000)
  assert.equal(w.mails.length,2)
  assert.equal((await again()).status,429)
  await w.until(start+2*day)
  await body(await again())
  await w.until(start+3*day)
  assert.equal(w.mails.length,3)
  assert.equal((await again()).status,429,'three mails for one invoice at most')
  // A second customer on the same price has an amount of its own and does not have to wait.
  await subscribe(api,{email:'two@example.com',next:start+3*day})
  await w.until(start+3*day+7200000)
  assert.equal((await list(api)).find(s=>s.id!==id).note,null)
  assert.equal(w.sql.prepare('SELECT count(DISTINCT units) n FROM kas_orders').get().n,2)
  w.pay(w.sql.prepare('SELECT id FROM kas_orders').get().id)
  await w.until(start+4*day)
  assert.equal(w.mails.length,4)
  // No address for this asset.
  w.sql.exec('DELETE FROM wallets')
  await w.until(start+31*day)
  assert.equal((await list(api)).find(s=>s.id===id).note,'address')
})

test('The mail escapes the shop name and shows exact amounts',()=>{
  const mail=letter({shop:"A<b>&'",to:'a@example.com',plan:{},period:start,manage:'https://pay.drackpay.online/langganan#x',
    invoice:{id:'0xab',token:'USDT',units:'12500000000000000001'}})
  assert.match(mail.text,/12,500000000000000001 USDT/)
  assert.match(mail.text,/12\.500000000000000001 USDT/)
  assert.ok(!mail.html.includes('<b>&'))
  assert.match(mail.html,/A&#60;b&#62;&#38;&#39;/)
})

test('Automatic invoice history is ordered, shop scoped, paginated and read only',async t=>{
  const w=await world(t),api=w.shop('m','Kopi Senja',kaspa),id=await subscribe(api,{days:7})
  const other=w.shop('second','Other','0x'+'1'.repeat(40))
  const history=(caller,before)=>caller('/api/business/subscriptions',{action:'history',id,before})
  assert.deepEqual(await body(await history(api)),{items:[],before:null})
  assert.equal((await history(other)).status,404)
  assert.equal((await history(api,'invalid')).status,400)
  for(let period=0;period<21;period++){
    await w.until(start+period*7*day+60000)
    const row=w.sql.prepare('SELECT invoice FROM bills WHERE schedule=? ORDER BY period DESC LIMIT 1').get(id)
    if(period<20)w.pay(row.invoice)
  }
  const first=await body(await history(api))
  assert.equal(first.items.length,20)
  assert.equal(first.items[0].period,start+20*7*day)
  assert.equal(first.items[0].status,'pending')
  assert.equal(first.items[1].status,'paid')
  assert.equal(first.items[0].mails,1)
  assert.match(first.items[0].units,/^500[0-9]{6}$/)
  assert.equal(first.items[0].token,'KAS')
  assert.equal(first.before,start+7*day)
  const last=await body(await history(api,first.before))
  assert.equal(last.before,null)
  assert.deepEqual(last.items.map(row=>row.period),[start])
  await body(await api('/api/business/subscriptions',{action:'manual',id}))
  assert.deepEqual(await body(await history(api)),first)
  assert.equal(w.mails.length,21)
})

test('Attention uses the signed-in merchant and omits resolved, paused and future work',async t=>{
  const w=await world(t),api=w.shop('m','Kopi Senja',kaspa)
  const other=w.shop('second','Other','0x'+'2'.repeat(40))
  const url='/api/business/attention'
  const none={goods:0,manual:0,blocked:0,refunds:0,services:0,verification:0,verificationUpdates:0,transfers:0}
  assert.equal((await w.call('merchant',{},url)).status,401)
  assert.equal((await api(url,{action:'anything'})).status,405)
  assert.deepEqual(await body(await api(url)),none)
  const id=await subscribe(api,{auto:false,next:Date.now()})
  assert.equal((await body(await api(url))).manual,1)
  await body(await api('/api/business/subscriptions',{action:'pause',id,paused:true}))
  await subscribe(api,{email:'later@example.com',auto:false,next:start+day})
  await subscribe(api,{email:'auto@example.com'})
  w.net.mail=503
  await w.until(start+60000)
  const add=w.sql.prepare('INSERT INTO business VALUES(?,?,?,?,?)')
  for(const [ref,kind,status] of [['a','services','needs_info'],['b','services','review'],['c','refunds','rejected'],['d','refunds','approved'],['e','refunds','pending']]){
    add.run(ref,'m',kind,Date.now(),JSON.stringify({status}))
  }
  const transfer=w.sql.prepare('INSERT INTO payout_plans VALUES(?,?,?,?,?,?,NULL)')
  for(const [ref,due,state] of [['a',start,'planned'],['b',start,'recorded'],['c',start,'verified'],['d',start+day,'planned']]){
    transfer.run('m',ref,ref,'{}',due,state)
  }
  const due=await body(await api('/api/business/payouts',{action:'attention'}))
  assert.deepEqual(due.map(r=>r.ref),['a','b'])
  assert.deepEqual(await body(await other('/api/business/payouts',{action:'attention'})),[])
  assert.deepEqual(await body(await api(url)),{...none,blocked:1,refunds:2,services:1,transfers:2})
  assert.deepEqual(await body(await other(url)),none)
  assert.equal(w.mails.length,0)
})

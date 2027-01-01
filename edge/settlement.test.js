import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {PublicKey} from 'kaspa-wasm'
import {world,body} from './world.js'

const treasury='kaspa:qpumuen7l8wthtz45p3ftn58pvrs9xlumvkuu2xet8egzkcklqtes4ypce9sf'
const destination=new PublicKey('02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5').toAddress(0).toString()
const list='/api/business/settlements',queue='/api/admin/settlements'
const configure={action:'configure',enabled:true,address:treasury,fee:200000000,version:0}
async function setup(t){
  const email='owner@example.org'
  const w=await world(t,{ADMIN_OWNER_EMAIL:email})
  const a=w.shop('a','Alpha',destination),b=w.shop('b','Beta','kaspa:other')
  function session(email,c){
    const token=c.repeat(64)
    w.sql.prepare('INSERT INTO admin_sessions VALUES(?,?,?)').run(createHash('sha256').update(token).digest('hex'),email,Date.now()+3600000)
    return data=>w.call('merchant',{cookie:'__Host-drack-admin='+token},queue,data)
  }
  w.sql.exec("INSERT INTO admin_access VALUES('viewer@example.org',NULL,1)")
  const admin=session(email,'a'),viewer=session('viewer@example.org','b')
  const order=(shop,ref,address=destination,units='10000000000')=>shop('/api/invoices',{token:'KAS',units,orderRef:ref},{'Idempotency-Key':'order-000-'+ref,'X-Expected-Recipient':address})
  const pay=(r,hash)=>w.call('pay',{},'/api/invoices/'+r.id+(hash?'/verify':''),hash?{hash,orderRef:r.orderRef}:undefined)
  function transfer(from,to,n){
    const transaction_id=(w.net.txs.length+1).toString(16).padStart(64,'0')
    w.net.txs.unshift({transaction_id,block_time:Date.now(),is_accepted:true,subnetwork_id:'0'.repeat(40),payload:'',
      inputs:[{previous_outpoint_address:from}],accepting_block_hash:'e'.repeat(64),accepting_block_blue_score:++w.net.tip,
      outputs:[{index:0,script_public_key_address:to,amount:Number(n)}]})
    return transaction_id
  }
  return {...w,a,b,admin,viewer,order,pay,transfer}
}

test('Owner enables KAS custody prospectively and locks the quote across retries',async t=>{
  const {a,admin,viewer,order,pay,call}=await setup(t)
  assert.equal((await call('merchant',{},queue)).status,401)
  assert.equal((await viewer(configure)).status,403)
  assert.equal((await viewer()).status,403)
  assert.equal((await body(await admin())).policy.enabled,0)
  const old=await body(await order(a,'old'))
  for(const invalid of [{address:destination},{address:'kaspa:invalid'},{fee:-1},{fee:0.01}])
    assert.equal((await admin({...configure,...invalid})).status,400)
  await body(await admin(configure))
  assert.equal((await admin(configure)).status,409)
  assert.equal((await body(await pay(old))).recipient,destination)
  assert.equal((await order(a,'tiny',destination,'200000000')).status,409)
  const item=await body(await order(a,'one'))
  assert.equal(item.recipient,treasury)
  assert.equal(item.settlement.fee,'200000000')
  await body(await admin({...configure,version:1,fee:300000000}))
  assert.equal((await body(await order(a,'one'))).settlement.fee,'200000000')
  assert.equal((await body(await order(a,'two'))).settlement.fee,'300000000')
  await body(await admin({...configure,version:2,enabled:false}))
  assert.equal((await body(await pay(item))).recipient,treasury)
  assert.equal((await body(await order(a,'off'))).recipient,destination)
})

test('Two shops share a treasury, only confirmed receipts count, only a matching final payout clears the liability',async t=>{
  const {a,b,admin,net,order,pay,transfer,until,sql}=await setup(t)
  await body(await admin(configure))
  const x=await body(await order(a,'x')),y=await body(await order(b,'x','kaspa:other'))
  assert.notEqual(x.units,y.units)
  assert.equal((await b('/api/invoices/'+x.id)).status,404)
  const invoice=x.id,start={action:'start',invoice}
  assert.equal((await admin(start)).status,404)
  const wrong=transfer('kaspa:buyer',destination,x.units)
  assert.equal((await pay(x,wrong)).status,422)
  const incoming=transfer('kaspa:buyer',treasury,x.units)
  assert.equal((await pay(y,incoming)).status,422)
  assert.equal((await body(await pay(x,incoming))).status,'confirming')
  assert.equal((await body(await admin())).totals.due,0)
  net.tip+=1200
  await until(Date.now()+61000)
  assert.equal((await body(await pay(x))).status,'paid')
  await body(await pay(x,incoming))
  const netDue=Number(x.units)-200000000
  assert.equal((await body(await a(list))).totals.due,netDue)
  assert.equal((await body(await b(list))).rows.length,0)
  assert.equal((await a(list,start)).status,405)
  assert.equal((await admin({invoice,action:'verify',tx:wrong})).status,409)
  await body(await admin(start))
  assert.equal((await admin(start)).status,409)
  const verify=tx=>admin({invoice,action:'verify',tx})
  assert.equal((await verify(transfer(destination,treasury,netDue))).status,409)
  assert.equal((await verify(transfer(treasury,destination,netDue-1))).status,409)
  const tx=transfer(treasury,destination,netDue)
  assert.equal((await body(await verify(tx))).pending,true)
  assert.equal((await body(await admin())).rows[0].tx,tx)
  assert.equal((await body(await admin())).totals.due,netDue)
  net.tip+=1200
  sql.exec("INSERT INTO merchant_freezes VALUES('a',123,'hold')")
  assert.equal((await verify(tx)).status,423)
  sql.exec("DELETE FROM merchant_freezes WHERE merchant='a'")
  await body(await verify(tx))
  assert.equal((await verify(tx)).status,409)
  assert.deepEqual((await body(await admin())).totals,{fees:200000000,due:0,sent:netDue})
  assert.equal((await body(await a(list))).rows[0].tx,tx)
})

test('Automatic KAS monitoring checks the treasury and excludes revoked receipts until acceptance',async t=>{
  const {admin,a,order,transfer,until,net,pay}=await setup(t)
  await body(await admin(configure))
  const x=await body(await order(a,'automatic')),y=await body(await order(a,'late'))
  await body(await a('/api/invoices/'+y.id+'/revoke',{}))
  transfer('kaspa:customer',treasury,x.units)
  transfer('kaspa:customer',treasury,y.units)
  net.tip+=1200
  await until(Date.now()+61000)
  assert.equal((await body(await pay(x))).status,'paid')
  assert.equal((await body(await admin())).rows.length,1)
  await body(await a('/api/invoices/'+y.id+'/accept',{}))
  assert.equal((await body(await admin())).rows.length,2)
})

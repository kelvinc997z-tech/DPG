import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync,existsSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {registerHooks} from 'node:module'
import {emailAuth} from './email.js'
import {visitor} from './visitor.js'

const hook=registerHooks({resolve(specifier,context,next){
  const code=specifier==='cloudflare:workers'?'export class DurableObject {constructor(ctx){this.ctx=ctx}}':
    specifier==='./files.js'?'export default {}':null
  return code?{shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(code)}:next(specifier,context)
}})
const {Gateway}=await import('./worker.js')
hook.deregister()

// A Durable Object with node:sqlite underneath and an alarm that only remembers its time.
function object(t){
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  let alarm=null
  const storage={
    sql:{exec(query,...args){
      if(!args.length&&!/^\s*(SELECT|PRAGMA)/i.test(query)){sql.exec(query);return {toArray:()=>[]}}
      const rows=sql.prepare(query).all(...args)
      return {toArray:()=>rows,next:()=>({value:rows[0]})}
    }},
    transactionSync:work=>work(),
    getAlarm:async()=>alarm,setAlarm:async at=>{alarm=at}
  }
  return {gateway:new Gateway({storage},{}),sql,alarm:value=>value===undefined?alarm:alarm=value}
}

test('Outside calls use a redirect mode that Workers accept',()=>{
  // workerd throws on redirect:'error', so such a call never leaves the Worker.
  for(const file of [...readdirSync('edge').filter(f=>f.endsWith('.js')&&!f.endsWith('.test.js')&&f!=='files.js').map(f=>'edge/'+f),'bsc.js','kaspa.js'])
    assert.doesNotMatch(readFileSync(file,'utf8'),/redirect:\s*'error'/,file)
})

test('Only files of the landing page skip the Worker',()=>{
  const {run_worker_first:[all,...skipped]}=JSON.parse(readFileSync('wrangler.jsonc','utf8').replace(/^\s*\/\/.*$/gm,'')).assets
  assert.equal(all,'/*')
  // A path listed here answers 404 on the merchant and checkout sites, so it may not be one of theirs.
  for(const rule of skipped){
    assert.match(rule,/^!\/(crypto\/\*|[A-Za-z0-9-]+\.(css|js|svg|png|woff2))$/)
    assert.ok(existsSync('landing/'+rule.slice(2).replace('/*','')),rule)
    assert.ok(!readFileSync('edge/worker.js','utf8').includes("'"+rule.slice(1)+"'"),rule)
  }
})

test('An IPv6 network counts as one visitor',()=>{
  assert.equal(visitor('203.0.113.9'),'203.0.113.9')
  assert.equal(visitor('2001:db8:1:2:aaaa:bbbb:cccc:dddd'),visitor('2001:0db8:0001:0002::1'))
  assert.notEqual(visitor('2001:db8:1:2::1'),visitor('2001:db8:1:3::1'))
  assert.equal(visitor('::1'),'0:0:0:0::/64')
  assert.equal(visitor(null),'unknown')
})

test('New addresses cannot use up the login codes of existing accounts',async t=>{
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  sql.exec('CREATE TABLE merchants(id TEXT PRIMARY KEY)')
  let sent=0,minute=0
  const hits=new Map()
  const limit=(id,max,ttl=60000)=>{
    const key=id+(ttl===60000?minute:'')
    hits.set(key,(hits.get(key)||0)+1)
    if(hits.get(key)>max)throw Object.assign(Error('Try again in one minute'),{status:429})
  }
  const mail=emailAuth(sql,'secret',{RESEND_API_KEY:'x'},async()=>{sent++;return Response.json({id:'1'})})
  sql.exec("INSERT INTO merchants VALUES('m'); INSERT INTO identities VALUES('shop@example.com','m')")
  for(let i=0;i<300;i++){
    if(i%20===0)minute++
    await mail.request({email:'new'+i+'@example.com'},null,limit).catch(error=>assert.equal(error.status,429))
  }
  assert.equal(sent,40)
  await mail.request({email:'shop@example.com'},null,limit)
  await mail.request({email:'owner@example.com'},null,limit,true)
  assert.equal(sent,42)
})

test('Checks run while a payment or delivery is open and rest otherwise',async t=>{
  const {gateway,sql,alarm}=object(t)
  await gateway.alarm()
  assert.equal(alarm(),null,'nothing to do')
  sql.exec("INSERT INTO merchants VALUES('m','Toko','c'); INSERT INTO wallets VALUES('kaspa:a','m')")
  const order=(id,tx,paidAt)=>sql.prepare('INSERT INTO kas_orders(id,requestId,recipient,units,created,startScore,tx,paidAt,orderRef) VALUES(?,?,?,?,1,1,?,?,?)').run(id,id,'kaspa:a',id,tx,paidAt,id)
  order('1',null,null)
  order('2','t2',5)
  await gateway.plan()
  assert.equal(alarm(),null,'no address is being watched')
  sql.exec("INSERT INTO kas_watch VALUES('kaspa:a',1,1,"+Date.now()+")")
  await gateway.plan()
  assert.ok(alarm()>Date.now()+15000&&alarm()<=Date.now()+20000)
  const first=alarm()
  await gateway.plan()
  assert.equal(alarm(),first,'an alarm already set is not moved')
  // A shop without orders for a month, on either network, costs nothing.
  sql.exec("UPDATE kas_watch SET active=1; INSERT INTO bsc_watch VALUES('0xa',1,1)")
  alarm(null)
  const later=Date.now()+3600000
  sql.prepare("INSERT INTO deliveries VALUES('d','m','i','paid','{}',1,?,503)").run(later)
  await gateway.plan()
  assert.equal(alarm(),later,'the next delivery attempt sets the time')
  // Opening an invoice or posting anything restores a lost alarm.
  alarm(null)
  await gateway.fetch(new Request('https://pay.drackpay.online/api/invoices/0x'+'a'.repeat(64)))
  assert.equal(alarm(),later)
})

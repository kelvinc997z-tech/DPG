import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'

// Run the Worker routes in Node with a private SQLite DB and no network.
const hook=registerHooks({resolve(specifier,context,next){
  const code=specifier==='cloudflare:workers'?'export class DurableObject {}':
    specifier==='./files.js'?'export default {"login.html":"bG9naW4=","admin.html":"YWRtaW4="}':null
  return code?{shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(code)}:next(specifier,context)
}})
const {default:worker,Gateway}=await import('./worker.js')
hook.deregister()

test('Worker protects per-merchant BSC invoices, reports and sessions',async t=>{
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  const api=Object.create(Gateway.prototype)
  const frozen=new Set()
  api.admin={frozen:id=>frozen.has(id)}
  api.db={prepare:s=>sql.prepare(s),exec:(s,...args)=>sql.prepare(s).run(...args)}
  // Use real stores with SQLite, bypassing only Cloudflare storage bindings.
  const {merchants}=await import('../merchants.js')
  const {kaspaStore}=await import('../kaspa.js')
  const {bscStore}=await import('../bsc.js')
  api.accounts=merchants(sql,[],assert.ok)
  api.kas=kaspaStore(sql,[],api.accounts.owner)
  api.bsc=bscStore(sql)
  const {commerce}=await import('./commerce.js')
  api.ctx={storage:{getAlarm:()=>null,setAlarm:()=>{}}}
  api.biz=commerce(api.db,(ok,status,msg)=>{if(!ok)throw Object.assign(Error(msg),{status})},{},(m,id)=>{
    const row=api.bsc.get(id)
    return row?.merchant===m?row:null
  })
  api.goods={about:()=>({}),verifyProduct:()=>{}}
  api.mail={emailFor:id=>id+'@example.org'}
  sql.exec('CREATE TABLE sessions(id TEXT PRIMARY KEY, merchant TEXT, expires INTEGER); CREATE TABLE limits(id TEXT PRIMARY KEY,hits INTEGER,expires INTEGER)')
  const addr='0x'+'a'.repeat(40),other='0x'+'b'.repeat(40)
  const key='dp_'+'a'.repeat(64)
  sql.prepare('INSERT INTO merchants VALUES(?,?,?)').run('first','Alpha',createHash('sha256').update(key).digest('hex'))
  api.accounts.addAfterOtp('first',addr)
  const second=api.accounts.enroll('Bravo',other)
  sql.prepare('INSERT INTO kas_invoices(id,requestId,recipient,units,created,startScore) VALUES(?,?,?,?,?,1)').run('other-id','kas-invoice','kaspa:other','1',Date.now())
  sql.prepare('INSERT INTO wallets VALUES(?,?)').run('kaspa:other',second)
  t.mock.method(globalThis,'fetch',async(url,opts)=>Response.json({jsonrpc:'2.0',id:1,result:JSON.parse(opts.body).method==='eth_chainId'?'0x38':'0x99'}))
  const env={GATEWAY:{getByName:()=>api}}
  const shop='https://merchant.drackpay.online',pay='https://pay.drackpay.online'
  let cookie=''
  const request=(path,data,headers={},origin=shop)=>worker.fetch(new Request(origin+path,{
    headers:{cookie,origin,'Content-Type':'application/json',...headers},
    method:data?'POST':'GET',body:data?JSON.stringify(data):undefined}),env)
  const swapPath='/api/swap/estimate'
  api.swap=async(req,path,match,data,ip,merchant)=>Response.json({merchant,country:req.headers.get('CF-IPCountry')})
  assert.equal((await request(swapPath,{amount:'10'})).status,401)
  const login=await request('/api/login',{key})
  assert.match(login.headers.get('Set-Cookie'),/Max-Age=43200/)
  cookie=login.headers.get('Set-Cookie').split(';')[0]
  assert.equal((await request('/login')).headers.get('Location'),'/dashboard')
  assert.deepEqual(await (await request(swapPath,{amount:'10'},{'CF-IPCountry':'ID'})).json(),{merchant:'first',country:'XX'})
  const methods=await (await request('/api/methods')).json()
  assert.equal(methods.bscAddress,addr)
  assert.equal(methods.nextAddress,null)
  const biz=(kind,d)=>request('/api/business/'+kind,d)
  const make=async scope=>(await (await biz('developers',{scope,name:'store'})).json()).secret
  const auth=key=>({Authorization:'Bearer '+key})
  const testKey=await make('test'),reader=await make('read'),writer=await make('write')
  const draft={token:'KAS',units:'120',orderRef:'ORDER-TEST'}
  const testHeaders={...auth(testKey),'Idempotency-Key':'test-orders'}
  const fake=await (await request('/api/invoices',draft,testHeaders)).json()
  assert.equal(fake.test,true)
  assert.equal(fake.recipient,undefined)
  assert.equal((await (await request('/api/invoices',draft,testHeaders)).json()).id,fake.id)
  assert.equal((await request('/api/report',null,auth(testKey))).status,403)
  assert.equal((await request('/api/invoices',draft,auth(reader))).status,403)
  assert.equal((await request('/api/report',null,auth(reader))).status,200)
  assert.equal((await request('/api/business/customers',null,auth(writer))).status,403)
  assert.equal((await request('/api/wallets',{},auth(writer))).status,403)
  assert.equal((await request('/api/business/customers',null,{},pay)).status,404)
  const customer=await (await biz('customers',{email:'abc@example.com',name:'Buyer'})).json()
  const keys=(await (await biz('developers')).json()).keys
  assert.equal(keys.length,3)
  assert.ok(!JSON.stringify(keys).includes(reader))
  await biz('developers',{action:'remove',id:keys.find(k=>k.scope==='read').id})
  assert.equal((await request('/api/report',null,auth(reader))).status,401)
  assert.equal((await biz('developers',{action:'hook',url:'https://127.0.0.1/'})).status,400)
  const {proof}=await (await biz('developers')).json()
  const rpc=globalThis.fetch
  t.mock.method(globalThis,'fetch',async(url,opts)=>url.startsWith('https://cloudflare-dns.com/')?
    Response.json({Answer:[{type:16,data:JSON.stringify(proof)}]}):rpc(url,opts))
  const {secret}=await (await biz('developers',{action:'hook',url:'https://shop.example.org/orders'})).json()
  const create=recipient=>request('/api/invoices',{token:'USDT',units:'1200000000000000000',orderRef:'order-1'},
    {'Idempotency-Key':'order001','X-Expected-Recipient':recipient})
  assert.equal((await create(other)).status,409)
  const invoice=await (await create(addr)).json()
  assert.equal(invoice.status,'pending')
  assert.equal(invoice.merchant,undefined)
  assert.equal((await (await create(addr)).json()).id,invoice.id)
  assert.equal((await (await request('/api/methods')).json()).bscAddress,addr)
  const report=await (await request('/api/report')).json()
  assert.deepEqual(report.assets.map(a=>[a.token,a.open.count]),[['KAS',0],['USDT',1]])
  assert.deepEqual(report.latest,[invoice])
  const path='/api/invoices/'+invoice.id
  assert.equal((await request(path+'/verify',{hash:'0x'+'c'.repeat(64),orderRef:'wrong'}, {},pay)).status,409)
  assert.equal((await request('/api/invoices',{token:'USDT',units:'3',orderRef:'order-1'},
    {'Idempotency-Key':'order002','X-Expected-Recipient':addr})).status,409)
  assert.equal((await request('/api/invoices',{token:'USDT',units:'3',orderRef:'order-2'},
    {'Idempotency-Key':'order002','X-Expected-Recipient':addr})).status,200)
  const {paymentMonitor}=await import('./monitor.js')
  api.monitor=paymentMonitor(api.db,api.kas,api.bsc)
  const samePrice=()=>request('/api/invoices',{token:'USDT',units:'3',orderRef:'order-3'},
    {'Idempotency-Key':'order003','X-Expected-Recipient':addr})
  const tagged=await (await samePrice()).json()
  assert.match(tagged.paymentTag,/^44504701[a-f0-9]{32}$/)
  assert.equal((await (await samePrice()).json()).id,tagged.id)
  assert.equal(api.monitor.active(tagged.id),true)
  assert.equal((await request(path+'/verify',{hash:'0x'+'c'.repeat(64),orderRef:'wrong'},{'Content-Type':'application/json; charset=utf-8'},pay)).status,409)
  frozen.add('first')
  assert.equal((await request(swapPath,{amount:'10'})).status,423)
  assert.equal((await request('/api/login',{key})).status,423)
  for(const headers of [{},auth(testKey),auth(writer),auth(key)])
    assert.equal((await request('/api/invoices',null,headers)).status,423)
  const suspended=await (await request(path,null,{},pay)).json()
  assert.deepEqual(suspended,{id:invoice.id,token:'USDT',orderRef:'order-1',status:'suspended'})
  assert.equal((await request(path+'/verify',{hash:'0x'+'c'.repeat(64),orderRef:'wrong'}, {},pay)).status,409)
  frozen.clear()
  const checkout=await (await request(path,null,{},pay)).json()
  assert.deepEqual(checkout,{...invoice,automatic:true,shop:'Alpha'},'an order from before the monitor is watched once opened')
  assert.equal((await biz('customers',{action:'link',id:customer.id,invoice:invoice.id})).status,200)
  const client=(await (await biz('customers')).json())[0]
  const issued=await (await biz('customers',{id:client.id,action:'portal',snapshot:client.snapshot})).json()
  const token=issued.url.split('#')[1]
  const portal=await (await request('/api/portal',{token},{},pay)).json()
  assert.equal(portal.shop,'Alpha')
  assert.deepEqual(portal.items.map(r=>r.id),[invoice.id])
  assert.ok(!JSON.stringify(portal).includes('abc@example.com'))
  await biz('customers',{id:client.id,action:'revoke'})
  assert.equal((await request('/api/portal',{token},{},pay)).status,404)
  assert.equal((await biz('refunds',{invoice:invoice.id,name:'return',units:'5'})).status,409)
  sql.prepare("UPDATE bsc_invoices SET tx='abc',paidAt=10 WHERE id=?").run(invoice.id)
  const refund=await (await biz('refunds',{invoice:invoice.id,name:'return',units:invoice.units})).json()
  assert.ok(refund.id)
  assert.equal((await biz('refunds',{invoice:invoice.id,name:'return',units:'1'})).status,409)
  assert.equal((await biz('refunds',{action:'approve',id:refund.id})).status,200)
  assert.equal((await biz('refunds',{action:'record',id:refund.id,tx:'0x'+'a'.repeat(64)})).status,200)
  const {createHmac}=await import('node:crypto')
  const requests=[]
  t.mock.method(globalThis,'fetch',async(url,opts)=>{requests.push(opts);return new Response(null,{status:503})})
  await api.biz.flush()
  assert.equal(requests.length,3)
  for(const {headers,body,redirect} of requests){
    assert.equal(redirect,'manual')
    assert.equal(headers['Drack-Signature'],createHmac('sha256',secret).update(headers['Drack-Timestamp']+'.'+body).digest('hex'))
    assert.ok(!body.includes('abc@example.com'))
  }
  assert.ok((await (await biz('developers')).json()).logs.every(l=>l.code===503&&l.attempts===1&&l.due>Date.now()))
  sql.prepare('UPDATE sessions SET merchant=?').run(second)
  assert.equal((await request(path)).status,404)
  assert.deepEqual(await (await biz('customers')).json(),[])
  assert.equal((await biz('customers',{action:'remove',id:customer.id})).status,400)
  assert.equal((await biz('refunds',{invoice:invoice.id,name:'return',units:'1'})).status,409)
  assert.equal((await (await request('/api/report')).json()).assets[1].open.count,0)
  assert.equal((await request('/api/logout',{})).status,200)
  assert.equal((await request('/login')).status,200)
  assert.equal((await request('/api/methods')).status,401)
})

test('Direct checkout isolates concurrent buyers. Schedule updates commit with their invoice',async t=>{
  const {commerce}=await import('./commerce.js')
  const {bscStore}=await import('../bsc.js')
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  const db={prepare:s=>sql.prepare(s),exec:(s,...p)=>sql.prepare(s).run(...p)}
  const check=(ok,status)=>{if(!ok)throw Object.assign(Error('Rejected'),{status})}
  const bsc=bscStore(sql)
  let frozen=false
  const biz=commerce(db,check,{frozen:()=>frozen},(m,id)=>{
    const r=bsc.get(id)
    if(r?.merchant===m)return r
  })
  const route=(kind,d)=>biz.route('merchant',kind,d)
  const product=route('products',{name:'Bag',token:'USDT',units:'230'}).id
  sql.exec('CREATE TABLE kas_orders(recipient TEXT,orderRef TEXT); CREATE TABLE wallets(recipient TEXT,owner TEXT)')
  const account={name:()=> 'Store',addresses:()=>['0x'+'e'.repeat(40),'0x'+'a'.repeat(40)]}
  const request=(action,user='b')=>biz.checkout({action,product,key:user.repeat(64),units:'1'},account,()=>{},
    (m,o,address,guard,attach,tag)=>bsc.create(m,o.ref,o.units,o.ref,address,guard,attach,null,tag))
  await assert.rejects(request('preview'),{status:404})
  assert.throws(()=>biz.route('other','orders',{id:product,published:true}),{status:400})
  route('orders',{id:product,published:true})
  frozen=true
  await assert.rejects(request('preview'),{status:423})
  await assert.rejects(request('checkout'),{status:423})
  frozen=false
  assert.equal((await request('preview')).units,'230')
  await assert.rejects(request('status'),{status:404})
  t.mock.method(globalThis,'fetch',async(url,opts)=>Response.json({jsonrpc:'2.0',id:1,result:JSON.parse(opts.body).method==='eth_chainId'?'0x38':'0x99'}))
  const [a,b,retry]=await Promise.all([request('checkout'),request('checkout','c'),request('checkout')])
  assert.equal(a.invoice,retry.invoice)
  assert.notEqual(a.invoice,b.invoice)
  assert.equal(bsc.get(a.invoice).units,'230')
  assert.equal(bsc.get(a.invoice).senderKey,undefined)
  assert.equal(bsc.get(a.invoice).recipient,account.addresses()[1])
  assert.equal(bsc.get(b.invoice).recipient,account.addresses()[0])
  assert.equal(bsc.get(b.invoice).units,'230')
  const [d,e,replay]=await Promise.all(['d','f','d'].map(k=>request('checkout',k)))
  assert.equal(d.invoice,replay.invoice)
  const tagged=bsc.get(d.invoice)
  assert.equal(tagged.recipient,bsc.get(a.invoice).recipient)
  assert.equal(tagged.units,'230')
  assert.match(tagged.paymentTag,/^44504701[a-f0-9]{32}$/)
  assert.notEqual(tagged.paymentTag,bsc.get(e.invoice).paymentTag)
  assert.equal(route('orders').length,4)
  assert.deepEqual(biz.route('other','orders'),[])
  route('orders',{id:product,published:false})
  await assert.rejects(request('preview'),{status:404})
  await assert.rejects(request('checkout','e'),{status:404})
  assert.equal((await request('status')).invoice,a.invoice)
  const issue=(ref,units,source)=>bsc.create('merchant',ref,units,ref,'0x'+'a'.repeat(40),()=>{},r=>biz.issued('merchant',r,source))
  const c=route('customers',{name:'Client',email:'client@example.com'})
  const now=Date.now()
  const sub=route('subscriptions',{customer:c.id,days:30,next:now,token:'USDT',units:'250'})
  const orderRef='SUB-'+sub.id.slice(0,16)+'-'+now
  route('subscriptions',{id:sub.id,action:'pause',paused:true})
  await assert.rejects(issue(orderRef,'250',sub.id),{status:409})
  route('subscriptions',{id:sub.id,action:'pause',paused:false})
  const bill=await issue(orderRef,'250',sub.id)
  assert.equal((await issue(orderRef,'250',sub.id)).id,bill.id)
  assert.deepEqual(route('customers')[0].invoices,[bill.id])
  assert.equal(route('subscriptions')[0].next,now+30*86400000)
  assert.equal(route('subscriptions')[0].lastStatus,'pending')
})

test('Normal login sends the owner an admin OTP and skips merchant enrollment',async t=>{
  const {administration}=await import('./admin.js')
  const {emailAuth}=await import('./email.js')
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  sql.exec('CREATE TABLE limits(id TEXT PRIMARY KEY,hits INTEGER,expires INTEGER);CREATE TABLE merchants(id TEXT PRIMARY KEY)')
  const api=Object.create(Gateway.prototype)
  const db=api.db={prepare:s=>sql.prepare(s),exec:(s,...args)=>sql.prepare(s).run(...args)}
  const settings={ADMIN_OWNER_EMAIL:'owner@example.org',RESEND_API_KEY:'test'}
  let code
  api.mail=emailAuth(db,'secret',settings,async(_,opts)=>{
    code=JSON.parse(opts.body).text.match(/Kode Anda (\d{6})/)[1]
    return Response.json({id:'mock'})
  })
  api.admin=administration(db,settings,api.mail,assert.ok,(body,status=200,headers)=>Response.json(body,{status,headers}))
  const origin='https://merchant.drackpay.online'
  const post=(step,data)=>api.route(new Request(origin+'/api/email/'+step,{
    method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(data)}))
  const {challenge}=await (await post('request',{email:' Owner@Example.org '})).json()
  const result=await post('verify',{challenge,code})
  assert.equal((await result.json()).role,'owner')
  assert.match(result.headers.get('set-cookie'),/^__Host-drack-admin=/)
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM enrollments').get().n,0)
  await assert.rejects(post('verify',{challenge,code}),{status:400})
  const other=await (await post('request',{email:'customer@example.org'})).json()
  const regular=await post('verify',{...other,code})
  assert.ok((await regular.json()).grant)
  assert.equal(regular.headers.get('set-cookie'),null)
})

test('Sign-in and admin pages enforce browser security headers',async()=>{
  for(const path of ['/login','/admin']){
    const response=await worker.fetch(new Request('https://merchant.drackpay.online'+path),{})
    assert.equal(response.status,200)
    const headers=response.headers
    assert.equal(headers.get('cache-control'),'no-store')
    assert.equal(headers.get('x-frame-options'),'DENY')
    assert.equal(headers.get('x-content-type-options'),'nosniff')
    assert.equal(headers.get('strict-transport-security'),'max-age=31536000')
    assert.match(headers.get('content-security-policy'),/frame-ancestors 'none'/)
    assert.match(headers.get('permissions-policy'),/camera=\(\)/)
  }
})

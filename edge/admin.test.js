import {createHash} from 'node:crypto'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {administration} from './admin.js'
import {emailAuth} from './email.js'
import {kaspaStore} from '../kaspa.js'
import {bscStore} from '../bsc.js'
import {merchants} from '../merchants.js'
import {atomic} from '../atomic.js'

test('Admin OTP isolation, per-store reporting, permission checks and revocation',async t=>{
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  const db={prepare:s=>sql.prepare(s),exec:s=>sql.exec(s),transactionSync:f=>atomic(sql,f)}
  const check=(ok,status,msg)=>{if(!ok)throw Object.assign(Error(msg),{status})}
  const shops=merchants(db,[],check)
  kaspaStore(db,[],shops.owner)
  bscStore(db)
  const owner='owner@example.com'
  const env={ADMIN_OWNER_EMAIL:'old@example.com',ADMIN_OWNER_SHA256:createHash('sha256').update(owner).digest('hex'),RESEND_API_KEY:'test'}
  let code
  const mail=emailAuth(db,'key',env,async(_,opts)=>{
    code=JSON.parse(opts.body).text.match(/Kode Anda (\d{6})/)[1]
    return Response.json({id:'mock'})
  })
  const admin=administration(db,env,mail,check,(body,status=200,headers)=>Response.json(body,{status,headers}))
  sql.exec('CREATE TABLE sessions(id TEXT PRIMARY KEY,merchant TEXT,expires INTEGER)')
  const a=shops.enroll('Alpha','0x'+'a'.repeat(40)),b=shops.enroll('Bravo','0x'+'b'.repeat(40))
  sql.prepare('INSERT INTO wallets VALUES(?,?)').run('kaspa:test',a)
  sql.exec(`INSERT INTO kas_invoices(id,requestId,recipient,units,created,startScore,orderRef) VALUES('i','r','kaspa:test','200',1,1,'K1');
    INSERT INTO kas_payments(invoice,tx,amount,score,seen,confirmedAt) VALUES('i','abc','100',1,3,4),('i','def','100',2,5,null),('i','dropped','50',null,6,null)`)
  sql.prepare('INSERT INTO bsc_invoices(id,merchant,requestId,recipient,units,created,startBlock,orderRef,tx,paidAt) VALUES(?,?,?,?,?,?,?,?,?,?)').run('j',b,'s','0x'+'b'.repeat(40),'12345678901234567890',2,1,'U1','ghi',8)
  let cookie=''
  const call=(path,data)=>admin(new Request('https://merchant.drackpay.online/api/admin/'+path,{method:data?'POST':'GET',headers:{cookie}}),data,()=>{},'local')
  const read=async path=>(await call(path)).json()
  const login=async email=>{
    cookie=''
    const {challenge}=await (await call('request',{email})).json()
    const result=await call('verify',{challenge,code})
    cookie=result.headers.get('Set-Cookie').split(';')[0]
    return cookie
  }
  await assert.rejects(call('merchants'),{status:401})
  const regular=await mail.request({email:owner},null,()=>{})
  await assert.rejects(call('verify',{...regular,code}),{status:400})
  const root=await login(owner)
  const {commerce}=await import('./commerce.js')
  const biz=commerce({...db,exec:(s,...args)=>sql.prepare(s).run(...args)},check,admin,()=>null)
  const route=(kind,d)=>biz.route(a,kind,d,'store@example.com')
  const ticket=route('services',{name:'Shop',service:'Bank',country:'ID'})
  assert.equal((await read('applications'))[0].id,ticket.id)
  await call('applications',{id:ticket.id,status:'waiting',revision:0})
  assert.equal(route('services')[0].status,'waiting')
  assert.deepEqual(biz.route(b,'services'),[])
  route('team',{email:'member@example.com'})
  assert.equal(route('team')[0].email,'member@example.com')
  assert.throws(()=>admin.team(b,{action:'remove',email:'member@example.com'},'other@example.org'),{status:409})
  route('team',{action:'remove',email:'member@example.com'})
  assert.deepEqual(route('team'),[])
  const customer=route('customers',{email:'client@example.com',name:'Buyer'})
  const sub=route('subscriptions',{customer:customer.id,days:30,next:Date.now(),token:'USDT',units:'10'})
  assert.throws(()=>route('customers',{action:'remove',id:customer.id}),{status:409})
  route('subscriptions',{action:'remove',id:sub.id})
  route('customers',{action:'remove',id:customer.id})
  env.STEALTHEX_API_KEY='test'
  const issue={action:'issue',country:'id',approved:true}
  await assert.rejects(call('pilot',{...issue,approved:false}),{status:400})
  await assert.rejects(call('pilot',{...issue,country:'*'}),{status:400})
  const invite=await (await call('pilot',issue)).json()
  assert.match(invite.code,/^[0-9a-f]{64}$/)
  const list=await read('pilot')
  assert.equal(list[0].country,'ID')
  assert.equal(list[0].code,undefined)
  assert.equal(list[0].digest,undefined)
  await call('pilot',{action:'revoke',id:invite.id})
  assert.deepEqual(await read('pilot'),[])
  assert.equal((await read('me')).role,'owner')
  assert.equal((await read('merchants')).length,2)
  assert.equal((await read('transactions')).items.length,3)
  assert.equal((await read('transactions?q=u1')).items[0].units,'12345678901234567890')
  const staff={action:'add',role:'staff',merchant:a,email:'staff@example.com'}
  await assert.rejects(call('accounts',{...staff,merchant:null}),{status:400})
  await assert.rejects(call('accounts',{...staff,email:owner}),{status:400})
  await call('accounts',staff)
  await call('accounts',{action:'add',role:'viewer',merchant:null,email:'viewer@example.com'})
  const hold={merchant:a,action:'freeze',reason:'Tinjauan pembayaran'}
  await login('viewer@example.com')
  await assert.rejects(call('merchant-status',hold),{status:403})
  await assert.rejects(call('merchant-status'),{status:403})
  assert.equal((await read('merchants')).length,2)
  await assert.rejects(call('accounts',staff),{status:403})
  await assert.rejects(call('access-audit'),{status:403})
  await assert.rejects(call('verification'),{status:403})
  await assert.rejects(call('pilot',issue),{status:403})
  const session=await login(staff.email)
  await assert.rejects(call('merchant-status',hold),{status:403})
  await assert.rejects(call('applications'),{status:403})
  await assert.rejects(call('verification'),{status:403})
  await assert.rejects(call('swaps'),{status:403})
  await assert.rejects(call('kas-buy'),{status:403})
  await assert.rejects(call('pilot'),{status:403})
  assert.deepEqual((await read('merchants')).map(m=>m.id),[a])
  assert.equal((await read('transactions')).items.length,2)
  assert.equal((await read('transactions?token=USDT')).items.length,0)
  await assert.rejects(call('transactions?merchant='+b),{status:403})
  await assert.rejects(call('accounts'),{status:403})
  await assert.rejects(call('access-audit'),{status:403})
  await assert.rejects(call('verification'),{status:403})
  cookie=root
  sql.prepare('INSERT INTO sessions VALUES(?,?,?),(?,?,?)').run('A',a,Date.now()+60000,'B',b,Date.now()+60000)
  await assert.rejects(call('merchant-status',{...hold,reason:''}),{status:400})
  await assert.rejects(call('merchant-status',{...hold,merchant:'unknown'}),{status:404})
  await call('merchant-status',hold)
  assert.equal(admin.frozen(a),true)
  assert.equal(admin.frozen(b),false)
  assert.ok((await read('merchants')).find(r=>r.id===a).frozenAt)
  assert.equal((await read('transactions')).items.length,3)
  assert.deepEqual(sql.prepare('SELECT id FROM sessions').all().map(r=>r.id),['B'])
  await assert.rejects(call('merchant-status',hold),{status:409})
  cookie=session
  await assert.rejects(call('me'),{status:401})
  cookie=root
  await call('merchant-status',{...hold,action:'unfreeze',reason:'Selesai ditinjau'})
  assert.equal(admin.frozen(a),false)
  assert.equal(sql.prepare("SELECT id FROM sessions WHERE id='A'").get(),undefined)
  const events=await read('merchant-status')
  assert.deepEqual(events.map(e=>e.action),['unfreeze','freeze'])
  assert.equal(events[1].actor,owner)
  assert.equal(events[1].reason,hold.reason)
  await call('accounts',{action:'remove',email:staff.email})
  await call('accounts',staff)
  const audit=await read('access-audit?merchant='+a+'&email=STAFF%40example.com')
  assert.deepEqual(audit.items.map(event=>event.action),['add','remove','add'])
  assert(audit.items.every(event=>event.actor===owner&&event.merchant===a&&event.target===staff.email&&event.at>0))
  assert.deepEqual((await read('access-audit?merchant='+b)).items,[])
  assert.equal((await read('access-audit?offset=1&merchant='+a+'&email=staff%40example.com')).items.length,2)
  cookie=session
  await assert.rejects(call('me'),{status:401})
  cookie=root
  await call('logout',{})
  await assert.rejects(call('me'),{status:401})
})

test('Service reviews require the current revision, preserve scope and do not enable a financial product',async t=>{
  const {world,body}=await import('./world.js')
  const config={Bank:{ID:'https://partner.example/onboard'}}
  const {shop,sql,gateway}=await world(t,{SERVICE_PARTNERS:config})
  const one=shop('merchantA','Company A','kaspa:one'),two=shop('merchantB','Company B','kaspa:two')
  const route='/api/business/services'
  const merchant=async input=>body(await one(route,input))
  const application={name:'Alpha',service:'Bank',country:'ID'}
  const {id}=await merchant({...application,status:'approved',destination:'https://wrong.example'})
  const review=(revision,status,extra={})=>gateway.admin.applications(null,{id,revision,status,...extra},'owner@example.com')
  assert.equal((await merchant())[0].status,'pending')
  assert.equal((await one(route,application)).status,409)
  assert.equal((await two(route,{id,revision:0,action:'cancel'})).status,404)
  assert.throws(()=>review(0,'approved'),{status:409})
  assert.throws(()=>review(0,'needs_info'),{status:400})
  review(0,'needs_info',{note:'Check business name'})
  assert.throws(()=>review(0,'review'),{status:409})
  await merchant({action:'resubmit',id,revision:1,name:'Alpha Ltd',service:'KYB',country:'ID',note:'Legal name corrected'})
  const [updated]=await merchant()
  assert.equal(updated.service,'Bank')
  assert.equal(updated.name,'Alpha Ltd')
  assert.equal(updated.history[1].note,'Check business name')
  assert.equal(updated.revision,2)
  review(2,'waiting')
  for(const url of ['http://partner.example','https://unsafe@partner.example','javascript:void(1)','https://partner.example/?token=abc']){
    config.Bank.ID=url
    assert.throws(()=>review(3,'referral',{provider:'partner.example'}),{status:409})
  }
  config.Bank.ID='https://partner.example/onboard'
  review(3,'referral',{provider:'partner.example'})
  assert.equal((await merchant())[0].partner.url,config.Bank.ID)
  delete config.Bank.ID
  assert.equal((await merchant())[0].partner,undefined)
  assert.equal((await one(route,{id,action:'cancel',revision:1})).status,409)
  await merchant({id,action:'cancel',revision:4})
  assert.throws(()=>review(5,'review'),{status:409})
  assert.equal(sql.prepare('SELECT count(*) n FROM admin_events WHERE target=?').get(id).n,3)
  const {id:next}=await merchant(application)
  assert.notEqual(next,id)
  sql.exec("INSERT INTO merchant_freezes VALUES('merchantA',123,'review')")
  assert.throws(()=>gateway.admin.applications(null,{id:next,status:'review',revision:0},'owner@example.com'),{status:423})
})

import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {world,body} from './world.js'
import {consentVersion} from '../verification-spec.js'

const url='/api/business/verification',queue='/api/admin/verification'
const kyc={action:'submit',service:'KYC',name:'Sari',country:'ID',nationality:'SG',purpose:'goods',document:'passport',consent:consentVersion,declaration:true}
const kyb={action:'submit',service:'KYB',name:'PT Alpha',country:'ID',entity:'company',sector:'technology',role:'director',ownership:'multiple',consent:consentVersion,declaration:true}
async function fixture(t){
  const email='owner@example.org',config={KYB:{ID:'https://business.example/start'}}
  const {shop,call,sql}=await world(t,{ADMIN_OWNER_EMAIL:email,SERVICE_PARTNERS:config})
  const a=shop('a','Store A','kaspa:a'),b=shop('b','Store B','kaspa:b')
  const token='a'.repeat(64)
  sql.prepare('INSERT INTO admin_sessions VALUES(?,?,?)').run(createHash('sha256').update(token).digest('hex'),email,Date.now()+3600000)
  const admin=(data,path=queue)=>call('merchant',{cookie:'__Host-drack-admin='+token},path,data)
  const apply=async data=>body(await a(url,data))
  return {a,b,call,apply,admin,sql,config}
}

test('Verification access is limited to the merchant session and platform owner',async t=>{
  const {a,b,apply,call,admin,sql}=await fixture(t)
  assert.equal((await call('merchant',{},url)).status,401)
  assert.equal((await call('pay',{},url)).status,404)
  assert.equal((await a(queue)).status,401)
  assert.equal((await admin(null,url)).status,401)
  assert.equal((await a(url,kyc,{Origin:'https://other.example'})).status,403)
  for(const service of ['KYC','KYB']){
    assert.equal((await a('/api/business/services',{service,name:'abc',country:'ID'})).status,400)
  }
  const {id}=await apply(kyc)
  assert.equal((await a(url,kyc)).status,409)
  assert.deepEqual(await body(await b(url)),[])
  assert.deepEqual(await body(await a('/api/business/services')),[])
  assert.deepEqual(await body(await admin(null,'/api/admin/applications')),[])
  const change={id,revision:0,action:'cancel'}
  assert.equal((await b(url,change)).status,404)
  assert.equal((await a('/api/business/services',change)).status,404)
  assert.equal((await admin({...change,status:'waiting'},'/api/admin/applications')).status,404)
  assert.equal((await a(url,{id,revision:0,status:'ready'})).status,409)
  sql.exec("INSERT INTO merchant_freezes VALUES('a',123,'hold')")
  assert.equal((await admin({id,revision:0,status:'review'})).status,423)
  const index=(await body(await admin()))[0]
  assert.equal(index.profile,undefined)
  assert.equal(index.history,undefined)
  const detailed=await body(await admin(null,queue+'?id='+id))
  assert.equal(detailed.frozen,true)
  assert.equal(detailed.profile.name,'Sari')
  assert.equal(sql.prepare("SELECT count(*) n FROM admin_events WHERE action='identity-view' AND target=?").get(id).n,1)
})

test('Only specified profile fields are accepted and an explicit current declaration is required',async t=>{
  const {a,apply}=await fixture(t)
  for(const bad of [{consent:null},{consent:'old'},{declaration:false},{declaration:'true'},{name:'   '},{name:'001234567890'},
    {name:'Example\u202e Admin'},{name:'https://example.com'},{document:'photo'},{nationality:'ZZ'},{country:'AA'},
    {passportNumber:'test'},{status:'verified'},{profile:{}},{purpose:'constructor'},{document:'__proto__'}]){
    assert.equal((await a(url,{...kyc,...bad})).status,400,JSON.stringify(bad))
  }
  for(const bad of [{sector:''},{role:'unlisted'},{ownership:undefined},{entity:'other-test'},{name:'Company 123456789'}]){
    assert.equal((await a(url,{...kyb,...bad})).status,400)
  }
  assert.deepEqual(await apply(),[])
  await apply({...kyc,name:'王莉'})
  await apply(kyb)
  assert.equal((await apply()).length,2)
})

test('An owner can request a specific correction, review, and only refer to a configured partner',async t=>{
  const {a,admin,apply,config,sql}=await fixture(t)
  const {id}=await apply(kyb)
  const change=(revision,status,extra={})=>admin({id,revision,status,...extra})
  assert.equal((await change(0,'ready',{checked:true})).status,409)
  await body(await change(0,'review'))
  assert.equal((await change(1,'verified')).status,409)
  assert.equal((await change(1,'needs_info',{reason:'document'})).status,400)
  await body(await change(1,'needs_info',{reason:'ownership'}))
  assert.equal((await body(await a('/api/business/attention'))).verification,1)
  const edit={...kyb,id,revision:2,action:'resubmit',ownership:'sole'}
  assert.equal((await a(url,{...edit,service:'KYC'})).status,400)
  assert.equal((await a(url,{...edit,revision:1})).status,409)
  await apply(edit)
  assert.equal((await body(await a('/api/business/attention'))).verification,0)
  await body(await change(3,'review'))
  assert.equal((await change(4,'ready')).status,400)
  await body(await change(4,'ready',{checked:true}))
  assert.equal((await change(5,'referral',{provider:'bad.example'})).status,409)
  const [row]=await apply()
  assert.equal(row.profile.ownership,'sole')
  assert.equal(row.status,'ready')
  assert.equal(row.partner,undefined)
  assert.equal(row.history[2].reason,'ownership')
  await body(await change(5,'referral',{provider:'business.example'}))
  assert.equal((await apply())[0].partner.url,config.KYB.ID)
  delete config.KYB.ID
  assert.equal((await apply())[0].partner,undefined)
  await apply({action:'cancel',id,revision:6})
  assert.equal((await change(7,'review')).status,409)
  const stored=sql.prepare('SELECT data FROM business WHERE id=?').get(id).data
  assert.doesNotMatch(stored,/PT Alpha|profile|business.example|director/)
  assert.equal(sql.prepare('SELECT count(*) n FROM admin_events WHERE target=?').get(id).n,5)
  assert.notEqual((await apply(kyb)).id,id)
})

test('Legacy KYB requests require completion and rejected cases keep the reason without the submitted profile',async t=>{
  const {sql,apply,admin,a}=await fixture(t)
  sql.prepare("INSERT INTO business VALUES('old','a','services',?,?)").run(Date.now(),
    JSON.stringify({service:'KYB',name:'PT Lama',country:'ID',status:'waiting'}))
  const [old]=await apply()
  assert.equal(old.legacy,true)
  assert.equal(old.profile.name,'PT Lama')
  assert.equal((await body(await a('/api/business/attention'))).verification,1)
  assert.equal((await a(url,kyb)).status,409)
  await apply({...kyb,action:'resubmit',id:old.id,revision:0})
  await body(await admin({id:old.id,revision:1,status:'review'}))
  assert.equal((await admin({id:old.id,revision:2,status:'rejected'})).status,400)
  await body(await admin({id:old.id,revision:2,status:'rejected',reason:'duplicate'}))
  const [result]=await apply()
  assert.equal(result.history.at(-1).reason,'duplicate')
  assert.equal(result.profile,undefined)
  assert.equal(result.status,'rejected')
})

test('Corrections accept multiple distinct fields from this form only and history omits previous values',async t=>{
  const {apply,a,admin,sql}=await fixture(t)
  const {id}=await apply(kyc)
  await body(await admin({id,revision:0,status:'review'}))
  const request=reasons=>admin({id,revision:1,status:'needs_info',reasons})
  for(const reasons of [[],['name','name'],['name','role'],['document',null],'name',{},['__proto__']]){
    assert.equal((await request(reasons)).status,400)
  }
  await body(await request(['document','country']))
  const [row]=await apply()
  assert.deepEqual(row.history.at(-1).reasons,['document','country'])
  assert.equal(row.history.at(-1).reason,'document')
  assert.equal((await a(url,{id,revision:2,action:'acknowledge'})).status,409)
  const counts=await body(await a('/api/business/attention'))
  assert.equal(counts.verification,1)
  assert.equal(counts.verificationUpdates,0)
  await apply({...kyc,id,revision:2,action:'resubmit',name:'Rini',country:'SG',document:'national'})
  const details=await body(await admin(null,queue+'?id='+id))
  assert.deepEqual(details.history.at(-1).changed,['name','country','document'])
  assert.equal(details.profile.name,'Rini')
  assert.doesNotMatch(sql.prepare('SELECT data FROM business WHERE id=?').get(id).data,/Sari|passport/)
  await body(await admin({id,revision:3,status:'review'}))
  await body(await admin({id,revision:4,status:'needs_info',reason:'name'}))
  await apply({...kyc,id,revision:5,action:'resubmit',name:'Rini',country:'SG',document:'national'})
  assert.deepEqual((await apply())[0].history.at(-1).changed,[])
})

test('Notifications are per merchant and per application revision, even after a rejection',async t=>{
  const {a,b,admin,apply}=await fixture(t)
  const {id}=await apply(kyb)
  const updates=async shop=>(await body(await shop('/api/business/attention'))).verificationUpdates
  const seen=revision=>({action:'acknowledge',id,revision})
  const change=(revision,status,extra={})=>admin({id,revision,status,...extra})
  assert.equal(await updates(a),0)
  await body(await change(0,'review'))
  assert.equal(await updates(a),1)
  assert.equal(await updates(b),0)
  assert.equal((await b(url,seen(1))).status,404)
  assert.equal((await apply())[0].unread,true)
  assert.equal((await body(await admin(null,queue+'?id='+id))).unread,undefined)
  await body(await change(1,'ready',{checked:true}))
  assert.equal((await a(url,seen(1))).status,409)
  assert.equal(await updates(a),1)
  const [before]=await apply()
  await apply(seen(2))
  await apply(seen(2))
  delete before.unread
  assert.deepEqual((await apply())[0],before)
  assert.equal(await updates(a),0)
  await body(await change(2,'review'))
  await body(await change(3,'rejected',{reason:'duplicate'}))
  assert.equal(await updates(a),1)
  assert.equal((await apply())[0].profile,undefined)
  await apply(seen(4))
  assert.equal(await updates(a),0)
  assert.equal((await apply())[0].status,'rejected')
})

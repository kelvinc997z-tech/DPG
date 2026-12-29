import {payouts} from './payouts.js'
import {catalog} from './catalog.js'
import {randomBytes,createHash,createHmac} from 'node:crypto'
const rand=()=>randomBytes(24).toString('hex')
const digest=s=>createHash('sha256').update(s).digest('hex')
const day=86400000
const allowed=['customers','products','subscriptions','refunds','services']
export function commerce(db,check,admin,lookup){
  const get=(sql,...p)=>db.prepare(sql).get(...p),all=(sql,...p)=>db.prepare(sql).all(...p)
  db.exec('CREATE TABLE IF NOT EXISTS business(id TEXT PRIMARY KEY,merchant TEXT,kind TEXT,created INTEGER,data TEXT)')
  db.exec('CREATE INDEX IF NOT EXISTS by_shop ON business(merchant,kind,created)')
  db.exec('CREATE TABLE IF NOT EXISTS developer(id TEXT PRIMARY KEY,merchant TEXT,name TEXT,scope TEXT,digest TEXT UNIQUE,created INTEGER)')
  db.exec('CREATE TABLE IF NOT EXISTS hooks(merchant TEXT PRIMARY KEY,url TEXT,secret TEXT)')
  db.exec('CREATE TABLE IF NOT EXISTS deliveries(id TEXT PRIMARY KEY,merchant TEXT,invoice TEXT,state TEXT,body TEXT,attempts INTEGER,due INTEGER,code INTEGER,UNIQUE(merchant,invoice,state))')
  db.exec('CREATE INDEX IF NOT EXISTS retry_time ON deliveries(due)')
  db.exec('CREATE TABLE IF NOT EXISTS test_orders(merchant TEXT,request TEXT,id TEXT,created INTEGER,data TEXT,PRIMARY KEY(merchant,request))')
  function sandbox(m,req,path,d){
    const now=Date.now()
    db.exec('DELETE FROM test_orders WHERE created<?',now-day)
    if(path==='/api/invoices'&&d){
      const key=req.headers.get('Idempotency-Key'),{units,token,orderRef}=d
      check(key&&/^[a-zA-Z0-9_-]{8,80}$/.test(key)&&typeof orderRef==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(orderRef),400,'Invalid order')
      check(typeof units==='string'&&(token==='KAS'?/^[1-9]\d{0,11}$/:token==='USDT'?/^[1-9]\d{0,23}$/:null)?.test(units),400,'Invalid amount')
      const data=JSON.stringify({units,token,orderRef})
      const prior=get('SELECT * FROM test_orders WHERE merchant=? AND request=?',m,key)
      check(!prior||prior.data===data,409,'Idempotency conflict')
      if(!prior){
        check(get('SELECT count(*) n FROM test_orders WHERE merchant=?',m).n<100,429,'Test limit')
        db.exec('INSERT INTO test_orders VALUES(?,?,?,?,?)',m,key,'test_'+rand(),now,data)
      }
      return mock(get('SELECT * FROM test_orders WHERE merchant=? AND request=?',m,key))
    }
    check(!d&&path==='/api/invoices',403,'Sandbox only')
    return all('SELECT * FROM test_orders WHERE merchant=? ORDER BY created DESC',m).map(mock)
    function mock(r){return {...JSON.parse(r.data),id:r.id,created:r.created,status:'pending',test:true}}
  }
  db.exec('CREATE TABLE IF NOT EXISTS portals(customer TEXT PRIMARY KEY REFERENCES business(id) ON DELETE CASCADE,token TEXT UNIQUE,expires INTEGER,items TEXT)')
  function portal(token){
    check(typeof token==='string'&&/^[a-f0-9]{48}$/.test(token),404,'Not found')
    const link=get('SELECT b.merchant,p.items,p.expires FROM portals p JOIN business b ON p.customer=b.id WHERE p.token=? AND p.expires>?',digest(token),Date.now())
    check(link,404,'Not found')
    const items=JSON.parse(link.items).map(id=>lookup(link.merchant,id)).filter(Boolean).map(({id,orderRef,units,token,status,created})=>({id,orderRef,units,token,status,created}))
    return {merchant:link.merchant,items,expires:link.expires}
  }
  const store=catalog(db,check,admin?.frozen)
  const read=(merchant,kind,id)=>JSON.parse(get('SELECT data FROM business WHERE merchant=? AND kind=? AND id=?',merchant,kind,id)?.data||'null')
  const rows=(merchant,kind)=>all('SELECT id,created,data FROM business WHERE merchant=? AND kind=? ORDER BY created DESC',merchant,kind).map(({data,...r})=>({...r,...JSON.parse(data)}))
  // Bind webhook enrollment to a DNS proof before sending any order details.
  const proof=m=>'drack-pay='+digest('webhook:'+m)
  async function subscribe(m,url){
    let u
    try{u=new URL(url)}catch{}
    check(u?.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&/^[a-z0-9.-]+\.[a-z]{2,}$/.test(u.hostname)&&!/(^|\.)(localhost|local|internal|drackpay\.online)$/.test(u.hostname)&&u.href.length<300,400,'Invalid webhook URL')
    let records
    try{
      const result=await fetch('https://cloudflare-dns.com/dns-query?type=TXT&name=_drackpay.'+u.hostname,{headers:{Accept:'application/dns-json'},redirect:'manual',signal:AbortSignal.timeout(5000)})
      if(result.ok)records=(await result.json()).Answer
    }catch{}
    check(!admin?.frozen?.(m),423,'Merchant frozen')
    check(records?.some(r=>r.type===16&&r.data==='"'+proof(m)+'"'),409,'Webhook domain not verified')
    check(!get('SELECT 1 FROM hooks WHERE merchant=?',m),409,'Disconnect existing webhook')
    const secret=rand()
    db.exec('INSERT INTO hooks VALUES(?,?,?)',m,u.href,secret)
    return {secret}
  }
  function route(m,kind,d,actor){
    if(kind==='payouts')return payouts(db,check,m,d)
    const now=Date.now()
    if(kind==='orders')return store.manage(m,d)
    if(kind==='team')return admin.team(m,d,actor)
    if(kind==='developers'){
      if(!d)return {proof:proof(m),keys:all('SELECT id,name,scope,created FROM developer WHERE merchant=?',m),url:get('SELECT url FROM hooks WHERE merchant=?',m)?.url,
        logs:all('SELECT id,invoice,state,code,attempts,due FROM deliveries WHERE merchant=? ORDER BY rowid DESC LIMIT 50',m)}
      if(d.action==='retry'){
        db.exec('UPDATE deliveries SET due=?,attempts=0 WHERE merchant=? AND id=? AND due IS NULL AND code NOT BETWEEN 200 AND 299',now,m,d.id)
        return {}
      }
      if(d.action==='disconnect'){
        db.exec('DELETE FROM hooks WHERE merchant=?',m)
        db.exec('DELETE FROM deliveries WHERE merchant=?',m)
        return {}
      }
      if(d.action==='hook')return subscribe(m,d.url)
      if(d.action==='remove'){db.exec('DELETE FROM developer WHERE merchant=? AND id=?',m,d.id);return {}}
      check(['read','write','test'].includes(d.scope)&&typeof d.name==='string'&&d.name.trim()&&d.name.length<=64,400,'Invalid key')
      check(get('SELECT count(*) n FROM developer WHERE merchant=?',m).n<10,409,'Key limit reached')
      const secret=(d.scope==='test'?'dp_test_':'dp_live_')+rand()
      db.exec('INSERT INTO developer VALUES(?,?,?,?,?,?)',rand(),m,d.name,d.scope,digest(secret),now)
      return {secret}
    }
    check(allowed.includes(kind),404,'Not found')
    if(!d&&kind==='customers'){
      const active=new Map(all('SELECT customer,expires FROM portals p JOIN business b ON b.id=p.customer WHERE b.merchant=? AND expires>?',m,now).map(r=>[r.customer,r.expires]))
      return rows(m,kind).map(c=>({...c,expires:active.get(c.id),snapshot:digest(JSON.stringify(c.invoices||[]))}))
    }
    if(!d&&kind==='subscriptions')return rows(m,kind).map(s=>({...s,lastStatus:s.last?lookup(m,s.last)?.status:null}))
    if(!d)return rows(m,kind)
    if(kind==='customers'&&['portal','revoke'].includes(d.action)){
      const c=read(m,kind,d.id)
      check(c?.invoices?.length,404,'Not found')
      if(d.action==='revoke'){
        db.exec('DELETE FROM portals WHERE customer=?',d.id)
        return {}
      }
      check(digest(JSON.stringify(c.invoices))===d.snapshot,409,'Refresh customer invoices')
      const key=rand()
      db.exec('INSERT OR REPLACE INTO portals VALUES(?,?,?,?)',d.id,digest(key),now+day,JSON.stringify(c.invoices))
      return {url:'https://pay.drackpay.online/portal#'+key}
    }
    if(kind==='customers'&&['link','unlink'].includes(d.action)){
      const c=read(m,kind,d.id),r=lookup(m,d.invoice)
      check(c&&r,404,'Not found')
      const ids=new Set(c.invoices||[])
      if(d.action==='unlink'){
        ids.delete(r.id)
        db.exec('DELETE FROM portals WHERE customer=?',d.id)
      }else{
        check(!rows(m,kind).some(a=>a.id!==c.id&&a.invoices?.includes(r.id)),409,'Invoice already linked')
        ids.add(r.id)
      }
      check(ids.size<=100,409,'Record limit reached')
      db.exec('UPDATE business SET data=? WHERE merchant=? AND id=?',JSON.stringify({...c,invoices:[...ids]}),m,d.id)
      return {}
    }
    const old=d.id&&read(m,kind,d.id)
    const update=fields=>{db.exec('UPDATE business SET data=? WHERE merchant=? AND id=?',JSON.stringify({...old,...fields}),m,d.id);return {}}
    if(d.action==='remove'){
      check(old&&['customers','products','subscriptions'].includes(kind),400,'Invalid record')
      if(kind==='customers')check(!rows(m,'subscriptions').some(s=>s.customer===d.id),409,'Remove subscription first')
      if(kind==='products')db.exec("UPDATE product_orders SET state='declined' WHERE merchant=? AND product=? AND state='pending'",m,d.id)
      db.exec('DELETE FROM business WHERE merchant=? AND id=?',m,d.id)
      return {}
    }
    if(kind==='subscriptions'&&d.action==='pause'){
      check(old&&typeof d.paused==='boolean',400,'Invalid schedule')
      return update({paused:d.paused})
    }
    if(d.action==='advance'){
      check(kind==='subscriptions'&&old&&!old.paused&&old.next===d.next,409,'Schedule changed')
      const invoice=lookup(m,d.invoice)
      check(invoice&&invoice.token===old.token&&invoice.units===old.units&&invoice.orderRef===reference(d.id,old.next),409,'Invoice mismatch')
      return update({next:old.next+old.days*day,last:d.invoice})
    }
    if(d.action==='approve'||d.action==='reject'||d.action==='record'){
      check(kind==='refunds'&&old,404,'Not found')
      if(d.action==='record'){
        check(old.status==='approved'&&typeof d.tx==='string'&&(old.token==='KAS'?/^[a-f0-9]{64}$/i:/^0x[a-f0-9]{64}$/i).test(d.tx),400,'Invalid TX ID')
        const tx=d.tx.toLowerCase(),r=lookup(m,old.invoice)
        check(r&&r.tx?.toLowerCase()!==tx&&!r.payments?.some(p=>p.tx.toLowerCase()===tx)&&!rows(m,kind).some(r=>r.tx===tx),409,'Duplicate transaction')
        return update({tx,status:'recorded'})
      }
      check(old.status==='pending'||(d.action==='reject'&&old.status==='approved'),409,'Status changed')
      return update({status:d.action==='approve'?'approved':'rejected'})
    }
    check(get('SELECT count(*) n FROM business WHERE merchant=? AND kind=?',m,kind).n<1000,409,'Record limit reached')
    const text=(s,n=80)=>{check(typeof s==='string'&&s.trim()&&s.length<=n,400,'Invalid field');return s.trim()}
    let value={}
    if(kind==='customers'){
      const email=text(d.email,254).toLowerCase()
      check(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)&&!rows(m,kind).some(c=>c.email===email),400,'Invalid or duplicate email')
      value={name:text(d.name),email}
    }else if(kind==='services'){
      check(['KYB','Card','Bank','Advance','CrossBorder','Automatic','Batch','FiatSell'].includes(d.service)&&/^[A-Z]{2}$/.test(d.country)&&!rows(m,kind).some(r=>r.service===d.service&&r.status!=='rejected'),409,'Check service and country')
      value={name:text(d.name),country:d.country,service:d.service,status:'pending'}
    }else{
      let token=d.token
      if(kind==='refunds'){
        const r=lookup(m,d.invoice)
        check(r?.status==='paid',409,'Paid invoice required')
        token=r.token
        const reserved=rows(m,kind).filter(a=>a.invoice===r.id&&a.status!=='rejected').reduce((n,a)=>n+BigInt(a.units),0n)
        check(/^\d{1,24}$/.test(d.units)&&reserved+BigInt(d.units)<= (r.payments?r.payments.filter(p=>p.status==='confirmed').reduce((n,p)=>n+BigInt(p.amount),0n):BigInt(r.units)),409,'Refund exceeds payment')
        value={invoice:r.id,orderRef:r.orderRef,name:text(d.name),status:'pending'}
      }
      check(typeof d.units==='string'&&(token==='KAS'?/^[1-9]\d{0,11}$/:token==='USDT'?/^[1-9]\d{0,23}$/:null)?.test(d.units),400,'Invalid amount')
      if(kind==='products')value.name=text(d.name)
      if(kind==='subscriptions'){
        check(read(m,'customers',d.customer)&&[7,30,90,365].includes(d.days)&&Number.isSafeInteger(d.next)&&d.next>now-2*day&&d.next<now+3660*day,400,'Invalid schedule')
        value={customer:d.customer,days:d.days,next:d.next}
      }
      Object.assign(value,{token,units:d.units})
    }
    const id=rand()
    db.exec('INSERT INTO business VALUES(?,?,?,?,?)',id,m,kind,now,JSON.stringify(value))
    return {id}
  }
  function emit(m,r){
    if(!get('SELECT 1 FROM hooks WHERE merchant=?',m))return
    const id=rand(),at=Date.now()
    const body=JSON.stringify({id,at,invoice:r.id,orderRef:r.orderRef,token:r.token,units:r.units,status:r.status})
    db.exec('INSERT OR IGNORE INTO deliveries VALUES(?,?,?,?,?,0,?,NULL)',id,m,r.id,r.status,body,at)
  }
  async function flush(){
    const events=all('SELECT d.*,h.url,h.secret FROM deliveries d JOIN hooks h USING(merchant) WHERE due<=? ORDER BY due LIMIT 5',Date.now())
    await Promise.all(events.map(async e=>{
      const time=String(Date.now()),signature=createHmac('sha256',e.secret).update(time+'.'+e.body).digest('hex')
      let code=0
      try{
        const response=await fetch(e.url,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(5000),body:e.body,
          headers:{'Content-Type':'application/json','Drack-Timestamp':time,'Drack-Signature':signature}})
        code=response.status
        await response.body?.cancel()
      }catch{}
      const due=(code>=200&&code<300)||e.attempts>=4?null:Date.now()+60000*4**e.attempts
      db.exec('UPDATE deliveries SET attempts=attempts+1,code=?,due=? WHERE id=?',code,due,e.id)
    }))
  }
  // When the next delivery is due, or null.
  const next=()=>get('SELECT due FROM deliveries WHERE due IS NOT NULL ORDER BY due LIMIT 1')?.due??null
  function issued(m,r,source){
    if(!source)return
    const sub=read(m,'subscriptions',source)
    check(sub&&!sub.paused&&sub.next<Date.now()+day&&reference(source,sub.next)===r.orderRef,409,'Schedule changed')
    route(m,'customers',{action:'link',id:sub.customer,invoice:r.id})
    route(m,'subscriptions',{action:'advance',id:source,next:sub.next,invoice:r.id})
  }
  return {issued,checkout:store.checkout,route,emit,flush,next,sandbox,portal,key:s=>get('SELECT merchant,scope FROM developer WHERE digest=?',digest(s))}
}
function reference(id,next){return 'SUB-'+id.slice(0,16)+'-'+next}

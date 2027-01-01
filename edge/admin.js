import {verification} from './verification.js'
import {applications} from './services.js'
import {createHash,randomBytes} from 'node:crypto'

const hash=value=>createHash('sha256').update(value).digest('hex')
const defaultOwner='71367519a292598bccb2160dfe36c1f17b75e9bd4e132575c26448532bdc4a57'
const ttl=12*3600
const cookie=(value,seconds)=>({'Set-Cookie':'__Host-drack-admin='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+seconds})
const normalize=value=>typeof value==='string'?value.trim().toLowerCase():''
const emailPattern=/^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}$/

// One row per recorded transfer, including partial payments on older KAS invoices.
const history=`WITH invoices AS (
  SELECT id,recipient,orderRef FROM kas_invoices
  UNION ALL SELECT id,recipient,orderRef FROM kas_orders
), transfers AS (
  SELECT w.owner merchant,i.id,i.orderRef,coalesce((SELECT treasury FROM kas_settlements WHERE invoice=i.id),i.recipient) recipient,'KAS' token,p.tx,p.amount units,p.seen at,
    CASE WHEN p.confirmedAt IS NOT NULL THEN 'confirmed' ELSE 'confirming' END status
  FROM kas_payments p JOIN invoices i ON i.id=p.invoice JOIN wallets w ON w.recipient=i.recipient
  WHERE p.confirmedAt IS NOT NULL OR p.score IS NOT NULL
  UNION ALL
  SELECT merchant,id,orderRef,recipient,'USDT',tx,units,paidAt,'confirmed' FROM bsc_invoices WHERE paidAt IS NOT NULL
)`
export function administration(db,env,mail,check,json,qris,ledger){
  const get=(sql,...args)=>db.prepare(sql).get(...args)
  const all=(sql,...args)=>db.prepare(sql).all(...args)
  const run=(sql,...args)=>db.prepare(sql).run(...args)
  db.exec('CREATE TABLE IF NOT EXISTS admin_access(email TEXT PRIMARY KEY,merchant TEXT REFERENCES merchants(id),created INTEGER NOT NULL)')
  db.exec('CREATE TABLE IF NOT EXISTS admin_sessions(id TEXT PRIMARY KEY,email TEXT NOT NULL,expires INTEGER NOT NULL)')
  db.exec('CREATE TABLE IF NOT EXISTS admin_events(actor TEXT,target TEXT,action TEXT,merchant TEXT,at INTEGER)')
  db.exec('CREATE TABLE IF NOT EXISTS swap_invites(id TEXT PRIMARY KEY,digest TEXT UNIQUE,country TEXT,expires INTEGER)')
  db.exec('CREATE TABLE IF NOT EXISTS merchant_freezes(merchant TEXT PRIMARY KEY REFERENCES merchants(id),at INTEGER NOT NULL,reason TEXT NOT NULL)')
  const frozen=id=>!!get('SELECT 1 FROM merchant_freezes WHERE merchant=?',id)
  const owner=env.ADMIN_OWNER_SHA256??(env.ADMIN_OWNER_EMAIL?hash(normalize(env.ADMIN_OWNER_EMAIL)):defaultOwner)
  function access(email){
    if(hash(email)===owner)return {role:'owner',email,merchant:null}
    const entry=get('SELECT merchant FROM admin_access WHERE email=?',email)
    if(entry?.merchant&&frozen(entry.merchant))return
    if(entry)return {role:entry.merchant?'staff':'viewer',email,merchant:entry.merchant}
  }
  function clear(email){
    run('DELETE FROM admin_sessions WHERE email=?',email)
    run("DELETE FROM challenges WHERE email=? AND scope='admin'",email)
  }
  const handler=async(req,data,limit,peer)=>{
    const {pathname,searchParams:params}=new URL(req.url)
    const path=pathname.slice('/api/admin/'.length),post=req.method==='POST'
    const sid=hash(req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-drack-admin=([a-f0-9]{64})(?:;|$)/)?.[1]||'')
    if(post&&path==='request'){
      limit('admin-send:'+peer,5,600000)
      const email=normalize(data.email)
      if(!access(email)){
        // Same answer as for a real account, including the pause between codes.
        limit('otp:'+email,1,60000)
        return json({challenge:randomBytes(24).toString('hex')})
      }
      return json(await mail.request({email},null,limit,true))
    }
    if(post&&path==='verify'){
      const email=mail.verify(data,null,true)
      const user=access(email)
      check(user,403,'Access denied')
      const token=randomBytes(32).toString('hex')
      run('DELETE FROM admin_sessions WHERE expires<=? OR id=?',Date.now(),sid)
      run('INSERT INTO admin_sessions VALUES(?,?,?)',hash(token),email,Date.now()+ttl*1000)
      return json(user,200,cookie(token,ttl))
    }
    if(post&&path==='logout'){
      run('DELETE FROM admin_sessions WHERE id=?',sid)
      return json({ok:true},200,cookie('',0))
    }
    const session=get('SELECT email FROM admin_sessions WHERE id=? AND expires>?',sid,Date.now())
    const user=session&&access(session.email)
    check(user,401,'Unauthorized')
    if(path==='settlements'){
      check(user.role==='owner',403,'Access denied')
      return json(await ledger.admin(user.email,data,params.get('before')))
    }
    if(path==='merchant-status'){
      check(user.role==='owner',403,'Access denied')
      if(!post)return json(all(`SELECT actor,merchant,at,target reason,action FROM admin_events
        WHERE action IN ('freeze','unfreeze') ORDER BY rowid DESC LIMIT 100`))
      const {merchant,action}=data
      const reason=typeof data.reason==='string'?data.reason.trim():''
      check(typeof merchant==='string'&&get('SELECT id FROM merchants WHERE id=?',merchant),404,'Unknown merchant')
      check(['freeze','unfreeze'].includes(action)&&reason.length>=3&&reason.length<=200,400,'Invalid status change')
      const freeze=action==='freeze',now=Date.now()
      db.transactionSync(()=>{
        check(frozen(merchant)!==freeze,409,'Merchant status changed')
        if(freeze)run('INSERT INTO merchant_freezes VALUES(?,?,?)',merchant,now,reason)
        else run('DELETE FROM merchant_freezes WHERE merchant=?',merchant)
        run('DELETE FROM sessions WHERE merchant=?',merchant)
        run("DELETE FROM challenges WHERE scope!='admin' AND email IN (SELECT email FROM identities WHERE merchant=?)",merchant)
        for(const staff of all('SELECT email FROM admin_access WHERE merchant=?',merchant))clear(staff.email)
        run('INSERT INTO admin_events VALUES(?,?,?,?,?)',user.email,reason,action,merchant,now)
      })
      return json({merchant,frozen:freeze})
    }
    if(path==='kas-buy'){
      check(user.role==='owner',403,'Access denied')
      if(post)limit('kas-buy:'+peer,12)
      return qris.purchases(user.email,post?data:null)
    }
    if(path==='swaps'){
      check(!post&&user.role==='owner',403,'Access denied')
      return json(all('SELECT provider,data,result,updated FROM swap_pilot_quotes WHERE claimed=1 ORDER BY rowid DESC LIMIT 100').map(r=>{
        const q=JSON.parse(r.data)
        return {provider:r.provider,amount:q.amount,network:q.route.id,status:JSON.parse(r.result||'null')?.status||'unknown',updated:r.updated}
      }))
    }
    if(path==='verification'){
      check(user.role==='owner',403,'Access denied')
      if(post)limit('verification:'+peer,30)
      return json(handler.verification(null,post?data:null,user.email,post?null:params.get('id')))
    }
    if(path==='applications'){
      check(user.role==='owner',403,'Access denied')
      if(post)limit('applications:'+peer,30)
      return json(handler.applications(null,post?data:null,user.email))
    }
    if(path==='pilot'){
      check(user.role==='owner',403,'Access denied')
      if(!post)return json(all('SELECT id,country,expires FROM swap_invites WHERE expires>? ORDER BY expires DESC',Date.now()))
      limit('pilot-admin:'+peer,12)
      if(data.action==='revoke'){
        check(typeof data.id==='string',400,'Invalid invitation')
        run('DELETE FROM swap_invites WHERE id=?',data.id)
        run('INSERT INTO admin_events VALUES(?,?,?,NULL,?)',user.email,data.id,'pilot-revoke',Date.now())
        return json({ok:true})
      }
      const country=String(data.country||'').trim().toUpperCase()
      check(data.action==='issue' && data.approved===true && /^[A-Z]{2}$/.test(country) &&
        !['XX','ZZ','EU','UN','AA','T1'].includes(country),400,'Invalid region')
      check(env.STEALTHEX_API_KEY,503,'Unavailable')
      const id=randomBytes(8).toString('hex'), code=randomBytes(32).toString('hex')
      run('INSERT INTO swap_invites VALUES(?,?,?,?)',id,hash(code),country,Date.now()+7*86400000)
      run('INSERT INTO admin_events VALUES(?,?,?,NULL,?)',user.email,id,'pilot-issue-'+country,Date.now())
      return json({id,code})
    }
    if(path==='accounts'){
      check(user.role==='owner',403,'Access denied')
      if(!post)return json(all(`SELECT a.email,a.created,a.merchant,m.name FROM admin_access a
        LEFT JOIN merchants m ON a.merchant=m.id ORDER BY a.created DESC`))
      const email=normalize(data.email)
      check(email.length<=254&&emailPattern.test(email)&&hash(email)!==owner,400,'Invalid email')
      const before=get('SELECT merchant FROM admin_access WHERE email=?',email)
      const remove=data.action==='remove'
      check(remove||data.action==='add',400,'Invalid operation')
      check(remove?before:!before,409,'Account conflict')
      const merchant=remove?before.merchant:data.merchant
      if(!remove)check((data.role==='viewer'&&merchant===null)||(data.role==='staff'&&typeof merchant==='string'&&get('SELECT id FROM merchants WHERE id=?',merchant)),400,'Invalid scope')
      db.transactionSync(()=>{
        clear(email)
        if(remove)run('DELETE FROM admin_access WHERE email=?',email)
        else run('INSERT INTO admin_access VALUES(?,?,?)',email,merchant,Date.now())
        run('INSERT INTO admin_events VALUES(?,?,?,?,?)',user.email,email,data.action,merchant,Date.now())
      })
      return json({ok:true})
    }
    check(!post,405,'Method not allowed')
    if(path==='me')return json(user)
    if(path==='access-audit'){
      check(user.role==='owner',403,'Access denied')
      const email=normalize(params.get('email')),merchant=params.get('merchant')||''
      const offset=Number(params.get('offset')||0)
      check((!email||(email.length<=254&&emailPattern.test(email)))&&merchant.length<=128&&Number.isSafeInteger(offset)&&offset>=0,400,'Invalid filter')
      const rows=all(`SELECT e.actor,e.target,e.action,e.merchant,e.at,m.name
        FROM admin_events e LEFT JOIN merchants m ON m.id=e.merchant
        WHERE e.action IN ('add','remove') AND (?='' OR e.target=?) AND (?='' OR e.merchant=?)
        ORDER BY e.at DESC,e.rowid DESC LIMIT 26 OFFSET ?`,email,email,merchant,merchant,offset)
      return json({items:rows.slice(0,25),more:rows.length>25})
    }
    if(path==='merchants'){
      return json(all(history+` SELECT m.id,m.name,i.email,count(t.tx) total,max(t.at) latest,f.at frozenAt
        FROM merchants m LEFT JOIN merchant_freezes f ON m.id=f.merchant LEFT JOIN identities i ON i.merchant=m.id LEFT JOIN transfers t ON t.merchant=m.id
        WHERE (? IS NULL OR m.id=?) GROUP BY m.id ORDER BY latest DESC,m.name,m.id`,user.merchant,user.merchant))
    }
    check(path==='transactions',404,'Not found')
    const merchant=params.get('merchant')||user.merchant,token=params.get('token')||'',q=(params.get('q')||'').trim().toLowerCase()
    const offset=Number(params.get('offset')||0)
    check(!user.merchant||merchant===user.merchant,403,'Access denied')
    check(Number.isSafeInteger(offset)&&offset>=0&&q.length<=128&&['','KAS','USDT'].includes(token),400,'Invalid filter')
    const rows=all(history+` SELECT t.*,m.name FROM transfers t JOIN merchants m ON m.id=t.merchant
      WHERE (? IS NULL OR t.merchant=?) AND (?='' OR t.token=?)
      AND (?='' OR instr(lower(t.tx),?) OR instr(lower(coalesce(t.orderRef,'')),?) OR instr(lower(m.name),?) OR instr(lower(t.id),?))
      ORDER BY t.at DESC,t.id,t.tx LIMIT 26 OFFSET ?`,merchant,merchant,token,token,q,q,q,q,q,offset)
    return json({items:rows.slice(0,25),more:rows.length>25})
  }

  handler.isOwner=email=>hash(normalize(email))===owner
  handler.frozen=frozen
  handler.verification=verification(db,check,env,frozen)
  handler.applications=applications(db,check,env,frozen)
  handler.team=(merchant,data,actor)=>{
    if(!data)return all('SELECT email,created FROM admin_access WHERE merchant=?',merchant)
    const email=normalize(data.email),remove=data.action==='remove'
    check(actor&&actor!==email&&email.length<=254&&emailPattern.test(email)&&hash(email)!==owner,400,'Invalid email')
    check(remove?access(email)?.merchant===merchant:!access(email),409,'Account conflict')
    db.transactionSync(()=>{
      clear(email)
      if(remove)run('DELETE FROM admin_access WHERE email=? AND merchant=?',email,merchant)
      else run('INSERT INTO admin_access VALUES(?,?,?)',email,merchant,Date.now())
      run('INSERT INTO admin_events VALUES(?,?,?,?,?)',actor,email,remove?'remove':'add',merchant,Date.now())
    })
    return {ok:true}
  }
  return handler
}

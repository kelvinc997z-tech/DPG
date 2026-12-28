import {emailAuth} from './email.js'
import {DurableObject} from 'cloudflare:workers'
import {randomBytes,createHash} from 'node:crypto'
import {Buffer} from 'node:buffer'
import {merchants} from '../merchants.js'
import {kaspaStore} from '../kaspa.js'
import {merchantReport} from '../report.js'
import files from './files.js'

const shop='merchant.drackpay.online',pay='pay.drackpay.online'
const shared=['/style.css','/assets/logo.png','/assets/Onest-var.woff2']
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Strict-Transport-Security':'max-age=31536000','X-Robots-Tag':'noindex, nofollow',
  'Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; form-action 'self'"}
const json=(body,status=200,extra={})=>Response.json(body,{status,headers:{...headers,...extra}})
const redirect=location=>new Response(null,{status:303,headers:{...headers,location}})
function asset(file){
  const type={js:'text/javascript',css:'text/css',html:'text/html',woff2:'font/woff2',png:'image/png'}[file.split('.').pop()]
  return new Response(Buffer.from(files[file],'base64'),{headers:{...headers,'Content-Type':type}})
}
function check(ok,status,message){
  if(!ok)throw Object.assign(Error(message),{status})
}
const invoice=/^\/api\/invoices\/(0x[a-f0-9]{64})(\/verify)?$/
export default {
  async fetch(req,env){
    const {hostname,pathname:path,protocol}=new URL(req.url)
    if(hostname!==shop&&hostname!==pay)return env.ASSETS.fetch(req)
    if(protocol!=='https:')return Response.redirect(req.url.replace(/^http:/,'https:'),308)
    const customer=hostname===pay
    if(req.method==='GET'||req.method==='HEAD'){
      if(shared.includes(path)||(customer?['/gateway.js']:['/dashboard.css','/dashboard.js','/login.js','/wallet.js']).includes(path))return asset(path.slice(1))
      if(customer&&(path==='/'||path==='/checkout'))return asset('gateway.html')
      if(!customer&&path==='/login')return asset('login.html')
      if(!customer&&path==='/api/registration')return json({enabled:!!env.RESEND_API_KEY,method:'email'})
    }
    if(customer&&!invoice.test(path))return json({error:'Not found'},404)
    if(!customer&&!['/','/dashboard'].includes(path)&&!path.startsWith('/api/'))return json({error:'Not found'},404)
    return env.GATEWAY.getByName('kaspa-mainnet').fetch(req)
  }
}

function database(storage){
  const exec=(sql,...args)=>storage.sql.exec(sql,...args)
  return {exec,transactionSync:fn=>storage.transactionSync(fn),
    prepare:sql=>({get:(...args)=>exec(sql,...args).next().value,
      all:(...args)=>exec(sql,...args).toArray(),run:(...args)=>exec(sql,...args)})}
}
const hash=s=>createHash('sha256').update(s).digest('hex')
const cookie=(value,age)=>({'Set-Cookie':'__Host-drack='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age})
export class Gateway extends DurableObject{
  constructor(ctx,env){
    super(ctx,env)
    const db=this.db=database(ctx.storage)
    db.exec('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, merchant TEXT, expires INTEGER)')
    db.exec('CREATE TABLE IF NOT EXISTS limits (id TEXT PRIMARY KEY, hits INTEGER, expires INTEGER)')
    db.exec('CREATE TABLE IF NOT EXISTS config (id INTEGER PRIMARY KEY, secret TEXT)')
    db.exec('INSERT OR IGNORE INTO config VALUES(1,?)',randomBytes(32).toString('hex'))
    const secret=db.prepare('SELECT secret FROM config WHERE id=1').get().secret
    this.accounts=merchants(db,[],check,secret)
    this.mail=emailAuth(db,secret,env)
    this.kas=kaspaStore(db,[],this.accounts.owner)
  }
  limit(id,max,ttl=60000){
    const now=Date.now()
    this.db.exec('DELETE FROM limits WHERE expires<=?',now)
    const row=this.db.prepare('INSERT INTO limits VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET hits=hits+1 RETURNING hits').get(hash(id),now+ttl)
    check(row.hits<=max,429,'Try again in one minute')
  }
  async fetch(req){
    try{return await this.route(req)}
    catch(e){return json({error:e.status?e.message:'Service unavailable'},e.status||503)}
  }
  async route(req){
    const {origin,hostname,pathname:path,search}=new URL(req.url)
    const {accounts,kas,db}=this,customer=hostname===pay,post=req.method==='POST'
    const peer=req.headers.get('CF-Connecting-IP')||'unknown'
    check(post||req.method==='GET'||req.method==='HEAD',405,'Method not allowed')
    let data
    if(post){
      check(req.headers.get('Origin')===origin||(!req.headers.has('Origin')&&(customer||req.headers.has('Authorization'))),403,'Invalid origin')
      check(req.headers.get('Content-Type')==='application/json',415,'Expected application/json')
      this.limit(peer+path.split('/')[2],30)
      const decoder=new TextDecoder()
      let text=''
      for await(const chunk of req.body||[]){
        text+=decoder.decode(chunk,{stream:true})
        check(text.length<=2048,413,'Too large')
      }
      try{data=JSON.parse(text+decoder.decode())}catch{}
      check(data&&typeof data==='object'&&!Array.isArray(data),400,'Invalid JSON')
    }
    const sid=hash(req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-drack=([a-f0-9]{64})(?:;|$)/)?.[1]||'')
    let id
    if(!customer){
      const login=id=>{
        const token=randomBytes(32).toString('hex')
        db.exec('DELETE FROM sessions WHERE id=? OR expires<=?',sid,Date.now())
        db.exec('INSERT INTO sessions VALUES(?,?,?)',hash(token),id,Date.now()+1800000)
        return json({ok:true},200,cookie(token,1800))
      }
      const sendCode=async merchant=>{
        this.limit('send:'+peer,5,600000)
        return json(await this.mail.request(data,merchant,this.limit.bind(this)))
      }
      if(post&&path==='/api/email/request')return sendCode()
      if(post&&path==='/api/email/verify'){
        const result=this.mail.verify(data)
        return result.merchant?login(result.merchant):json(result)
      }
      if(post&&path==='/api/register')return login(this.mail.enroll(data,accounts))
      if(post&&path==='/api/login'){
        id=accounts.identify(data.key)
        check(id,401,'Unauthorized')
        return login(id)
      }
      if(post&&path==='/api/logout'){
        db.exec('DELETE FROM sessions WHERE id=?',sid)
        return json({ok:true},200,cookie('',0))
      }
      id=req.headers.has('Authorization')?accounts.identify(req.headers.get('Authorization').match(/^Bearer (.+)$/)?.[1]):
        db.prepare('SELECT merchant FROM sessions WHERE id=? AND expires>?').get(sid,Date.now())?.merchant
      if(path==='/')return redirect(id?'/dashboard':'/login')
      if(path==='/dashboard')return id?asset('dashboard.html'):redirect('/login')
      check(id,401,'Unauthorized')
      const emailAccount=!!this.mail.emailFor(id)
      if(emailAccount&&post&&path==='/api/wallets/message')return sendCode(id)
      if(emailAccount&&post&&path==='/api/wallets'){
        this.mail.verify(data,id)
        return json(accounts.addAfterOtp(id,data.address))
      }
      if(post&&path==='/api/wallets/message')return json(accounts.challenge(id,data))
      if(post&&path==='/api/wallets')return json(accounts.add(id,data))
      const pool=accounts.addresses(id)
      if(!post&&path==='/api/methods')return json({emailAccount,shop:accounts.name(id),kaspa:true,stable:false,checkout:'https://'+pay,
        nextAddress:pool.find(a=>!db.prepare('SELECT 1 FROM kas_invoices WHERE recipient=?').get(a))||null})
      if(!post&&/^\/api\/report(?:\/|$)/.test(path))return json(merchantReport({db,kas,kaspa:pool,merchant:true})(path+search))
      if(path==='/api/invoices'){
        if(!post)return json(kas.list(100,pool))
        const rid=req.headers.get('Idempotency-Key'),{token,units,orderRef=null}=data
        check(rid&&/^[a-zA-Z0-9_-]{8,80}$/.test(rid),400,'Missing idempotency key')
        check(Object.keys(data).every(k=>['token','units','orderRef'].includes(k))&&token==='KAS'&&typeof units==='string'&&/^[1-9][0-9]{0,11}$/.test(units),400,'Expected KAS and integer units')
        check(orderRef===null||typeof orderRef==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(orderRef),400,'Invalid order reference')
        const row=await kas.create(id+':'+rid,units,orderRef,pool,req.headers.get('X-Expected-Recipient'))
        if(!await this.ctx.storage.getAlarm())await this.ctx.storage.setAlarm(Date.now()+20000)
        return json(row)
      }
    }
    const match=path.match(invoice),row=match&&kas.get(match[1])
    check(row&&(customer||accounts.owner(row.recipient)===id),404,'Invoice not found')
    check(post===!!match[2],405,'Method not allowed')
    if(post)this.limit(row.id,6)
    kas.watch(row.id)
    const result=post?await kas.verify(row,data.hash):kas.view(row)
    return json({...result,shop:accounts.name(accounts.owner(row.recipient))})
  }
  async alarm(){
    try{await this.kas.sweep()}
    finally{await this.ctx.storage.setAlarm(Date.now()+20000)}
  }
}

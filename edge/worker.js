import {commerce} from './commerce.js'
import {billing,billingRoute} from './recurring.js'
import {digital,goodsRoute} from './goods.js'
import {swapPilot,swapRoute} from './swap.js'
import {qrisRoute,qrisSandbox} from './qris.js'
import {administration} from './admin.js'
import {visitor} from './visitor.js'
import {emailAuth} from './email.js'
import {DurableObject} from 'cloudflare:workers'
import {randomBytes,createHash} from 'node:crypto'
import {Buffer} from 'node:buffer'
import {merchants} from '../merchants.js'
import {bscStore,validBscAddress} from '../bsc.js'
import {kaspaStore} from '../kaspa.js'
import {merchantReport} from '../report.js'
import files from './files.js'

const shop='merchant.drackpay.online',pay='pay.drackpay.online'
const shared=['/qr-lib.js','/invoice-qr.js','/qris-ui.js','/qris.css','/style.css','/assets/logo.png','/assets/Onest-var.woff2']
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
      if(shared.includes(path)||(customer?['/portal.js','/subscription.js','/goods-ui.js','/gateway.js','/swap-ui.js','/swap.css']:['/admin.js','/admin.css','/dashboard.css','/dashboard.js','/login.js','/wallet.js']).includes(path))return asset(path.slice(1))
      if(customer&&(path==='/'||path==='/checkout'))return asset('gateway.html')
      if(customer&&path==='/portal')return asset('portal.html')
      if(customer&&path==='/langganan')return asset('subscription.html')
      if(customer&&path==='/swap')return asset('swap-checkout.html')
      if(customer&&path==='/qris')return asset('qris-checkout.html')
      if(!customer&&path==='/admin')return asset('admin.html')
      if(!customer&&path==='/login'){
        if(req.headers.get('Cookie')?.includes('__Host-drack='))return env.GATEWAY.getByName('kaspa-mainnet').fetch(req)
        return asset('login.html')
      }
      if(!customer&&path==='/api/registration')return json({enabled:!!env.RESEND_API_KEY,method:'email'})
    }
    if(customer&&path!=='/api/portal'&&path!==billingRoute&&path!==goodsRoute&&!invoice.test(path)&&!qrisRoute.test(path)&&!swapRoute.test(path))return json({error:'Not found'},404)
    if(!customer&&!['/','/dashboard','/qris'].includes(path)&&!path.startsWith('/api/'))return json({error:'Not found'},404)
    if(customer && swapRoute.test(path)){
      const forwarded = new Request(req)
      forwarded.headers.set('CF-IPCountry',req.cf?.country || 'XX')
      return env.GATEWAY.getByName('kaspa-mainnet').fetch(forwarded)
    }
    return env.GATEWAY.getByName('kaspa-mainnet').fetch(req)
  }
}

function database(storage){
  const exec=(sql,...args)=>storage.sql.exec(sql,...args)
  return {exec,transactionSync:fn=>storage.transactionSync(fn),
    prepare:sql=>({get:(...args)=>exec(sql,...args).next().value,
      all:(...args)=>exec(sql,...args).toArray(),run:(...args)=>exec(sql,...args)})}
}
const sessionSeconds=12*60*60
const publicBsc=({merchant,...invoice})=>invoice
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
    this.admin=administration(db,env,this.mail,check,json)
    this.bsc=bscStore(db)
    this.swap=swapPilot(db,env,check,json,this.limit.bind(this))
    this.qris=qrisSandbox(db,env,check,json,this.limit.bind(this))
    this.kas=kaspaStore(db,[],this.accounts.owner)
    const lookup=(m,id)=>{
      check(typeof id==='string',400,'Invalid invoice')
      const r=this.kas.view(this.kas.get(id))||this.bsc.get(id)
      return r&&this.accounts.owner(r.recipient)===m?r:null
    }
    this.biz=commerce(db,check,this.admin,lookup)
    this.goods=digital(db,check,{business:this.biz.route,lookup,limit:this.limit.bind(this)})
    // Every place that learns of a payment tells the webhook, and from here the digital item too.
    const emit=this.biz.emit
    this.biz.emit=(merchant,row)=>{
      emit(merchant,row)
      if(row.status==='paid')this.goods.deliver(row.id)
    }
    this.billing=billing(db,env,check,{secret,business:this.biz.route,lookup,shop:this.accounts.name,
      issue:(m,order)=>this.issue(m,true,order.orderRef,order,
        this.accounts.addresses(m).findLast(a=>a.startsWith(order.token==='KAS'?'kaspa:':'0x')))})
  }
  limit(id,max,ttl=60000){
    const now=Date.now()
    this.db.exec('DELETE FROM limits WHERE expires<=?',now)
    const row=this.db.prepare('INSERT INTO limits VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET hits=hits+1 RETURNING hits').get(hash(id),now+ttl)
    check(row.hits<=max,429,'Try again in one minute')
  }
  async fetch(req){
    let response
    try{response=await this.route(req)}
    catch(e){response=json({error:e.status?e.message:'Service unavailable'},e.status||503)}
    // Also on reads of an invoice, so checks resume if Cloudflare ever dropped the alarm.
    if(req.method==='POST'||invoice.test(new URL(req.url).pathname))try{await this.plan()}catch{}
    return response
  }
  async route(req){
    const {origin,hostname,pathname:path,search}=new URL(req.url)
    const {accounts,kas,bsc,db}=this,customer=hostname===pay,post=req.method==='POST'
    const address=req.headers.get('CF-Connecting-IP')||'unknown',peer=visitor(address)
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
    if(!customer&&path.startsWith('/api/admin/')){
      check(!post||req.headers.get('Origin')===origin,403,'Invalid origin')
      return this.admin(req,data,this.limit.bind(this),peer)
    }
    if(customer&&path==='/api/portal'){
      check(post,405,'Method not allowed')
      const {merchant,...summary}=this.biz.portal(data.token)
      return json({...summary,shop:accounts.name(merchant)})
    }
    if(customer&&path===billingRoute){
      check(post,405,'Method not allowed')
      return json(this.billing.customer(data))
    }
    if(customer&&path===goodsRoute){
      check(post,405,'Method not allowed')
      return json(this.goods.open(data))
    }
    const swapMatch=customer&&path.match(swapRoute)
    if(swapMatch)return this.swap(req,path,swapMatch,data,address)
    const sandboxCheckout=customer&&path.match(qrisRoute)
    if(sandboxCheckout){
      check(!post,405,'Method not allowed')
      return this.qris.checkout(sandboxCheckout,peer,req)
    }
    const sid=hash(req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-drack=([a-f0-9]{64})(?:;|$)/)?.[1]||'')
    let id
    if(!customer){
      const login=id=>{
        const token=randomBytes(32).toString('hex')
        db.exec('DELETE FROM sessions WHERE id=? OR expires<=?',sid,Date.now())
        db.exec('INSERT INTO sessions VALUES(?,?,?)',hash(token),id,Date.now()+sessionSeconds*1000)
        return json({ok:true},200,cookie(token,sessionSeconds))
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
      const bearer=req.headers.get('Authorization')?.match(/^Bearer (dp_(?:test|live)_[a-f0-9]{48})$/)?.[1]
      if(bearer){
        const key=this.biz.key(bearer)
        check(key,401,'Unauthorized')
        if(key.scope==='test')return json(this.biz.sandbox(key.merchant,req,path,data))
        check(post?key.scope==='write'&&path==='/api/invoices':
          path==='/api/methods'||path==='/api/invoices'||invoice.test(path)||path.startsWith('/api/report'),403,'Access denied')
        id=key.merchant
      }else id=path!=='/login'&&req.headers.has('Authorization')?accounts.identify(req.headers.get('Authorization').match(/^Bearer (.+)$/)?.[1]):
        db.prepare('SELECT merchant FROM sessions WHERE id=? AND expires>?').get(sid,Date.now())?.merchant
      if(path==='/login')return id?redirect('/dashboard'):asset('login.html')
      if(path==='/')return redirect(id?'/dashboard':'/login')
      if(path==='/dashboard')return id?asset('dashboard.html'):redirect('/login')
      if(path==='/qris'&&!id)return redirect('/login')
      check(id,401,'Unauthorized')
      const merchantEmail=this.mail.emailFor(id),emailAccount=!!merchantEmail
      if(path.startsWith('/api/business/')){
        check(!req.headers.has('Authorization')&&emailAccount&&(!post||req.headers.get('Origin')===origin),403,'Access denied')
        const kind=path.slice('/api/business/'.length)
        const own={subscriptions:this.billing,products:this.goods}
        return json(await(Object.hasOwn(own,kind)?own[kind].route(id,data,merchantEmail):this.biz.route(id,kind,data,merchantEmail)))
      }
      if(path==='/qris'&&!post){
        check(this.qris.allowed(merchantEmail),404,'QRIS Sandbox is not enabled for this account')
        return asset('qris-merchant.html')
      }
      if(post&&path==='/api/qris')return this.qris.create(id,merchantEmail,req.headers.get('Idempotency-Key'),data)
      if(emailAccount&&post&&path==='/api/wallets/message')return sendCode(id)
      if(emailAccount&&post&&path==='/api/wallets'){
        this.mail.verify(data,id)
        return json(accounts.addAfterOtp(id,data.address))
      }
      if(post&&path==='/api/wallets/message')return json(accounts.challenge(id,data))
      if(post&&path==='/api/wallets')return json(accounts.add(id,data))
      const wallets=accounts.addresses(id),pool=wallets.filter(a=>a.startsWith('kaspa:'))
      const bscRows=emailAccount?()=>bsc.list(id).map(publicBsc):null
      if(!post&&path==='/api/methods')return json({emailAccount,qrisSandbox:this.qris?.allowed(merchantEmail)??false,shop:accounts.name(id),kaspa:true,stable:false,checkout:'https://'+pay,
        bsc:emailAccount,bscAddress:emailAccount?wallets.findLast(a=>a.startsWith('0x'))||null:null,
        nextAddress:emailAccount?(pool.at(-1)||null):pool.find(a=>!db.prepare('SELECT 1 FROM kas_invoices WHERE recipient=?').get(a))||null})
      if(!post&&/^\/api\/report(?:\/|$)/.test(path))return json(merchantReport({db,kas,kaspa:pool,merchant:true,bscRows})(path+search))
      if(path==='/api/invoices'){
        if(!post){
          const rows=pool.length?kas.list(100,pool):[]
          return json(bscRows?rows.concat(bscRows()).sort((a,b)=>b.created-a.created).slice(0,100):rows)
        }
        const rid=req.headers.get('Idempotency-Key'),{token,units,orderRef=null,product}=data
        check(rid&&/^[a-zA-Z0-9_-]{8,80}$/.test(rid),400,'Missing idempotency key')
        check(Object.keys(data).every(k=>['token','units','orderRef','product'].includes(k))&&typeof units==='string',400,'Expected integer units')
        check(orderRef===null||typeof orderRef==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(orderRef),400,'Invalid order reference')
        check(product===undefined||emailAccount,403,'Access denied')
        const made=await this.issue(id,emailAccount,rid,{token,units,orderRef},req.headers.get('X-Expected-Recipient'),
          product===undefined?undefined:()=>this.goods.reserve(id,product,{token,units}))
        if(product!==undefined)this.goods.attach(id,product,made.id)
        return json({...made,...this.goods.about(made.id)})
      }
    }
    const match=path.match(invoice),row=match&&(kas.get(match[1])||bsc.get(match[1]))
    const owner=row&&accounts.owner(row.recipient)
    check(owner&&(customer||owner===id),404,'Invoice not found')
    check(post===!!match[2],405,'Method not allowed')
    if(post){
      this.limit(row.id,6)
      if(row.shared||row.chain==='0x38')check(data.orderRef===row.orderRef,409,'Order reference mismatch')
    }
    if(row.chain==='0x38'){
      check(row.merchant===owner,404,'Invoice not found')
      const result=post?await bsc.verify(row,data.hash):row
      if(post)this.biz.emit(owner,result)
      return json({...publicBsc(result),...this.goods.about(row.id),shop:accounts.name(owner)})
    }
    kas.watch(row.id)
    const result=post?await kas.verify(row,data.hash):kas.view(row)
    if(post)this.biz.emit(owner,result)
    return json({...result,...this.goods.about(row.id),shop:accounts.name(owner)})
  }
  // One invoice for a merchant, from the dashboard, an API key or a billing schedule.
  async issue(id,emailAccount,rid,{token,units,orderRef},expected,extra=()=>{}){
    const {accounts,kas,bsc,db}=this
    if(emailAccount)check(orderRef,400,'Order reference required')
    // Check after RPC awaits, inside the synchronous insert transaction.
    const guard=()=>{
      const duplicate=db.prepare(`SELECT 1 FROM bsc_invoices WHERE merchant=? AND (requestId=? OR orderRef=?)
        UNION ALL SELECT 1 FROM kas_orders WHERE requestId=? OR (recipient IN (SELECT recipient FROM wallets WHERE owner=?) AND orderRef=?)
        UNION ALL SELECT 1 FROM kas_invoices WHERE recipient IN (SELECT recipient FROM wallets WHERE owner=?) AND orderRef=? LIMIT 1`)
        .get(id,rid,orderRef,id+':'+rid,id,orderRef,id,orderRef)
      check(!duplicate,409,'Order reference already used')
      extra()
    }
    if(token==='USDT'&&emailAccount){
      check(/^[1-9][0-9]{0,23}$/.test(units),400,'Invalid USDT units')
      check(validBscAddress(expected)&&accounts.owner(expected.toLowerCase())===id,409,'Receiving address changed')
      check(!kas.byRequest(id+':'+rid),409,'Idempotency conflict')
      const r=publicBsc(await bsc.create(id,rid,units,orderRef,expected,guard))
      this.biz.emit(id,r)
      return r
    }
    const pool=accounts.addresses(id).filter(a=>a.startsWith('kaspa:'))
    check(token==='KAS'&&/^[1-9][0-9]{0,11}$/.test(units),400,'Expected KAS and integer units')
    check(pool.length,409,'No unused Kaspa addresses')
    check(!db.prepare('SELECT 1 FROM bsc_invoices WHERE merchant=? AND requestId=?').get(id,rid),409,'Idempotency conflict')
    if(emailAccount)check(expected===pool.at(-1),409,'Receiving address changed')
    const row=emailAccount?await kas.createOrder(id+':'+rid,units,orderRef,expected,guard):await kas.create(id+':'+rid,units,orderRef,pool,expected)
    this.biz.emit(id,row)
    return row
  }
  async alarm(){
    try{
      await this.biz.flush()
      await this.kas.sweep(5,r=>this.biz.emit(this.accounts.owner(r.recipient),r))
    }
    finally{
      // Bills go out even while the Kaspa indexer is down.
      try{await this.billing.flush()}
      finally{await this.plan()}
    }
  }
  // Sets the next round, or none while there is nothing to check or deliver. A round every
  // 20 seconds around the clock would spend the free plan's daily allowance on idle checks.
  async plan(){
    const soon=Date.now()+20000,later=[this.biz.next(),this.billing.next()].filter(at=>at!==null)
    if(!this.kas.waiting()&&!later.length)return
    const at=this.kas.waiting()?soon:Math.max(Math.min(...later),soon)
    const set=await this.ctx.storage.getAlarm()
    if(!set||set>at+1000)await this.ctx.storage.setAlarm(at)
  }
}

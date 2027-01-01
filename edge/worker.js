import {storeName,storefront,storeSettings,usable} from './storefront.js'
import {preparePayouts} from './payouts.js'
import {payoutSends} from './sends.js'
import {attention} from './attention.js'
import {paymentMonitor} from './monitor.js'
import {commerce} from './commerce.js'
import {billing,billingRoute} from './recurring.js'
import {digital,goodsRoute} from './goods.js'
import {swapPilot,swapRoute} from './swap.js'
import {qrisTest,testPath} from './qris-test.js'
import {qrisNotificationPath,qrisRoute,qrisSandbox} from './qris.js'
import {administration} from './admin.js'
import {visitor} from './visitor.js'
import {nextNumber} from './numbers.js'
import {emailAuth} from './email.js'
import {DurableObject} from 'cloudflare:workers'
import {randomBytes,createHash} from 'node:crypto'
import {Buffer} from 'node:buffer'
import {merchants} from '../merchants.js'
import {bscStore,validBscAddress} from '../bsc.js'
import {kaspaStore} from '../kaspa.js'
import {merchantReport} from '../report.js'
import {nearStore} from '../match.js'
import files from './files.js'

const shop='merchant.drackpay.online',pay='pay.drackpay.online'
const shared=['/qris-test.js','/qr-lib.js','/invoice-qr.js','/qris-ui.js','/qris.css','/style.css','/assets/logo.png','/assets/Onest-var.woff2']
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security':'max-age=31536000','X-Robots-Tag':'noindex, nofollow',
  'Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; form-action 'self'"}
const json=(body,status=200,extra={})=>Response.json(body,{status,headers:{...headers,...extra}})
const redirect=location=>new Response(null,{status:303,headers:{...headers,location}})
function asset(file){
  const type={svg:'image/svg+xml',js:'text/javascript',css:'text/css',html:'text/html',woff2:'font/woff2',png:'image/png'}[file.split('.').pop()]
  const policy=file==='dashboard.html'?{'Content-Security-Policy':headers['Content-Security-Policy']+"; connect-src 'self' https://*.drackpay.online"}:{}
  return new Response(Buffer.from(files[file],'base64'),{headers:{...headers,...policy,'Content-Type':type}})
}
function check(ok,status,message){
  if(!ok)throw Object.assign(Error(message),{status})
}
const invoice=/^\/api\/invoices\/(0x[a-f0-9]{64})(\/verify)?$/
const decision=/^\/api\/invoices\/(0x[a-f0-9]{64})\/(revoke|accept)$/
export default {
  async fetch(req,env){
    const {hostname,pathname:path,protocol}=new URL(req.url)
    // A zone route runs before Custom Domains. Pass the original request through
    // to Beatrice's webpayment Worker, preserving its redirects and cookies.
    if(hostname==='beatrice.drackpay.online'&&['GET','HEAD'].includes(req.method)){
      if(path==='/drack-ui/onest.woff2')return asset('assets/Onest-var.woff2')
      if(path==='/drack-ui/mark.svg')return asset('mark.svg')
      if(path==='/gaya.css'){
        const upstream=new Request(req)
        // Validators for the original stylesheet cannot validate the combined theme.
        for(const key of ['if-none-match','if-modified-since','range','if-range'])upstream.headers.delete(key)
        const original=await fetch(upstream)
        if(original.status!==200||!original.headers.get('content-type')?.startsWith('text/css'))return original
        const h=new Headers(original.headers)
        for(const key of ['content-length','content-encoding','etag','last-modified','content-md5'])h.delete(key)
        h.set('Cache-Control','private, max-age=60')
        if(req.method==='HEAD')return new Response(null,{headers:h})
        return new Response(await original.text()+'\n'+Buffer.from(files['beatrice.css'],'base64').toString(),{headers:h})
      }
    }
    if(hostname==='beatrice.drackpay.online'||hostname==='www.drackpay.online')return fetch(req)
    if((hostname===pay&&path.startsWith('/toko/'))||
      (hostname!==shop&&hostname!==pay&&hostname.endsWith('.drackpay.online'))){
      if(protocol!=='https:')return Response.redirect(req.url.replace(/^http:/,'https:'),308)
      if(!['GET','HEAD'].includes(req.method)||!usable(storeName(hostname,path)))return json({error:'Not found'},404)
      return env.GATEWAY.getByName('kaspa-mainnet').fetch(req)
    }
    if(hostname!==shop&&hostname!==pay)return env.ASSETS.fetch(req)
    if(protocol!=='https:')return Response.redirect(req.url.replace(/^http:/,'https:'),308)
    const customer=hostname===pay
    if(req.method==='GET'||req.method==='HEAD'){
      if(shared.includes(path)||(customer?['/product.js','/portal.js','/subscription.js','/goods-ui.js','/gateway.js','/swap-ui.js','/swap.css']:['/payout-wallet.js','/verification.js','/verification-spec.js','/verification.css','/admin.js','/admin.css','/dashboard.css','/dashboard.js','/login.js','/wallet.js']).includes(path))return asset(path.slice(1))
      if(customer&&(path==='/'||path==='/checkout'||path==='/checkout/v2'))return asset('gateway.html')
      if(customer&&path==='/product')return asset('product.html')
      if(customer&&path==='/portal')return asset('portal.html')
      if(customer&&path==='/langganan')return asset('subscription.html')
      if(customer&&path==='/swap')return asset('swap-checkout.html')
      if(customer&&path==='/qris/test')return asset('qris-test.html')
      if(customer&&path==='/qris')return asset('qris-checkout.html')
      if(!customer&&path==='/admin')return asset('admin.html')
      if(!customer&&path==='/login'){
        if(req.headers.get('Cookie')?.includes('__Host-drack='))return env.GATEWAY.getByName('kaspa-mainnet').fetch(req)
        return asset('login.html')
      }
      if(!customer&&path==='/api/registration')return json({enabled:!!env.RESEND_API_KEY,method:'email'})
    }
    if(customer&&path!==qrisNotificationPath&&path!=='/api/product'&&path!=='/api/portal'&&path!=='/api/qris/kas'&&path!==billingRoute&&path!==goodsRoute&&!invoice.test(path)&&!testPath.test(path)&&!qrisRoute.test(path)&&!swapRoute.test(path))return json({error:'Not found'},404)
    if(!customer&&!['/','/dashboard','/qris','/qris/test'].includes(path)&&!path.startsWith('/api/'))return json({error:'Not found'},404)
    if(swapRoute.test(path)){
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
// A customer who opens a revoked link gets no address, amount, tag or contract to pay to.
const closed=r=>r.status!=='revoked'?r:{id:r.id,orderRef:r.orderRef,token:r.token,chain:r.chain,created:r.created,status:r.status,
  revokedAt:r.revokedAt,received:r.received??(r.tx?r.units:'0'),tx:r.tx,paidAt:r.paidAt,required:r.required}
const hash=s=>createHash('sha256').update(s).digest('hex')
const cookie=(value,age)=>({'Set-Cookie':'__Host-drack='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age})
export class Gateway extends DurableObject{
  constructor(ctx,env){
    super(ctx,env)
    const db=this.db=database(ctx.storage)
    db.exec('CREATE TABLE IF NOT EXISTS storefronts(name TEXT PRIMARY KEY,merchant TEXT UNIQUE NOT NULL,enabled INTEGER NOT NULL)')
    db.exec('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, merchant TEXT, expires INTEGER)')
    db.exec('CREATE TABLE IF NOT EXISTS limits (id TEXT PRIMARY KEY, hits INTEGER, expires INTEGER)')
    db.exec('CREATE TABLE IF NOT EXISTS config (id INTEGER PRIMARY KEY, secret TEXT)')
    db.exec('INSERT OR IGNORE INTO config VALUES(1,?)',randomBytes(32).toString('hex'))
    const secret=db.prepare('SELECT secret FROM config WHERE id=1').get().secret
    this.accounts=merchants(db,[],check,secret)
    this.mail=emailAuth(db,secret,env)
    this.near=nearStore(db)
    this.bsc=bscStore(db,this.near.add)
    this.swap=swapPilot(db,env,check,json,this.limit.bind(this))
    this.qrisTest=qrisTest(db,check,json,this.limit.bind(this))
    this.qris=qrisSandbox(db,env,check,json,this.limit.bind(this))
    this.kas=kaspaStore(db,[],this.accounts.owner,this.near.add)
    this.admin=administration(db,env,this.mail,check,json,this.qris,this.kas.ledger)
    preparePayouts(db)
    this.monitor=paymentMonitor(db,this.kas,this.bsc)
    const lookup=(m,id)=>{
      check(typeof id==='string',400,'Invalid invoice')
      const r=this.kas.view(this.kas.get(id))||this.bsc.get(id)
      return r&&this.invoiceOwner(r)===m?r:null
    }
    const payoutContext={kas:this.kas,owner:this.accounts.owner,frozen:this.admin.frozen,limit:this.limit.bind(this)}
    this.payouts=payoutContext.sends=payoutSends(db,check,payoutContext)
    this.biz=commerce(db,check,this.admin,lookup,payoutContext)
    this.goods=digital(db,check,{business:this.biz.route,lookup,limit:this.limit.bind(this)})
    // Every place that learns of a payment tells the webhook, and from here the digital item too.
    const emit=this.biz.emit
    this.biz.emit=(merchant,row)=>{
      emit(merchant,row)
      if(row.status==='paid')this.goods.deliver(row.id)
    }
    this.billing=billing(db,env,check,{secret,business:this.biz.route,lookup,shop:this.accounts.name,frozen:this.admin.frozen,
      issue:(m,order,beforeInsert)=>this.issue(m,true,order.orderRef,order,
        this.accounts.addresses(m).findLast(a=>a.startsWith(order.token==='KAS'?'kaspa:':'0x')),{beforeInsert})})
  }
  invoiceOwner(r){
    return this.kas.ledger.snapshot(r.id)?.merchant||this.accounts.owner(r.recipient)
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
    if((customer&&path.startsWith('/toko/'))||(!customer&&hostname!==shop)){
      check(!post,405,'Method not allowed')
      const name=storeName(hostname,path)
      const html=storefront(db,name,id=>this.admin.frozen(id),check)
      return new Response(req.method==='HEAD'?null:html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8',
        'Content-Security-Policy':"default-src 'none'; style-src https://drackpay.online/store.css; script-src https://drackpay.online/globe.js; img-src https://drackpay.online; font-src https://drackpay.online/Onest-var.woff2; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        'Access-Control-Allow-Origin':'https://merchant.drackpay.online','Access-Control-Expose-Headers':'X-Drack-Store','X-Drack-Store':name}})
    }
    const active=id=>check(!this.admin.frozen(id),423,'Merchant frozen')
    const address=req.headers.get('CF-Connecting-IP')||'unknown',peer=visitor(address)
    check(post||req.method==='GET'||req.method==='HEAD',405,'Method not allowed')
    const notification=path===qrisNotificationPath
    if(notification){
      check(customer,404,'Not found')
      check(post,405,'Method not allowed')
    }
    let data
    if(post){
      check(req.headers.get('Origin')===origin||(!req.headers.has('Origin')&&(customer||req.headers.has('Authorization'))),403,'Invalid origin')
      check(/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers.get('Content-Type')),415,'Expected application/json')
      this.limit(peer+(notification?'qris-notify':path.split('/')[2]),30)
      const decoder=new TextDecoder()
      let text=''
      for await(const chunk of req.body||[]){
        text+=decoder.decode(chunk,{stream:true})
        check(text.length<=(notification?16384:!customer&&path==='/api/business/payouts'?10240:2048),413,'Too large')
      }
      try{data=JSON.parse(text+decoder.decode())}catch{}
      check(data&&typeof data==='object'&&!Array.isArray(data),400,'Invalid JSON')
    }
    if(!customer&&path.startsWith('/api/admin/')){
      check(!post||req.headers.get('Origin')===origin,403,'Invalid origin')
      return this.admin(req,data,this.limit.bind(this),peer)
    }
    if(customer&&path==='/api/product'){
      check(post&&req.headers.get('Origin')===origin,403,'Invalid origin')
      if(data.action==='checkout')this.limit('product-checkout:'+peer,12)
      return json(await this.biz.checkout(data,accounts,()=>this.limit('request-product:'+peer,6,600000),
        async(m,{ref,units,token},recipient,guard,attach)=>{
          const row=token==='KAS'
            ?await kas.createOrder(m+':'+ref,units,ref,recipient,guard,attach,null,null,true)
            :await bsc.create(m,ref,units,ref,recipient,guard,attach,null,null,true)
          this.monitor.track(row)
          this.biz.emit(m,row)
          return row
        }))
    }
    if(customer&&path==='/api/portal'){
      check(post,405,'Method not allowed')
      const {merchant,...summary}=this.biz.portal(data.token)
      active(merchant)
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
    if(notification)return this.qris.notify(data)
    if(customer&&path==='/api/qris/kas')return this.qris.walletPurchase(req,data,peer)
    const testOrder=path.match(testPath)
    if(customer&&testOrder){
      check(!post&&testOrder[1],404,'Not found')
      return this.qrisTest.preview(testOrder[1],peer,active)
    }
    const sandboxCheckout=customer&&path.match(qrisRoute)
    if(sandboxCheckout){
      check(!post,405,'Method not allowed')
      return this.qris.checkout(sandboxCheckout,peer,req,active)
    }
    const sid=hash(req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-drack=([a-f0-9]{64})(?:;|$)/)?.[1]||'')
    let id
    if(!customer){
      const merchantSwap=path.match(swapRoute)
      if(merchantSwap){
        const merchant=db.prepare('SELECT merchant FROM sessions WHERE id=? AND expires>?').get(sid,Date.now())?.merchant
        check(merchant,401,'Unauthorized')
        active(merchant)
        check(!post||req.headers.get('Origin')===origin,403,'Invalid origin')
        return this.swap(req,path,merchantSwap,data,address,merchant)
      }
      const login=id=>{
        active(id)
        const token=randomBytes(32).toString('hex')
        db.exec('DELETE FROM sessions WHERE id=? OR expires<=?',sid,Date.now())
        db.exec('INSERT INTO sessions VALUES(?,?,?)',hash(token),id,Date.now()+sessionSeconds*1000)
        return json({ok:true},200,cookie(token,sessionSeconds))
      }
      const sendCode=async merchant=>{
        this.limit('send:'+peer,5,600000)
        return json(await this.mail.request(data,merchant,this.limit.bind(this)))
      }
      // Route owner sign-in through the admin OTP flow, never through merchant enrollment.
      // A merchant OTP cannot be exchanged for an admin session.
      const adminLogin=step=>{
        check(req.headers.get('Origin')===origin,403,'Invalid origin')
        const adminReq=new Request(origin+'/api/admin/'+step,{method:'POST',headers:{cookie:req.headers.get('Cookie')||''}})
        return this.admin(adminReq,data,this.limit.bind(this),peer)
      }
      if(post&&path==='/api/email/request'){
        if(data.mode!=='merchant'&&this.admin.isOwner(data.email))return adminLogin('request')
        return sendCode()
      }
      if(post&&path==='/api/email/verify'){
        const challenge=typeof data.challenge==='string'&&db.prepare("SELECT email FROM challenges WHERE id=? AND scope='admin'").get(data.challenge)
        if(challenge&&this.admin.isOwner(challenge.email))return adminLogin('verify')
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
        active(key.merchant)
        if(key.scope==='test'&&testOrder)return this.qrisTest.merchant(key.merchant,req,testOrder[1],data)
        if(key.scope==='test')return json(this.biz.sandbox(key.merchant,req,path,data))
        check(post?key.scope==='write'&&(path==='/api/invoices'||path.match(decision)?.[2]==='revoke'):
          path==='/api/methods'||path==='/api/invoices'||invoice.test(path)||path.startsWith('/api/report'),403,'Access denied')
        id=key.merchant
      }else id=path!=='/login'&&req.headers.has('Authorization')?accounts.identify(req.headers.get('Authorization').match(/^Bearer (.+)$/)?.[1]):
        db.prepare('SELECT merchant FROM sessions WHERE id=? AND expires>?').get(sid,Date.now())?.merchant
      if(id)active(id)
      if(path==='/login')return id?redirect('/dashboard'):asset('login.html')
      if(path==='/')return redirect(id?'/dashboard':'/login')
      if(path==='/dashboard')return id?asset('dashboard.html'):redirect('/login')
      if(path==='/qris/test'&&!post)return id?asset('qris-test.html'):redirect('/login')
      if(path==='/qris'&&!id)return redirect('/login')
      check(id,401,'Unauthorized')
      const merchantEmail=this.mail.emailFor(id),emailAccount=!!merchantEmail
      if(path.startsWith('/api/business/')){
        check(!req.headers.has('Authorization')&&emailAccount&&(!post||req.headers.get('Origin')===origin),403,'Access denied')
        const kind=path.slice('/api/business/'.length)
      if(kind==='settlements'){
        check(!post,405,'Method not allowed')
        return json(kas.ledger.list(id,new URL(req.url).searchParams.get('before')))
      }
      if(kind==='storefront')return json(storeSettings(db,id,data,check))
      if(kind==='attention'){
        check(req.method==='GET',405,'Method not allowed')
        return json(attention(db,id))
      }
      if(kind==='subscriptions')return json(await this.billing.route(id,data,merchantEmail))
      if(kind==='products')return json(await this.goods.route(id,data,merchantEmail))
      if(kind==='orders'&&data?.published===true&&typeof data.id==='string')
        check(!this.goods.isDigital(id,data.id),409,'Use a direct invoice for digital delivery')
      return json(await this.biz.route(id,kind,data,merchantEmail))
      }
      if(testOrder){
        check(!req.headers.has('Authorization'),403,'Use a test key')
        return this.qrisTest.merchant(id,req,testOrder[1],data)
      }
      if(path==='/qris'&&!post){
        check(this.qris.allowed(merchantEmail),404,'QRIS Sandbox is not enabled for this account')
        return asset('qris-merchant.html')
      }
      const simulator=path.match(/^\/api\/qris\/([a-f0-9-]{36})\/simulator$/)
      if(simulator){
        check(!post&&!req.headers.has('Authorization'),403,'Access denied')
        return this.qris.simulator(id,merchantEmail,simulator[1])
      }
      if(!post&&path==='/api/qris')return this.qris.history(id,merchantEmail)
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
      if(!post&&path==='/api/methods')return json({emailAccount,kasPolicy:kas.ledger.policy(),qrisSandbox:this.qris?.allowed(merchantEmail)??false,shop:accounts.name(id),kaspa:true,stable:false,checkout:'https://'+pay,
        nextNumber:emailAccount?nextNumber(db,id):null,
        bsc:emailAccount,bscAddress:emailAccount?wallets.findLast(a=>a.startsWith('0x'))||null:null,
        nextAddress:emailAccount?(pool.at(-1)||null):pool.find(a=>!db.prepare('SELECT 1 FROM kas_invoices WHERE recipient=?').get(a))||null})
      if(!post&&/^\/api\/report(?:\/|$)/.test(path)){
        const report=merchantReport({db,kas,kaspa:pool,merchant:true,bscRows})(path+search)
        return json(path==='/api/report'&&emailAccount?{...report,near:this.near.list(wallets)}:report)
      }
      if(path==='/api/near'){
        check(post,405,'Method not allowed')
        check(!req.headers.has('Authorization')&&emailAccount,403,'Access denied')
        check(typeof data.recipient==='string'&&typeof data.tx==='string',400,'Invalid request')
        this.near.ignore(wallets,data.recipient,data.tx)
        return json({})
      }
      if(path==='/api/invoices'){
        if(!post){
          const rows=pool.length?kas.list(100,pool):[]
          return json(bscRows?rows.concat(bscRows()).sort((a,b)=>b.created-a.created).slice(0,100):rows)
        }
        const rid=req.headers.get('Idempotency-Key'),{token,units,orderRef=null,product}=data
        check(rid&&/^[a-zA-Z0-9_-]{8,80}$/.test(rid),400,'Missing idempotency key')
        const source=data.source
        if(source!==undefined)check(emailAccount&&!req.headers.has('Authorization')&&typeof source==='string'&&/^[a-f0-9]{48}$/.test(source),403,'Access denied')
        check(Object.keys(data).every(k=>['token','units','orderRef','source','product'].includes(k))&&typeof units==='string',400,'Expected integer units')
        check(orderRef===null||typeof orderRef==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(orderRef),400,'Invalid order reference')
        const dashboard=!req.headers.has('Authorization')
        check(product===undefined||(emailAccount&&dashboard&&source===undefined),403,'Access denied')
        const expected=req.headers.get('X-Expected-Recipient')
        return json(await this.issue(id,emailAccount,rid,{token,units,orderRef},expected,{source,product}))
      }
      const [,target,step]=path.match(decision)||[]
      if(step){
        check(post,405,'Method not allowed')
        // Only the merchant's own session decides what a late payment was for.
        check(step==='revoke'||!req.headers.has('Authorization'),403,'Access denied')
        const saved=kas.get(target)||bsc.get(target)
        check(saved&&accounts.owner(saved.recipient)===id,404,'Invoice not found')
        // Accounts with single-use addresses give each address to one invoice only.
        check(emailAccount||saved.shared||saved.chain==='0x38',409,'Payment link cannot be revoked')
        let result
        try{
          const store=saved.chain==='0x38'?bsc:kas
          const row=store===kas&&step==='revoke'?await kas.revoke(target,()=>active(id)):await store[step](target)
          result=publicBsc(row)
        }
        catch(error){
          // The check before revoking an older KAS invoice can be the one that finds its payment.
          const now=kas.view(kas.get(target))
          if(now?.paidAt&&now.status==='paid')this.biz.emit(id,now)
          throw error
        }
        // A transfer may be on its way, so automatic checks go on as if the page had just been opened.
        if(step==='revoke'){
          const row=kas.get(target)
          if(row&&!row.paidAt&&!row.tx&&this.watchable(row))this.monitor.track(row)
          this.monitor.touch(target)
        }
        this.biz.emit(id,result)
        return json({...result,...this.goods.about(target)})
      }
    }
    const match=path.match(invoice),row=match&&(kas.get(match[1])||bsc.get(match[1]))
    const owner=row&&accounts.owner(row.recipient)
    check(owner&&(customer||owner===id),404,'Invoice not found')
    check(post===!!match[2],405,'Method not allowed')
    if(customer&&!post&&!row.paidAt&&this.admin.frozen(owner)){
      return json({id:row.id,orderRef:row.orderRef,token:row.token||'KAS',status:'suspended'})
    }
    // Orders from before automatic checks start here, once someone opens them.
    if(this.monitor&&!row.paidAt&&!row.tx&&this.watchable(row)){
      this.monitor.track(row)
      this.monitor.touch(row.id)
    }
    const automatic=!!this.monitor?.active(row.id)&&(!!row.tx||!!row.paidAt||this.watchable(row))
    if(post){
      this.limit(row.id,6)
      if(row.shared||row.chain==='0x38')check(data.orderRef===row.orderRef,409,'Order reference mismatch')
    }
    // Only the shop's own session may say that a transfer without the extra digits was for an order.
    const named=!customer&&!req.headers.has('Authorization')
    if(row.chain==='0x38'){
      check(row.merchant===owner,404,'Invoice not found')
      const result=post?await bsc.verify(row,data.hash,named):row
      if(post)this.biz.emit(owner,result)
      return json({...(customer?closed(publicBsc(result)):publicBsc(result)),automatic,...this.goods.about(row.id),shop:accounts.name(owner)})
    }
    kas.watch(row.id)
    const result=post?await kas.verify(row,data.hash,named):kas.view(row)
    if(post)this.biz.emit(owner,result)
    return json({...(customer?closed(result):result),automatic,...this.goods.about(row.id),shop:accounts.name(owner)})
  }
  // Orders at a shop's own address, told apart by their amount or payment tag.
  watchable(r){
    if(r.chain==='0x38')return !r.senderBound&&!this.bsc.contested(r)
    return !!r.shared&&(!r.senderKey||r.senderKey.startsWith('tag:'))&&!this.kas.contested(r)
  }
  async issue(id,emailAccount,rid,{token,units,orderRef},expected,{source,product,beforeInsert}={}){
    const {accounts,kas,bsc,db}=this
    const pool=accounts.addresses(id).filter(a=>a.startsWith('kaspa:'))
    const issued=r=>{
      if(product!==undefined)this.goods.attach(id,product,r.id)
      this.biz.issued(id,r,source)
      if(this.watchable(r))this.monitor?.track(r)
    }
    if(emailAccount)check(orderRef,400,'Order reference required')
    // Check after RPC awaits, inside the synchronous insert transaction.
    // The number of a revoked order may be used again, unless money arrived for it.
    const guard=()=>{
      check(!this.admin.frozen(id),423,'Merchant frozen')
      beforeInsert?.()
      const duplicate=db.prepare(`SELECT 1 FROM bsc_invoices WHERE merchant=? AND (requestId=? OR orderRef=? AND (revokedAt IS NULL OR tx IS NOT NULL))
        UNION ALL SELECT 1 FROM kas_orders WHERE requestId=? OR (recipient IN (SELECT recipient FROM wallets WHERE owner=?) AND orderRef=? AND (revokedAt IS NULL OR tx IS NOT NULL OR EXISTS(SELECT 1 FROM kas_payments WHERE invoice=kas_orders.id)))
        UNION ALL SELECT 1 FROM kas_invoices WHERE recipient IN (SELECT recipient FROM wallets WHERE owner=?) AND orderRef=? LIMIT 1`)
        .get(id,rid,orderRef,id+':'+rid,id,orderRef,id,orderRef)
      check(!duplicate,409,'Order reference already used')
      if(product!==undefined)this.goods.reserve(id,product,{token,units})
    }
    if(token==='USDT'&&emailAccount){
      check(/^[1-9][0-9]{0,23}$/.test(units),400,'Invalid USDT units')
      check(validBscAddress(expected)&&accounts.owner(expected.toLowerCase())===id,409,'Receiving address changed')
      check(!kas.byRequest(id+':'+rid),409,'Idempotency conflict')
      const r=publicBsc(await bsc.create(id,rid,units,orderRef,expected,guard,issued,null,null,true))
      this.goods.verifyProduct(r.id,product)
      this.biz.emit(id,r)
      return {...r,...this.goods.about(r.id)}
    }
    check(token==='KAS'&&/^[1-9][0-9]{0,11}$/.test(units),400,'Expected KAS and integer units')
    check(pool.length,409,'No unused Kaspa addresses')
    check(!db.prepare('SELECT 1 FROM bsc_invoices WHERE merchant=? AND requestId=?').get(id,rid),409,'Idempotency conflict')
    if(emailAccount)check(expected===pool.at(-1),409,'Receiving address changed')
    const previous=kas.byRequest(id+':'+rid)
    if(!emailAccount&&expected)check(pool.includes(expected),409,'Receiving address changed')
    const shared=emailAccount||(previous?previous.shared:kas.ledger.policy().enabled)
    const row=shared?await kas.createOrder(id+':'+rid,units,orderRef,expected??pool.at(-1),guard,issued,null,null,true):await kas.create(id+':'+rid,units,orderRef,pool,expected,()=>check(!this.admin.frozen(id),423,'Merchant frozen'))
    this.goods.verifyProduct(row.id,product)
    this.biz.emit(id,row)
    return {...row,...this.goods.about(row.id)}
  }
  async alarm(){
    try{
      await this.biz.flush()
      const notify=r=>this.biz.emit(this.invoiceOwner(r),r)
      await this.kas.sweep(5,notify).catch(()=>{})
      // One round may make 50 outside calls, so payments in and out take turns when both are due.
      const now=Date.now(),out=this.payouts.next(),due=out!==null&&out<=now
      if(due&&!((this.monitor.next()??Infinity)<=now&&(this.turn=!this.turn)))await this.payouts.sweep()
      else await this.monitor.sweep(notify)
    }
    finally{
      // Bills go out even while the Kaspa indexer is down.
      try{await Promise.all([this.billing.flush(),this.qris.sweep()])}
      finally{await this.plan()}
    }
  }
  // Sets the next round, or none while there is nothing to check or deliver. A round every
  // 20 seconds around the clock would spend the free plan's daily allowance on idle checks.
  async plan(){
    const soon=Date.now()+20000,due=[this.biz.next(),this.billing.next(),this.monitor?.next(),this.payouts?.next(),this.qris?.next()].filter(v=>v!=null)
    const delivery=due.length?Math.min(...due):null
    const at=this.kas.waiting()?soon:delivery===null?null:Math.max(delivery,soon)
    if(at===null)return
    const set=await this.ctx.storage.getAlarm()
    if(!set||set>at+1000)await this.ctx.storage.setAlarm(at)
  }
}

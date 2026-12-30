import {merchants} from './merchants.js'
import {kaspaStore} from './kaspa.js'
import {calldata,hasProof,validateDeployment,stable} from './stable.js'
import {checkoutGuard,sessions} from './sessions.js'
import {merchantReport} from './report.js'
import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'

export const SEPOLIA='0xaa36a7', LOCAL='0x7a69'
const hex32=/^0x[0-9a-f]{64}$/
function check(ok,status,message){
  if(!ok) throw Object.assign(new Error(message),{status})
}
export async function rpc(url,method,params=[]){
  const res=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
    headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})})
  const data=await res.json()
  check(res.ok&&!data.error&&data.result!==undefined,503,'RPC unavailable')
  return data.result
}
async function json(req){
  check(req.headers['content-type']==='application/json',415,'Expected application/json')
  let body=''
  for await(const chunk of req){body+=chunk;check(body.length<=2048,413,'Too large')}
  try{
    const value=JSON.parse(body)
    if(value && typeof value==='object'&&!Array.isArray(value))return value
  }catch{}
  check(false,400,'Invalid JSON')
}
// Only an HTTPS origin with no path can be handed to customers.
function publicOrigin(value,chain){
  if(!value)return ''
  let origin=''
  try{const parsed=new URL(value);if(parsed.protocol==='https:'&&!parsed.username&&!parsed.password&&parsed.href===parsed.origin+'/')origin=parsed.origin}catch{}
  check(origin&&chain!==LOCAL,500,'Set PUBLIC_URL to an https:// origin, not used with Anvil')
  return origin
}
export function gateway({url,key,address,chain=SEPOLIA,file='gateway.sqlite',localPayer,contract='',tokens={},kaspa=[],publicUrl='',merchantUrl='',registration=false}){
  const checkoutOrigin=publicOrigin(publicUrl,chain),merchantOrigin=publicOrigin(merchantUrl,chain)
  check(!merchantOrigin||(checkoutOrigin&&merchantOrigin!==checkoutOrigin),500,'Use separate merchant and checkout origins')
  check(!registration||(chain===SEPOLIA&&file!==':memory:'),500,'Registration requires persistent Kaspa storage')
  check(typeof key==='string'&&key.length>=32,500,'Set MERCHANT_KEY (32+ characters)')
  const kasOnly=(registration||merchantOrigin||kaspa.length)&&!contract&&!url&&!address
  if(!kasOnly)check(/^0x[a-fA-F0-9]{40}$/.test(address)&&BigInt(address)>0n,500,'Set RECEIVER')
  if(!kasOnly)check(chain===LOCAL?new URL(url).hostname==='127.0.0.1':chain===SEPOLIA&&new URL(url).protocol==='https:',500,'Invalid network')
  if(kaspa.length)check(file!==':memory:'&&chain===SEPOLIA,500,'Use persistent storage for KAS')
  address=address?.toLowerCase()||''
  contract=contract.toLowerCase()
  tokens={USDT:tokens.USDT?.toLowerCase(),USDC:tokens.USDC?.toLowerCase()}
  if(contract){
    const addresses=[contract,tokens.USDT,tokens.USDC,address]
    check(new Set(addresses).size===4&&addresses.every(a=>/^0x[a-f0-9]{40}$/.test(a)&&BigInt(a)>0n),500,'Invalid token configuration')
  }
  const db=new DatabaseSync(file)
  db.exec(`CREATE TABLE IF NOT EXISTS stable_invoices(
    id TEXT PRIMARY KEY, chain TEXT NOT NULL, recipient TEXT NOT NULL, contract TEXT NOT NULL, token TEXT NOT NULL, tokenAddress TEXT NOT NULL, units TEXT NOT NULL,
    created INTEGER NOT NULL, firstBlock INTEGER NOT NULL, requestId TEXT UNIQUE NOT NULL,
    tx TEXT UNIQUE, paidAt INTEGER, blockHash TEXT)`)
  db.exec(`CREATE TABLE IF NOT EXISTS stable_candidates(
    invoice TEXT NOT NULL, hash TEXT PRIMARY KEY, added INTEGER NOT NULL)`)
  if(!db.prepare('PRAGMA table_info(stable_invoices)').all().some(c=>c.name==='orderRef'))
    db.exec('ALTER TABLE stable_invoices ADD COLUMN orderRef TEXT')
  const accounts=merchants(db,kaspa,check)
  const kas=kaspaStore(db,kaspa,accounts.owner)
  const call=(m,...args)=>rpc(url,m,args)
  const network=async()=>check(await call('eth_chainId')===chain,503,'Wrong RPC network')
  const get=id=>db.prepare('SELECT * FROM stable_invoices WHERE id=? AND chain=? AND recipient=? AND contract=?').get(id,chain,address,contract)
  function view(row){
    const {requestId,...item}=row
    return {...item,...calldata(row),status:item.paidAt?'paid':'pending',local:!!localPayer&&chain===LOCAL}
  }
  async function verify(row,hash){
    check(typeof hash==='string'&&hex32.test(hash),400,'Invalid hash')
    if(row.paidAt){
      check(row.tx===hash,409,'Already paid')
      return view(row)
    }
    await network()
    const tx=await call('eth_getTransactionByHash',hash)
    check(tx,404,'Transaction not found')
    check(tx.hash===hash&&tx.chainId===chain&&tx.to?.toLowerCase()===row.contract&&
      tx.input===calldata(row).payData&&BigInt(tx.value)===0n,422,'Payment mismatch')
    db.prepare('INSERT OR IGNORE INTO stable_candidates VALUES(?,?,?)').run(row.id,hash,Date.now())
    const receipt=await call('eth_getTransactionReceipt',hash)
    if(!receipt)return {...view(row),status:'confirming',tx:hash}
    check(receipt.status==='0x1'&&receipt.transactionHash===hash&&receipt.blockHash===tx.blockHash&&
      receipt.blockNumber===tx.blockNumber&&Number(receipt.blockNumber)>=row.firstBlock,422,'Invalid receipt')
    check(hasProof(row,tx,receipt),422,'Missing settlement events')
    const final=await call('eth_getBlockByNumber',chain===LOCAL?'latest':'finalized',false)
    if(!final||BigInt(final.number)<BigInt(receipt.blockNumber))return {...view(row),status:'confirming',tx:hash}
    const block=await call('eth_getBlockByNumber',receipt.blockNumber,false)
    check(block?.hash===receipt.blockHash&&block.transactions.includes(hash),409,'Block changed')
    db.prepare('UPDATE stable_invoices SET tx=?,paidAt=?,blockHash=? WHERE id=? AND tx IS NULL')
      .run(hash,Date.now(),block.hash,row.id)
    const updated=get(row.id)
    check(updated.tx===hash,409,'Already paid')
    return view(updated)
  }
  async function localSend(from,to,data){
    check(chain===LOCAL,403,'Local only')
    const hash=await call('eth_sendTransaction',{from,to,data})
    // Anvil can return the hash a moment before the receipt exists.
    let receipt
    for(let i=0;i<20&&!receipt;i++){
      if(i)await wait(100)
      receipt=await call('eth_getTransactionReceipt',hash)
    }
    check(receipt,503,'No receipt yet')
    check(receipt.status==='0x1',422,'Contract rejected transaction')
    return hash
  }
  const busy=new Set()
  const inspect=sessions(key,check,json,accounts,merchantOrigin)
  const invoicePath=/^\/api\/invoices\/(0x[a-f0-9]{64})(?:\/(verify|local-pay))?$/
  async function api(req,session){
    const path=req.url
    const match=path.match(invoicePath)
    if(path==='/api/login'||path==='/api/logout')return session.handle()
    if(path==='/api/registration'&&req.method==='GET')return {enabled:registration}
    if(registration&&['/api/register','/api/register/message'].includes(path))return session.handle()
    const localCheckout=!checkoutOrigin&&!session.authenticated&&!req.headers.authorization
    const customer=match&&match[2]!=='local-pay'&&(session.public||localCheckout)
    const merchant=customer?null:session.authorize()
    const legacy=merchant==='legacy'
    const pool=merchant?accounts.addresses(merchant):[]
    if(path==='/api/wallets'||path==='/api/wallets/message'){
      check(!legacy&&req.method==='POST',405,'Method not allowed')
      const data=await json(req)
      return path.endsWith('/message')?accounts.challenge(merchant,data):accounts.add(merchant,data)
    }
    if(req.method==='GET'&&/^\/api\/report[/?]/.test(path+'?'))
      return merchantReport({db,chain,address,contract:legacy?contract:'',kas,kaspa:pool,owner:accounts.owner,merchant:!legacy})(path)
    if(path==='/api/methods')return {kaspa:pool.length>0,stable:legacy&&!!contract,checkout:checkoutOrigin||null,
      shop:accounts.name(merchant),nextAddress:legacy?undefined:pool.find(a=>!db.prepare('SELECT 1 FROM kas_invoices WHERE recipient=?').get(a))||null}
    if(path==='/api/invoices'){
      if(req.method==='GET')return kas.list(100,pool).concat(!legacy?[]:db.prepare('SELECT * FROM stable_invoices WHERE chain=? AND recipient=? AND contract=? ORDER BY created DESC LIMIT 100').all(chain,address,contract).map(view)).sort((a,b)=>b.created-a.created).slice(0,100)
      check(req.method==='POST',405,'Method not allowed')
      const body=await json(req),raw=req.headers['idempotency-key']
      check(typeof raw==='string'&&/^[a-zA-Z0-9_-]{8,80}$/.test(raw),400,'Missing idempotency key')
      const rid=legacy?raw:merchant+":"+raw
      const orderRef=body.orderRef===undefined?null:body.orderRef
      check(orderRef===null||typeof orderRef==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(orderRef),400,'Invalid order reference')
      check(Object.keys(body).every(k=>['units','token','orderRef'].includes(k))&&['USDT','USDC','KAS'].includes(body.token)&&
        typeof body.units==='string'&&/^[1-9][0-9]{0,11}$/.test(body.units),400,'Expected token and integer units (6 decimals)')
      if(body.token==='KAS'){
        check(!db.prepare('SELECT 1 FROM stable_invoices WHERE requestId=?').get(rid),409,'Idempotency conflict')
        return kas.create(rid,body.units,orderRef,pool,req.headers['x-expected-recipient'])
      }
      check(legacy,403,"KAS only")
      check(!kas.byRequest(rid),409,'Idempotency conflict')
      check(contract,503,'Configure testnet contract and tokens')
      await network()
      await validateDeployment(call,contract,tokens,address)
      const first=Number(await call('eth_blockNumber'))+1
      db.prepare(`INSERT INTO stable_invoices(id,chain,recipient,contract,token,tokenAddress,units,created,firstBlock,requestId,orderRef)
        VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(requestId) DO NOTHING`)
        .run('0x'+randomBytes(32).toString('hex'),chain,address,contract,body.token,tokens[body.token],body.units,Date.now(),first,rid,orderRef)
      const row=db.prepare('SELECT * FROM stable_invoices WHERE requestId=?').get(rid)
      check(row.chain===chain&&row.recipient===address&&row.contract===contract&&row.tokenAddress===tokens[body.token]&&row.units===body.units&&row.orderRef===orderRef,409,'Idempotency conflict')
      if(chain===LOCAL&&!row.tx){
        const data=stable.encodeFunctionData('invoices',[row.id])
        const current=await call('eth_call',{to:contract,data},'latest')
        if(stable.decodeFunctionResult('invoices',current)[1]===0n)
          await localSend(address,contract,calldata(row).registerData)
      }
      return view(row)
    }
    check(match,404,'Not found')
    const k=kas.get(match[1])
    if(k){
      check(!merchant||pool.includes(k.recipient),404,'Invoice not found')
      const shop=accounts.name(accounts.owner(k.recipient)||'legacy')
      if(!match[2]&&req.method==='GET'){
        kas.watch(k.id)
        return {...kas.view(k),shop}
      }
      check(req.method==='POST'&&match[2]==='verify',405,'Verification only')
      return {...await kas.verify(k,(await json(req)).hash),shop}
    }
    const row=(!merchant||legacy)&&get(match[1])
    check(row,404,'Invoice not found')
    if(!match[2]&&req.method==='GET')return view(row)
    check(req.method==='POST'&&match[2],405,'Method not allowed')
    const body=await json(req)
    if(match[2]==='verify')return verify(row,body.hash)
    check(chain===LOCAL&&localPayer&&!row.tx&&!busy.has(row.id),409,'Local payment disabled')
    busy.add(row.id)
    try{
      await network()
      await localSend(localPayer,row.tokenAddress,calldata(row).approveData)
      const hash=await localSend(localPayer,contract,calldata(row).payData)
      return await verify(row,hash)
    }finally{busy.delete(row.id)}
  }
  const checkoutFiles=[['/qr-lib.js','node_modules/qrcode-generator/dist/qrcode.js'],['/invoice-qr.js','invoice-qr.js'],['/checkout','gateway.html'],['/goods-ui.js','goods-ui.js'],['/gateway.js','gateway.js'],['/style.css','style.css'],['/assets/logo.png','assets/logo.png'],['/assets/Onest-var.woff2','assets/Onest-var.woff2']]
  const files=new Map([['/wallet.js','wallet.js'],['/login','login.html'],['/login.js','login.js'],['/dashboard','dashboard.html'],['/dashboard.js','dashboard.js'],['/dashboard.css','dashboard.css'],['/demo','demo.html'],...checkoutFiles])
  function secureHeaders(res){
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    const nonce=randomBytes(18).toString('base64')
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; script-src 'self'"+" 'nonce-"+nonce+"'; form-action 'self'")
    return nonce
  }
  function readAsset(res,file){
    res.setHeader('Content-Type',({html:'text/html; charset=utf-8',js:'text/javascript',css:'text/css',png:'image/png',woff2:'font/woff2'})[file.split('.').pop()])
    return readFileSync(new URL(file,import.meta.url))
  }
  function fail(res,err){
    res.statusCode=err.status||503
    res.setHeader('Content-Type','application/json')
    res.end(JSON.stringify({error:err.status?err.message:'Service unavailable'}))
  }
  const server=createServer(async(req,res)=>{
    const nonce=secureHeaders(res)
    try{
      const session=inspect(req,res)
      if(merchantOrigin)res.setHeader('Strict-Transport-Security','max-age=31536000')
      if(req.url==='/'||(req.url==='/login'&&session.authenticated)||(!session.authenticated&&['/dashboard','/demo'].includes(req.url))){
        res.writeHead(303,{Location:session.authenticated?'/dashboard':'/login'})
        return res.end()
      }
      if(files.has(req.url)){
        const contents=readAsset(res,files.get(req.url))
        if(req.url==='/demo')return res.end(contents.toString().replace('<script>', '<script nonce="'+nonce+'">'))
        return res.end(contents)
      }
      res.setHeader('Content-Type','application/json')
      res.end(JSON.stringify(await api(req,session)))
    }catch(err){fail(res,err)}
  })
  // Customers reach a second listener that has no login, dashboard or merchant API.
  // It answers only for PUBLIC_URL and only for an invoice whose link the caller holds.
  function checkoutServer(){
    const guard=checkoutGuard(checkoutOrigin,check)
    const listener=createServer({headersTimeout:10000,requestTimeout:15000},async(req,res)=>{
      secureHeaders(res)
      res.setHeader('Strict-Transport-Security','max-age=31536000')
      res.setHeader('X-Robots-Tag','noindex, nofollow')
      try{
        guard.inspect(req)
        // Messaging apps may add a query to a shared link. The invoice is in the fragment.
        const file=checkoutFiles.find(([path])=>path===req.url.split('?')[0])?.[1]
        if(file){
          check(req.method==='GET'||req.method==='HEAD',405,'Method not allowed')
          return res.end(readAsset(res,file))
        }
        const match=req.url.match(invoicePath)
        check(match&&match[2]!=='local-pay',404,'Not found')
        check(kas.get(match[1])||get(match[1]),404,'Invoice not found')
        if(match[2])guard.limit(match[1])
        // No session: a merchant route reached from here has nothing to authorize it.
        const result=await api(req,{public:true,authorize(){check(false,404,'Not found')}})
        res.setHeader('Content-Type','application/json')
        res.end(JSON.stringify(result))
      }catch(err){fail(res,err)}
    })
    listener.maxConnections=500
    return listener
  }
  server.checkout=checkoutOrigin?checkoutServer():null
  // Keep checking submitted, matching transactions after the checkout closes.
  let running=false
  const timer=setInterval(async()=>{
    if(running)return
    running=true
    try{
      const batch=db.prepare(`SELECT hash,invoice FROM stable_candidates JOIN stable_invoices ON invoice=id
        WHERE chain=? AND recipient=? AND contract=? ORDER BY added LIMIT 10`).all(chain,address,contract)
      for(const {hash,invoice} of batch){
        if(!server.listening)break
        const row=get(invoice)
        try{
          if(!row.tx && (await verify(row,hash)).status!=='paid'){
            db.prepare('UPDATE stable_candidates SET added=? WHERE hash=?').run(Date.now(),hash)
            continue
          }
        }catch(error){
          if(error.status!==422){
            db.prepare('UPDATE stable_candidates SET added=? WHERE hash=?').run(Date.now(),hash)
            continue
          }
        }
        db.prepare('DELETE FROM stable_candidates WHERE hash=?').run(hash)
      }
    }finally{running=false}
  },20000)
  timer.unref()
  // Kaspa addresses are read on their own, so payments are found with every page closed.
  let sweeping=false
  const kasTimer=setInterval(async()=>{
    if(sweeping||chain===LOCAL)return
    sweeping=true
    try{await kas.sweep()}catch{}finally{sweeping=false}
  },20000)
  kasTimer.unref()
  server.on('close',()=>{
    clearInterval(timer)
    clearInterval(kasTimer)
    server.checkout?.close()
    if(!running&&!sweeping)db.close()
  })
  return server
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const {RPC_URL:url,MERCHANT_KEY:key,RECEIVER:address,PORT=3000,PUBLIC_URL:publicUrl,CHECKOUT_PORT=3001}=process.env
  const {TEST_CONTRACT:contract,TEST_USDT:USDT,TEST_USDC:USDC}=process.env
  const kaspa=(process.env.KASPA_ADDRESSES||'').split(',').map(a=>a.trim()).filter(Boolean)
  const registration=process.env.MERCHANT_REGISTRATION==='1',merchantUrl=process.env.MERCHANT_URL
  check(((registration||merchantUrl||kaspa.length)&&!contract&&!url&&!address)||(contract&&USDT&&USDC),500,'Set TEST_CONTRACT, TEST_USDT and TEST_USDC')
  const server=gateway({url,key,address,contract,kaspa,publicUrl,registration,merchantUrl,tokens:{USDT,USDC}})
  server.listen(Number(PORT),'127.0.0.1',()=>console.log('DRACK Pay http://127.0.0.1:'+PORT))
  // Stays on loopback too: a TLS proxy on this machine forwards PUBLIC_URL to it.
  server.checkout?.listen(Number(CHECKOUT_PORT),'127.0.0.1',()=>console.log('Checkout '+new URL(publicUrl).origin+' -> 127.0.0.1:'+CHECKOUT_PORT))
}

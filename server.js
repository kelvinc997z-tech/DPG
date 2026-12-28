import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes,timingSafeEqual} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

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
export function gateway({url,key,address,chain=SEPOLIA,file='gateway.sqlite',localPayer}){
  check(typeof key==='string'&&key.length>=32,500,'Set MERCHANT_KEY (32+ characters)')
  check(/^0x[a-fA-F0-9]{40}$/.test(address)&&BigInt(address)>0n,500,'Set RECEIVER')
  check(chain===LOCAL?new URL(url).hostname==='127.0.0.1':chain===SEPOLIA&&new URL(url).protocol==='https:',500,'Invalid network')
  address=address.toLowerCase()
  const db=new DatabaseSync(file)
  db.exec(`CREATE TABLE IF NOT EXISTS invoices(
    id TEXT PRIMARY KEY, chain TEXT NOT NULL, recipient TEXT NOT NULL, wei TEXT NOT NULL,
    created INTEGER NOT NULL, firstBlock INTEGER NOT NULL, requestId TEXT UNIQUE NOT NULL,
    tx TEXT UNIQUE, paidAt INTEGER, blockHash TEXT)`)
  db.exec(`CREATE TABLE IF NOT EXISTS candidates(
    invoice TEXT NOT NULL, hash TEXT PRIMARY KEY, added INTEGER NOT NULL)`)
  const call=(m,...args)=>rpc(url,m,args)
  const network=async()=>check(await call('eth_chainId')===chain,503,'Wrong RPC network')
  const get=id=>db.prepare('SELECT * FROM invoices WHERE id=? AND chain=? AND recipient=?').get(id,chain,address)
  function view(row){
    const {requestId,...item}=row
    return {...item,status:item.paidAt?'paid':'pending',local:!!localPayer&&chain===LOCAL}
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
    check(tx.hash===hash&&tx.chainId===chain&&tx.to?.toLowerCase()===address&&
      tx.input===row.id&&BigInt(tx.value)===BigInt(row.wei),422,'Payment mismatch')
    db.prepare('INSERT OR IGNORE INTO candidates VALUES(?,?,?)').run(row.id,hash,Date.now())
    const receipt=await call('eth_getTransactionReceipt',hash)
    if(!receipt)return {...view(row),status:'confirming',tx:hash}
    check(receipt.status==='0x1'&&receipt.transactionHash===hash&&receipt.blockHash===tx.blockHash&&
      receipt.blockNumber===tx.blockNumber&&Number(receipt.blockNumber)>=row.firstBlock,422,'Invalid receipt')
    const final=await call('eth_getBlockByNumber',chain===LOCAL?'latest':'finalized',false)
    if(!final||BigInt(final.number)<BigInt(receipt.blockNumber))return {...view(row),status:'confirming',tx:hash}
    const block=await call('eth_getBlockByNumber',receipt.blockNumber,false)
    check(block?.hash===receipt.blockHash&&block.transactions.includes(hash),409,'Block changed')
    db.prepare('UPDATE invoices SET tx=?,paidAt=?,blockHash=? WHERE id=? AND tx IS NULL')
      .run(hash,Date.now(),block.hash,row.id)
    const updated=get(row.id)
    check(updated.tx===hash,409,'Already paid')
    return view(updated)
  }
  const busy=new Set()
  async function api(req){
    const path=req.url
    const match=path.match(/^\/api\/invoices\/(0x[a-f0-9]{64})(?:\/(verify|local-pay))?$/)
    if(!match||match[2]==='local-pay'){
      const token=Buffer.from(req.headers.authorization||''),expected=Buffer.from('Bearer '+key)
      check(token.length===expected.length&&timingSafeEqual(token,expected),401,'Unauthorized')
    }
    if(path==='/api/invoices'){
      if(req.method==='GET')return db.prepare('SELECT * FROM invoices WHERE chain=? AND recipient=? ORDER BY created DESC LIMIT 100').all(chain,address).map(view)
      check(req.method==='POST',405,'Method not allowed')
      const body=await json(req),rid=req.headers['idempotency-key']
      check(typeof rid==='string'&&/^[a-zA-Z0-9_-]{8,80}$/.test(rid),400,'Missing idempotency key')
      check(Object.keys(body).length===1&&typeof body.wei==='string'&&/^[1-9][0-9]{0,17}$/.test(body.wei),400,'Expected wei string below 1 ETH')
      await network()
      const first=Number(await call('eth_blockNumber'))+1
      db.prepare('INSERT INTO invoices(id,chain,recipient,wei,created,firstBlock,requestId) VALUES(?,?,?,?,?,?,?) ON CONFLICT(requestId) DO NOTHING')
        .run('0x'+randomBytes(32).toString('hex'),chain,address,body.wei,Date.now(),first,rid)
      const row=db.prepare('SELECT * FROM invoices WHERE requestId=?').get(rid)
      check(row.chain===chain&&row.recipient===address&&row.wei===body.wei,409,'Idempotency conflict')
      return view(row)
    }
    check(match,404,'Not found')
    const row=get(match[1])
    check(row,404,'Invoice not found')
    if(!match[2]&&req.method==='GET')return view(row)
    check(req.method==='POST'&&match[2],405,'Method not allowed')
    const body=await json(req)
    if(match[2]==='verify')return verify(row,body.hash)
    check(chain===LOCAL&&localPayer&&!row.tx&&!busy.has(row.id),409,'Local payment disabled')
    busy.add(row.id)
    try{
      await network()
      const hash=await call('eth_sendTransaction',{from:localPayer,to:address,data:row.id,value:'0x'+BigInt(row.wei).toString(16)})
      return await verify(row,hash)
    }finally{busy.delete(row.id)}
  }
  const files=new Map([['/','gateway.html'],['/checkout','gateway.html'],['/demo','index.html'],['/gateway.js','gateway.js'],['/style.css','style.css'],['/assets/logo.png','assets/logo.png'],['/assets/Onest-var.woff2','assets/Onest-var.woff2']])
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; script-src 'self'"+(req.url==='/demo'?" 'unsafe-inline'":""))
    try{
      if(files.has(req.url)){
        const file=files.get(req.url)
        res.setHeader('Content-Type',({html:'text/html; charset=utf-8',js:'text/javascript',css:'text/css',png:'image/png',woff2:'font/woff2'})[file.split('.').pop()])
        return res.end(readFileSync(new URL(file,import.meta.url)))
      }
      res.setHeader('Content-Type','application/json')
      res.end(JSON.stringify(await api(req)))
    }catch(err){
      res.statusCode=err.status||503
      res.end(JSON.stringify({error:err.status?err.message:'Service unavailable'}))
    }
  })
  // Keep checking submitted, matching transactions after the checkout closes.
  let running=false
  const timer=setInterval(async()=>{
    if(running)return
    running=true
    try{
      const batch=db.prepare(`SELECT hash,invoice FROM candidates JOIN invoices ON invoice=id
        WHERE chain=? AND recipient=? ORDER BY added LIMIT 10`).all(chain,address)
      for(const {hash,invoice} of batch){
        if(!server.listening)break
        const row=get(invoice)
        try{
          if(!row.tx && (await verify(row,hash)).status!=='paid'){
            db.prepare('UPDATE candidates SET added=? WHERE hash=?').run(Date.now(),hash)
            continue
          }
        }catch(error){
          if(error.status!==422){
            db.prepare('UPDATE candidates SET added=? WHERE hash=?').run(Date.now(),hash)
            continue
          }
        }
        db.prepare('DELETE FROM candidates WHERE hash=?').run(hash)
      }
    }finally{running=false}
  },20000)
  timer.unref()
  server.on('close',()=>{clearInterval(timer);if(!running)db.close()})
  return server
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const {RPC_URL:url,MERCHANT_KEY:key,RECEIVER:address,PORT=3000}=process.env
  gateway({url,key,address}).listen(Number(PORT),'127.0.0.1',()=>console.log('Sepolia http://127.0.0.1:'+PORT))
}

import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'

// Run the Worker routes in Node with a private SQLite DB and no network.
const hook=registerHooks({resolve(specifier,context,next){
  const code=specifier==='cloudflare:workers'?'export class DurableObject {}':
    specifier==='./files.js'?'export default {"login.html":"bG9naW4="}':null
  return code?{shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(code)}:next(specifier,context)
}})
const {default:worker,Gateway}=await import('./worker.js')
hook.deregister()

test('Worker protects per-merchant BSC invoices, reports and sessions',async t=>{
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  const api=Object.create(Gateway.prototype)
  api.db={prepare:s=>sql.prepare(s),exec:(s,...args)=>sql.prepare(s).run(...args)}
  // Use real stores with SQLite, bypassing only Cloudflare storage bindings.
  const {merchants}=await import('../merchants.js')
  const {kaspaStore}=await import('../kaspa.js')
  const {bscStore}=await import('../bsc.js')
  api.accounts=merchants(sql,[],assert.ok)
  api.kas=kaspaStore(sql,[],api.accounts.owner)
  api.bsc=bscStore(sql)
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
  const login=await request('/api/login',{key})
  assert.match(login.headers.get('Set-Cookie'),/Max-Age=43200/)
  cookie=login.headers.get('Set-Cookie').split(';')[0]
  assert.equal((await request('/login')).headers.get('Location'),'/dashboard')
  const methods=await (await request('/api/methods')).json()
  assert.equal(methods.bscAddress,addr)
  assert.equal(methods.nextAddress,null)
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
  const checkout=await (await request(path,null,{},pay)).json()
  assert.deepEqual(checkout,{...invoice,shop:'Alpha'})
  sql.prepare('UPDATE sessions SET merchant=?').run(second)
  assert.equal((await request(path)).status,404)
  assert.equal((await (await request('/api/report')).json()).assets[1].open.count,0)
  assert.equal((await request('/api/logout',{})).status,200)
  assert.equal((await request('/login')).status,200)
  assert.equal((await request('/api/methods')).status,401)
})

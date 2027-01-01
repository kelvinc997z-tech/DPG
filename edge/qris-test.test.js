import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {Script} from 'node:vm'
import {world,body,testFiles} from './world.js'
import {checkQrisTest} from '../tools/qris-check.js'

const base = '/api/qris/test'
const start = {'Idempotency-Key':'test-order-0001'}
const price = {amount:27500}
async function setup(t) {
  const w = await world(t)
  const shop = w.shop('first','First','0x'+'1'.repeat(40))
  const other = w.shop('other','Other','0x'+'2'.repeat(40))
  const key = async scope => (await body(await shop('/api/business/developers',{scope,name:'QR test'}))).secret
  return {...w,shop,other,key}
}
test('merchant creates one test order, buyer watches, no payment can be fulfilled', async t => {
  const w = await setup(t)
  const calls = []
  t.mock.method(globalThis,'fetch',async url => { calls.push(url); throw Error('Unexpected provider') })
  const created = await w.shop(base,price,start)
  assert.equal(created.status,201)
  const row = await created.json()
  assert.match(row.id,/^qt_[a-f0-9]{32}$/)
  assert.equal(row.checkout,'https://pay.drackpay.online/qris/test#'+row.id)
  assert.deepEqual([row.sandbox,row.mode,row.amount,row.currency,row.status],[true,'internal',27500,'IDR','test_pending'])
  const path = base + '/' + row.id
  assert.deepEqual(await body(await w.shop(base,price,start)), row)
  assert.equal((await w.shop(base,{amount:30000},start)).status,409)
  assert.equal((await w.shop('/api/qris')).status,404)
  assert.equal((await w.shop('/api/qris',price,start)).status,404)
  assert.equal((await w.call('pay',{},base)).status,404)
  assert.equal((await w.call('pay',{},path,{outcome:'success'})).status,404)
  const preview = () => w.call('pay',{},path)
  assert.deepEqual(await body(await preview()), row)
  assert.ok(!('merchant' in row) && !('request' in row) && !('providerId' in row))
  assert.equal((await w.other(path)).status,404)
  assert.equal((await w.other(path,{outcome:'success'})).status,404)
  assert.equal((await w.shop(path,{outcome:'paid'})).status,400)
  const success = await body(await w.shop(path,{outcome:'success'}))
  assert.equal(success.status,'test_success')
  assert.deepEqual(await body(await preview()),success)
  assert.deepEqual(await body(await w.shop(path,{outcome:'success'})),success)
  assert.equal((await w.shop(path,{outcome:'failed'})).status,409)
  assert.deepEqual((await body(await w.shop(base))).orders,[success])
  assert.deepEqual((await body(await w.other(base))).orders,[])
  for (const table of ['qris_sandbox','kas_purchase_tests','qris_watch','deliveries','kas_orders','bsc_invoices'])
    assert.equal(w.sql.prepare('SELECT count(*) n FROM '+table).get().n,0,table)
  assert.deepEqual(calls,[])
})
test('only sessions and scoped test keys can change their own simulations', async t => {
  const w = await setup(t)
  const send = (secret,path,data) => w.call('merchant',{...start,Authorization:'Bearer '+secret},path,data)
  assert.equal((await w.call('merchant',start,base,price)).status,401)
  assert.equal((await w.call('merchant',{...start,Origin:'https://example.org'},base,price)).status,403)
  for (const scope of ['write','read']) {
    const secret=await w.key(scope)
    assert.equal((await send(secret,base,price)).status,403)
    assert.equal((await send(secret,base)).status,403)
  }
  const key=await w.key('test')
  const created=await send(key,base,price)
  assert.equal(created.status,201)
  const row=await created.json(),path=base+'/'+row.id
  assert.equal((await body(await send(key,path))).id,row.id)
  assert.equal((await send(key,'/api/qris',price)).status,403)
  assert.equal((await body(await send(key,path,{outcome:'cancelled'}))).status,'test_cancelled')
  w.sql.exec("INSERT INTO merchant_freezes VALUES('first',1,'review')")
  assert.equal((await send(key,path)).status,423)
  assert.equal((await send(key,base,price)).status,423)
  assert.equal((await w.call('pay',{},path)).status,423)
})
test('test limits, error cases, automatic expiry and 24-hour visibility',async t=>{
  const w=await setup(t)
  for (const amount of [1499,10000001,2000.5,'27500',null])
    assert.equal((await w.shop(base,{amount},start)).status,400)
  assert.equal((await w.shop(base,{...price,status:'paid'},start)).status,400)
  assert.equal((await w.shop(base,price)).status,400)
  for(const outcome of ['failed','expired']) {
    const row=await (await w.shop(base,price,{'Idempotency-Key':'outcome-'+outcome})).json()
    assert.equal((await body(await w.shop(base+'/'+row.id,{outcome}))).status,'test_'+outcome)
  }
  const row=await (await w.shop(base,price,start)).json(),path=base+'/'+row.id
  await w.until(row.created+900000)
  assert.equal((await w.shop(path,{outcome:'success'})).status,409)
  assert.equal((await body(await w.shop(path))).status,'test_expired')
  await w.until(row.created+86400000)
  assert.equal((await w.shop(path)).status,404)
  assert.deepEqual((await body(await w.shop(base))).orders,[])
})
test('test screens load local scripts and render without a live payment URL',()=>{
  const source=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8')
  for (const script of ['qris-test.js','qris-ui.js']) new Script(source(script))
  const html=source('qris-test.html')
  for (const [,id] of source('qris-test.js').matchAll(/\bel\('([^']+)'\)/g))
    assert.ok(html.includes('id="'+id+'"'),id)
  assert.match(html,/SIMULASI · TANPA DANA/)
  assert.doesNotMatch(html,/https?:\/\//)
})

test('packaged QRIS test pages, scripts, login redirect and anonymous boundaries',async t=>{
  // The build emits edge/files.js just as it does during deployment.
  await import('./build.js')
  const files=(await import('./files.js?packaged')).default
  Object.assign(testFiles,files)
  const w=await setup(t)
  await checkQrisTest(url=>{
    const {hostname,pathname,search}=new URL(url)
    return w.call(hostname.split('.')[0],{},pathname+search)
  })
  const page=await w.shop('/qris/test')
  assert.equal(page.status,200)
  assert.match(await page.text(),/SIMULASI · TANPA DANA/)
  assert.match(await (await w.shop('/dashboard')).text(),/href="\/qris\/test"/)
})

test('test references stay private and unique per merchant, including across retries and expiry', async t=>{
  const w=await setup(t)
  const invoice={...price,orderRef:'INV-01_abc.1'}
  const row=await (await w.shop(base,invoice,start)).json()
  assert.equal(row.orderRef,invoice.orderRef)
  assert.deepEqual(await body(await w.shop(base,invoice,start)),row)
  const path=base+'/'+row.id
  assert.equal((await body(await w.shop(path))).orderRef,invoice.orderRef)
  assert.equal((await body(await w.call('pay',{},path))).orderRef,undefined)
  assert.equal((await w.shop(base,price,start)).status,409)
  assert.equal((await w.shop(base,{...invoice,orderRef:'other'},start)).status,409)
  assert.equal((await w.shop(base,invoice,{'Idempotency-Key':'another-order'})).status,409)
  assert.equal((await w.other(base,invoice,start)).status,201)
  assert.equal((await w.other(path)).status,404)
  assert.equal((await body(await w.shop(path,{outcome:'success'}))).orderRef,invoice.orderRef)
  assert.equal((await body(await w.call('pay',{},path))).orderRef,undefined)
  for (const orderRef of [null,'',0,{},'=2+3','-1','@test','+1','a,b','a\nb','z'.repeat(49)])
    assert.equal((await w.shop(base,{...price,orderRef},start)).status,400)
  await w.until(row.created+86400000)
  assert.equal((await w.shop(base,invoice,start)).status,201)
})

test('migrating existing test orders keeps data and supports all 100 rows for the merchant view',async t=>{
  const {qrisTest}=await import('./qris-test.js')
  const w=await setup(t)
  w.sql.exec('DROP TABLE qris_test_orders')
  w.sql.exec('CREATE TABLE qris_test_orders(id TEXT PRIMARY KEY,merchant TEXT,request TEXT,amount INTEGER,created INTEGER,outcome TEXT,changed INTEGER, UNIQUE(merchant,request))')
  const insert=w.sql.prepare('INSERT INTO qris_test_orders VALUES(?,?,?,?,?,NULL,NULL)')
  for (let i=0;i<100;i++) insert.run('qt_'+String(i).padStart(32,'0'),'first','legacy-'+i,1500,Date.now()-i)
  for (let i=0;i<2;i++) qrisTest(w.sql)
  const list=async suffix=>(await body(await w.shop(base+suffix))).orders
  assert.equal((await list('')).length,50)
  const all=await list('?limit=100')
  assert.equal(all.length,100)
  assert.equal(all[99].orderRef,undefined)
  assert.deepEqual((await body(await w.other(base+'?limit=100'))).orders,[])
  assert.equal((await w.shop(base,price,start)).status,429)
})

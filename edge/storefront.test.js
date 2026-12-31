import {test} from 'node:test'
import assert from 'node:assert/strict'
import {world,body} from './world.js'
const api='/api/business/storefront'
const claim=name=>({action:'claim',name})

test('Store names are unique, reserved, tenant scoped and protected against cross-origin requests',async t=>{
  const {shop,call}=await world(t)
  const a=shop('a','A','kaspa:a'),b=shop('b','B','kaspa:b')
  assert.equal((await call('merchant',{},api,claim('foo'))).status,401)
  assert.equal((await a(api,claim('foo'),{Origin:'https://other.example'})).status,403)
  for(const name of ['admin','merchant','PAY','beatrice','www','send','rsend','drackpay','foo.bar','foo-','xn--foo','<script>','a'.repeat(33)]){
    assert.equal((await a(api,claim(name))).status,400,name)
  }
  assert.deepEqual(await body(await a(api,claim(' Kopi-Senja '))),{name:'kopi-senja',enabled:1})
  assert.equal((await b(api,claim('kopi-senja'))).status,409)
  assert.equal((await a(api,claim('other'))).status,409)
  assert.deepEqual(await body(await b(api)),{})
  for(const path of ['/admin','/dashboard','/api/business/storefront','/api/invoices']){
    assert.equal((await call('kopi-senja',{},path)).status,404)
  }
  assert.equal((await call('kopi-senja',{},'/',{})).status,404)
})

test('Only published products appear on both store URLs, hiding and freezing close both',async t=>{
  const {shop,call,sql}=await world(t)
  const a=shop('a','A & B','kaspa:a'),b=shop('b','B','kaspa:b')
  await body(await a(api,claim('senja')))
  async function product(client,name,published){
    const {id}=await body(await client('/api/business/products',{name,token:'KAS',units:'123456789'}))
    if(published)await body(await client('/api/business/orders',{id,published}))
    return id
  }
  const id=await product(a,'<img src=x>',true)
  await product(a,'unpublished',false)
  await product(b,'elsewhere',true)
  const pages=()=>Promise.all([call('senja',{},'/'),call('pay',{},'/toko/senja')])
  for(const r of await pages()){
    assert.equal(r.status,200)
    const page=await r.text()
    assert.match(page,/A &amp; B/)
    assert.ok(page.includes('https://drackpay.online/store.css'))
    assert.ok(page.includes('id="world"'))
    assert.ok(!page.includes('<fieldset'))
    assert.ok(r.headers.get('Content-Security-Policy').includes('https://drackpay.online/globe.js'))
    assert.match(page,/1\.23456789 KAS/)
    assert.ok(page.includes('https://pay.drackpay.online/product#'+id))
    assert.doesNotMatch(page,/unpublished|elsewhere|<img|kaspa:a/)
  }
  await body(await a(api,{action:'visibility',enabled:false}))
  for(const r of await pages())assert.equal(r.status,404)
  assert.equal((await b(api,claim('senja'))).status,409)
  await body(await a(api,{action:'visibility',enabled:true}))
  sql.exec("INSERT INTO merchant_freezes VALUES('a',123,'hold')")
  for(const r of await pages())assert.equal(r.status,404)
})

test('The storefront route preserves the original Beatrice and www requests',async t=>{
  const {call}=await world(t)
  t.mock.method(globalThis,'fetch',async req=>new Response(req.url,{status:200}))
  for(const host of ['beatrice','www']){
    const response=await call(host,{},'/')
    assert.equal(await response.text(),'https://'+host+'.drackpay.online/')
  }
})

test('Beatrice only appends the theme to a complete stylesheet',async t=>{
  const {call}=await world(t)
  const upstream=t.mock.method(globalThis,'fetch',async req=>{
    assert.equal(req.headers.get('if-none-match'),null)
    return new Response('original',{headers:{'content-type':'text/css; charset=utf-8',etag:'"old"'}})
  })
  const css=await call('beatrice',{'If-None-Match':'"old"'},'/gaya.css?v=nunito1')
  assert.equal(await css.text(),'original\n.store{}')
  assert.equal(css.headers.get('etag'),null)
  for(const response of [new Response('html'),new Response('error',{status:503,headers:{'content-type':'text/css'}})]){
    upstream.mock.mockImplementationOnce(async()=>response)
    assert.equal(await call('beatrice',{},'/gaya.css'),response)
  }
  upstream.mock.mockImplementation(async req=>new Response(req.method+' '+new URL(req.url).pathname+' '+await req.text()))
  assert.equal(await (await call('beatrice',{},'/p/example',{x:1})).text(),'POST /p/example {"x":1}')
  for(const path of ['/skrip.js','/download/example'])assert.equal(await (await call('beatrice',{},path)).text(),'GET '+path+' ')
})

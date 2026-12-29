import {test} from 'node:test'
import assert from 'node:assert/strict'
import {world,body,start} from './world.js'

const kaspa='kaspa:qpumuen7l8wthtz45p3ftn58pvrs9xlumvkuu2xet8egzkcklqtes4ypce9sf',day=86400000
async function setup(t){
  const w=await world(t),api=w.shop('m','Kopi Senja',kaspa)
  let n=0
  const products=d=>api('/api/business/products',d)
  const create=async(kind,extra={})=>(await body(await products({name:'Voucher',token:'KAS',units:'500',digital:kind,...extra}))).id
  const buy=(product,ref='A-'+ ++n,units='500')=>api('/api/invoices',{token:'KAS',units,orderRef:ref,product},{'Idempotency-Key':'rid-'+ref+'-000','X-Expected-Recipient':kaspa})
  const open=id=>w.call('pay',{},'/api/goods',{id})
  // Payment as the Worker learns of it, through the same call every checker makes.
  const paid=id=>{w.pay(id);w.gateway.biz.emit('m',w.gateway.kas.view(w.gateway.kas.get(id)))}
  return {...w,api,products,create,buy,open,paid}
}

test('Each code goes to one paid invoice, and never before the payment',async t=>{
  const w=await setup(t),id=await w.create('codes')
  assert.equal((await w.buy(id)).status,409,'nothing in stock')
  assert.deepEqual(await body(await w.products({action:'codes',id,codes:['AAA','BBB','AAA',' CCC ']})),{added:3,skipped:1})
  const made=[]
  // Same price on one wallet: each is paid before the next is made.
  for(let i=0;i<2;i++){
    const invoice=await body(await w.buy(id))
    assert.equal(invoice.product,'Voucher')
    assert.match(invoice.paymentTag,/^44504701[a-f0-9]{32}$/)
    assert.deepEqual(await body(await w.open(invoice.id)),{name:'Voucher',state:'locked',content:null})
    w.paid(invoice.id)
    made.push(invoice.id)
  }
  const first=await body(await w.open(made[0])),second=await body(await w.open(made[1]))
  assert.deepEqual([first.content,second.content],['AAA','BBB'])
  assert.equal((await body(await w.open(made[0]))).content,'AAA','the same code on every visit')
  const seen=await body(await w.call('pay',{},'/api/invoices/'+made[0]))
  assert.equal(seen.product,'Voucher')
  assert.ok(!JSON.stringify(seen).includes('AAA'),'the invoice itself never carries the code')
  assert.deepEqual((await body(await w.products({action:'orders',id}))).map(o=>o.content).sort(),['AAA','BBB'])
  const [product]=await body(await w.products())
  assert.deepEqual([product.free,product.sold,product.held,product.short],[1,2,0,0])
  // Removing the product keeps what was sold readable.
  await body(await w.products({action:'remove',id}))
  assert.equal((await body(await w.open(made[1]))).content,'BBB')
  assert.equal((await w.open('0x'+'0'.repeat(64))).status,404)
  assert.equal((await w.open('x')).status,404)
})

test('An open order holds one code for a day, and a late payer gets the next one added',async t=>{
  const w=await setup(t),id=await w.create('codes')
  await body(await w.products({action:'codes',id,codes:['ONLY']}))
  const slow=await body(await w.buy(id,'slow'))
  assert.equal((await body(await w.buy(id,'slow'))).id,slow.id,'a retry returns the same invoice')
  // Another price path: the only code is held, so no second order.
  assert.equal((await w.buy(id,'other')).status,409)
  assert.equal((await w.products({action:'remove',id})).status,409)
  assert.equal((await w.products({action:'clear',id})).status,409)
  await w.until(start+2*day)
  w.sql.prepare('UPDATE kas_orders SET units=501 WHERE id=?').run(slow.id) // Frees the amount for the next order.
  const quick=await body(await w.buy(id,'quick'))
  w.paid(quick.id)
  assert.equal((await body(await w.open(quick.id))).content,'ONLY')
  w.paid(slow.id)
  assert.equal((await body(await w.open(slow.id))).state,'short')
  assert.equal((await body(await w.products()))[0].short,1)
  assert.equal((await body(await w.api('/api/business/attention'))).goods,1)
  assert.equal((await w.products({action:'remove',id})).status,409)
  await body(await w.products({action:'codes',id,codes:['LATE']}))
  assert.equal((await body(await w.products()))[0].short,0)
  assert.equal((await body(await w.api('/api/business/attention'))).goods,0)
  assert.equal((await body(await w.open(slow.id))).content,'LATE')
})

test('The price is fixed, other shops see nothing, and bad input is refused',async t=>{
  const w=await setup(t),id=await w.create('text',{content:'https://example.com/file\nSandi: kopi'})
  assert.equal((await w.buy(id,'cheap','1')).status,409)
  assert.equal((await w.buy('nope')).status,404)
  const other=w.shop('z','Lain','kaspa:other')
  assert.equal((await other('/api/invoices',{token:'KAS',units:'500',orderRef:'Z-1',product:id},{'Idempotency-Key':'other-shop','X-Expected-Recipient':'kaspa:other'})).status,404)
  for(const d of [{action:'text',id,content:'x'},{action:'orders',id},{action:'codes',id,codes:['a']},{action:'clear',id}])
    assert.equal((await other('/api/business/products',d)).status,404)
  assert.equal((await w.products({name:'x',token:'KAS',units:'5',digital:'file'})).status,400)
  assert.equal((await w.products({name:'x',token:'KAS',units:'5',digital:'text',content:'\u0001'})).status,400)
  const codes=await w.create('codes')
  for(const list of [[],['a\nb'],[''],['x'.repeat(201)],'abc',[1]])assert.equal((await w.products({action:'codes',id:codes,codes:list})).status,400)
  const invoice=await body(await w.buy(id))
  assert.equal((await w.buy(codes,invoice.orderRef)).status,409,'a retry cannot attach a different product')
  await body(await w.products({action:'text',id,content:'https://example.com/new'}))
  w.paid(invoice.id)
  assert.equal((await body(await w.open(invoice.id))).content,'https://example.com/new')
  await body(await w.products({action:'text',id,content:'https://example.com/newer'}))
  assert.equal((await body(await w.open(invoice.id))).content,'https://example.com/new','what a buyer received does not change')
  // A plain product works as before.
  await body(await w.products({name:'Kopi',token:'KAS',units:'7'}))
  assert.equal((await body(await w.products())).find(p=>p.name==='Kopi').digital,undefined)
})

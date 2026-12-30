import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {PublicKey} from 'kaspa-wasm'
import {CONFIRMATIONS,kaspaStore} from './kaspa.js'

const keys=['0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
  '02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5']
const [address,other]=keys.map(key=>new PublicKey(key).toAddress(0).toString())
const id=letter=>letter.repeat(64)
const KAS=100000000

// A stand-in for the two api.kaspa.org views the gateway reads.
function setup(t,{pool=[address],db=new DatabaseSync(':memory:')}={}){
  t.after(()=>db.close())
  const chain={tip:1000,txs:[],down:false,busy:false,calls:0,spent:0}
  t.mock.method(globalThis,'fetch',async url=>{
    chain.calls++
    const {origin,pathname,searchParams}=new URL(url)
    assert.equal(origin,'https://api.kaspa.org')
    if(chain.down)return new Response('',{status:500})
    if(chain.busy)return new Response('',{status:429,headers:{'retry-after':'94'}})
    if(pathname==='/info/virtual-chain-blue-score')return Response.json({blueScore:chain.tip})
    const one=pathname.match(/^\/transactions\/(.+)$/)?.[1]
    if(one){
      const tx=chain.txs.find(x=>x.transaction_id===one)
      return tx?Response.json(tx):new Response('',{status:404})
    }
    const target=pathname.match(/^\/addresses\/(.+)\/full-transactions-page$/)[1]
    const touches=chain.txs.filter(tx=>tx.outputs.some(o=>o.script_public_key_address===target)||
      tx.inputs.some(i=>i.previous_outpoint_address===target))
    const limit=Number(searchParams.get('limit')), before=Number(searchParams.get('before')||Infinity)
    chain.spent+=limit+1
    const rest=touches.filter(tx=>tx.block_time<before), page=rest.slice(0,limit)
    return Response.json(page,{headers:rest.length>limit?{'x-next-page-before':String(page.at(-1).block_time)}:{}})
  })
  let clock=Date.now()
  let sent=0
  function pay(name,amount,{to=address,score=chain.tip+1,...rest}={}){
    const tx={transaction_id:id(name),block_time:clock+ ++sent,is_accepted:true,subnetwork_id:'0'.repeat(40),
      inputs:[{previous_outpoint_hash:id('0'),previous_outpoint_index:'0',previous_outpoint_address:'kaspa:customer'}],
      accepting_block_hash:id('e'),accepting_block_blue_score:score,
      outputs:[{index:0,script_public_key_address:to,amount},{index:1,script_public_key_address:'kaspa:customer',amount:5}],...rest}
    chain.txs.unshift(tx)
    return tx
  }
  const store=kaspaStore(db,pool)
  const read=row=>store.view(store.get(row.id))
  // Moves the clock as well, because a sweep leaves recently read invoices alone.
  t.mock.method(Date,'now',()=>clock)
  const sweep=async(ms=20000)=>{clock+=ms;await store.sweep()}
  return {chain,db,store,pay,read,sweep}
}

// One round of the search, for one order.
const detect=async(store,id)=>(await store.find([{id}])).found.get(id).row

test('KAS is paid at 1200 confirmations, not one block earlier',async t=>{
  const {chain,store,pay,read,sweep}=setup(t)
  assert.equal(CONFIRMATIONS,1200)
  const row=await store.create('order-01',String(KAS))
  assert.deepEqual(await store.create('order-01',String(KAS)),row)
  await assert.rejects(store.create('order-01','5'),/Idempotency/)
  await assert.rejects(store.create('order-02',String(KAS)),/unused/)
  await sweep()
  assert.equal(read(row).status,'pending')
  pay('a',KAS)
  await sweep()
  assert.equal(read(row).status,'confirming')
  chain.tip=1001+1199
  await sweep()
  assert.equal(read(row).status,'confirming')
  assert.equal(read(row).payments[0].confirmations,1199)
  chain.tip++
  await sweep()
  const paid=read(row)
  assert.equal(paid.status,'paid')
  assert.equal(paid.tx,id('a'))
  assert.equal(paid.missing+paid.excess,'00')
})

test('A short payment is recorded and the remainder completes the invoice',async t=>{
  const {chain,store,pay,read,sweep}=setup(t)
  const row=await store.create('order-01',String(KAS))
  pay('a',0.4*KAS)
  await sweep()
  assert.equal(read(row).status,'underpaid')
  assert.equal(read(row).received,String(0.4*KAS))
  assert.equal(read(row).missing,String(0.6*KAS))
  chain.tip+=5000
  await sweep()
  assert.equal(read(row).status,'underpaid','confirmations never turn a short payment into a paid invoice')
  pay('b',0.6*KAS)
  await sweep()
  assert.equal(read(row).status,'confirming')
  chain.tip+=1201
  await sweep()
  assert.equal(read(row).status,'paid')
  assert.equal(read(row).payments.length,2)
})

test('Overpayment and a second payment after paid are shown as excess',async t=>{
  const {chain,store,pay,read,sweep}=setup(t)
  const row=await store.create('order-01',String(KAS))
  pay('a',1.5*KAS)
  chain.tip+=1201
  await sweep()
  assert.equal(read(row).status,'paid')
  assert.equal(read(row).excess,String(0.5*KAS))
  const {paidAt}=read(row)
  pay('b',KAS)
  await sweep()
  assert.equal(read(row).status,'paid')
  assert.equal(read(row).excess,String(1.5*KAS))
  assert.equal(read(row).payments[1].status,'confirming')
  assert.equal(read(row).paidAt,paidAt)
})

test('Several outputs in one transaction count together, and one transaction can pay two invoices',async t=>{
  const {store,pay,read,sweep}=setup(t,{pool:[address,other]})
  const a=await store.create('order-01',String(KAS)), b=await store.create('order-02','7')
  pay('a',0,{outputs:[{index:0,script_public_key_address:address,amount:KAS/2},
    {index:1,script_public_key_address:address,amount:KAS/2},{index:2,script_public_key_address:other,amount:7}]})
  await sweep()
  assert.equal(read(a).received,String(KAS))
  assert.equal(read(b).received,'7')
})

test('Change returned to the invoice address is not a customer payment',async t=>{
  const {chain,store,pay,read,sweep}=setup(t)
  const row=await store.create('order-01',String(KAS))
  pay('a',0.6*KAS)
  chain.tip+=1300
  await sweep()
  const input={previous_outpoint_hash:id('a'),previous_outpoint_index:'0'}
  pay('b',0.5*KAS,{inputs:[{...input,previous_outpoint_address:address}]})
  // The indexer may leave the address of an input out. The outpoint still gives it away.
  pay('c',0.5*KAS,{inputs:[{...input,previous_outpoint_address:null}]})
  chain.tip+=1300
  await sweep()
  assert.equal(read(row).status,'underpaid')
  assert.equal(read(row).received,String(0.6*KAS))
})

test('Transactions that are not accepted, not native or older than the invoice do not count',async t=>{
  const {chain,store,pay,read,sweep}=setup(t)
  pay('d',KAS,{score:1000})
  const row=await store.create('order-01',String(KAS))
  pay('a',KAS,{is_accepted:false,accepting_block_hash:null,accepting_block_blue_score:null})
  pay('b',KAS,{subnetwork_id:'01'+'0'.repeat(38)})
  pay('c',KAS,{inputs:[]})
  chain.tip+=5000
  await sweep()
  assert.equal(read(row).status,'pending')
  await assert.rejects(store.verify(store.get(row.id),id('a')),/not accepted/)
  await assert.rejects(store.verify(store.get(row.id),id('d')),/predates/)
})

test('A reorganisation removes an unconfirmed payment and allows a replacement',async t=>{
  const {chain,store,pay,read,sweep}=setup(t)
  const row=await store.create('order-01',String(KAS))
  const lost=pay('a',KAS)
  await sweep()
  assert.equal(read(row).status,'confirming')
  Object.assign(lost,{is_accepted:false,accepting_block_hash:null,accepting_block_blue_score:null})
  await sweep()
  assert.equal(read(row).status,'pending')
  assert.equal(read(row).received,'0')
  pay('b',KAS)
  chain.tip+=1201
  await sweep()
  assert.equal(read(row).status,'paid')
  assert.equal(read(row).tx,id('b'))
  // Accepted again in a later block: depth restarts from that block.
  Object.assign(lost,{is_accepted:true,accepting_block_hash:id('f'),accepting_block_blue_score:chain.tip})
  await sweep()
  assert.equal(read(row).payments.find(p=>p.tx===id('a')).confirmations,0)
})

test('An indexer outage changes nothing and the next check catches up',async t=>{
  const {chain,store,pay,read,sweep}=setup(t)
  const row=await store.create('order-01',String(KAS))
  pay('a',KAS)
  await sweep()
  const before=read(row)
  chain.down=true
  chain.tip+=1300
  await sweep().catch(()=>{})
  assert.deepEqual(read(row),before)
  chain.down=false
  await sweep(90000)
  assert.equal(read(row).status,'paid')
})

test('A refusal for too many requests pauses every check until the time it names',async t=>{
  const {chain,store,pay,read,sweep}=setup(t)
  const row=await store.create('order-01',String(KAS))
  pay('a',KAS)
  chain.busy=true
  await sweep().catch(()=>{})
  const calls=chain.calls
  chain.busy=false
  await sweep(60000)
  await assert.rejects(store.verify(store.get(row.id),id('a')),{status:503})
  assert.equal(chain.calls,calls)
  await sweep(60000)
  assert.equal(read(row).status,'confirming')
})

test('A check of an ordinary address costs 21 units of the indexer allowance',async t=>{
  const {chain,store,pay,sweep}=setup(t)
  await store.create('order-01',String(KAS))
  pay('a',KAS)
  await sweep()
  assert.equal(chain.spent,21)
})

test('Old invoices are read less often, but late payments are still found',async t=>{
  const {chain,store,pay,read,sweep}=setup(t)
  const row=await store.create('order-01',String(KAS))
  await sweep(30*86400000)
  const calls=chain.calls
  await sweep()
  assert.equal(chain.calls,calls,'not read again after 20 seconds')
  pay('a',KAS)
  store.watch(row.id)
  await sweep()
  assert.equal(read(row).status,'confirming','an open checkout brings it back to every 20 seconds')
  chain.tip+=1300
  await sweep()
  pay('b',1)
  await sweep(86400000)
  assert.equal(read(row).excess,'1')
})

test('Submitting a transaction ID checks at once and explains a refusal',async t=>{
  const {store,pay}=setup(t)
  const row=await store.create('order-01',String(KAS))
  const verify=hash=>store.verify(store.get(row.id),hash)
  await assert.rejects(verify('0x'+id('a')),{status:400})
  await assert.rejects(verify(id('a')),{status:404})
  pay('b',KAS,{to:other})
  await assert.rejects(verify(id('b')),{status:422})
  pay('a',KAS-1)
  const result=await verify(id('a'))
  assert.equal(result.status,'underpaid')
  assert.equal(result.missing,'1')
})

test('More than one page of address history is read',async t=>{
  const {store,pay,read,sweep}=setup(t)
  const row=await store.create('order-01',String(KAS))
  const first=pay('a',KAS)
  for(let i=0;i<300;i++)pay('b',1,{transaction_id:(i+1).toString(16).padStart(64,'0')})
  assert.ok(first)
  await sweep()
  assert.equal(read(row).received,String(KAS+300))
})

test('An older database keeps its paid invoice and resumes a confirming one',async t=>{
  const db=new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE kas_invoices(
    id TEXT PRIMARY KEY, requestId TEXT UNIQUE NOT NULL, recipient TEXT UNIQUE NOT NULL,
    units TEXT NOT NULL, created INTEGER NOT NULL, startScore INTEGER NOT NULL,
    tx TEXT UNIQUE, blockHash TEXT, paidAt INTEGER)`)
  const add=db.prepare('INSERT INTO kas_invoices VALUES(?,?,?,?,?,?,?,?,?)')
  add.run('0x1','old-paid',address,'9',1,1,id('c'),id('e'),5)
  add.run('0x2','old-open',other,'9',1,1,id('d'),id('e'),null)
  const {store,pay,read,sweep}=setup(t,{pool:[address,other],db})
  assert.equal(read({id:'0x1'}).status,'paid')
  assert.equal(read({id:'0x1'}).tx,id('c'))
  kaspaStore(db,[address,other])
  assert.equal(read({id:'0x1'}).payments.length,1)
  pay('d',9,{to:other,score:900})
  await sweep()
  assert.equal(read({id:'0x2'}).status,'confirming')
  assert.equal(read({id:'0x2'}).payments[0].confirmations,100)
})

test('Store wallet requires an exact TX ID per order and can be reused after settlement',async t=>{
  const {chain,store,pay,read,sweep}=setup(t)
  const create=(ref,value)=>store.createOrder(ref,String(value),ref,address,()=>{})
  const first=await create('A',KAS),second=await create('B',2*KAS)
  await assert.rejects(create('C',KAS),/still open/)
  const tx=pay('a',KAS).transaction_id
  await sweep()
  assert.equal(read(first).status,'pending')
  await assert.rejects(store.verify(store.get(second.id),tx),/does not match/)
  assert.equal((await store.verify(store.get(first.id),tx)).status,'confirming')
  chain.tip+=1300
  await sweep()
  assert.equal(read(first).status,'paid')
  const third=await create('C',KAS)
  await assert.rejects(store.verify(store.get(third.id),tx),/does not match/)
  assert.equal(read(third).status,'pending')
  assert.equal(store.list().length,3)
  assert.equal(read(second).received,'0')
})

test('KAS product invoices with identical prices only accept their own sending wallet',async t=>{
  const {store,pay}=setup(t)
  const create=(ref,sender)=>store.createOrder(ref,String(KAS),ref,address,()=>{},undefined,sender)
  const first=await create('X',other)
  const second=await create('Y','kaspa:customer')
  assert.equal(first.senderKey,undefined)
  await assert.rejects(create('Z',other),{status:409})
  await assert.rejects(create('W',null),{status:409})
  const tx=pay('a',KAS).transaction_id
  await assert.rejects(store.verify(store.get(first.id),tx),{status:422})
  assert.equal((await store.verify(store.get(second.id),tx)).status,'confirming')
})

test('KAS detection finds the exact payment without a submitted TX ID',async t=>{
  const {store,pay,chain}=setup(t)
  const invoice=await store.createOrder('cart',String(KAS),'cart',address,()=>{})
  pay('b',KAS+1)
  chain.tip+=10
  assert.equal((await detect(store,invoice.id)).status,'pending')
  const expected=pay('a',KAS)
  chain.tip+=1300
  const confirmed=await detect(store,invoice.id)
  assert.equal(confirmed.status,'paid')
  assert.equal(confirmed.tx,expected.transaction_id)
})

test('same price and wallet, signed references isolate automatic and manual KAS claims',async t=>{
  const {store,pay,chain}=setup(t)
  const issue=(ref,tag)=>store.createOrder(ref,String(KAS),ref,address,()=>{},undefined,null,tag)
  const plain=await issue('plain'),a=await issue('a','44504701'+'aa'.repeat(16)),b=await issue('b','44504701'+'bb'.repeat(16))
  pay('b',KAS,{payload:b.paymentTag})
  pay('a',KAS,{payload:a.paymentTag})
  pay('c',KAS)
  chain.tip+=CONFIRMATIONS+5
  for(const order of [plain,b])await assert.rejects(store.verify(store.get(order.id),id('a')),{status:422})
  for(const [order,name] of [[plain,'c'],[b,'b'],[a,'a']]){
    const result=await detect(store,order.id)
    assert.equal(result.tx,id(name))
    assert.equal(result.status,'paid')
  }
})

test('Kaspa outgoing proof checks maturity, time, source inputs, destination and exact units',async t=>{
  const {chain,pay,store}=setup(t)
  const info={created:Date.now(),recipient:address,units:String(KAS)}
  const tx=pay('a',KAS,{inputs:[{previous_outpoint_address:other}]})
  const proof=(overrides={})=>store.payoutProof({...info,...overrides},tx.transaction_id)
  await assert.rejects(proof(),{status:425})
  chain.tip=tx.accepting_block_blue_score+CONFIRMATIONS
  const expected={from:other,blockHash:tx.accepting_block_hash}
  assert.deepEqual(await proof(),expected)
  await assert.rejects(proof({created:tx.block_time+1}),{status:409})
  await assert.rejects(proof({units:String(KAS+1)}),{status:409})
  await assert.rejects(proof({recipient:other}),{status:409})
  tx.inputs.push({previous_outpoint_address:address})
  await assert.rejects(proof(),{status:409})
  tx.inputs.pop()
  tx.is_accepted=false
  await assert.rejects(proof(),{status:425})
})

test('One history read serves a shop with many KAS orders, and nothing unclear is credited',async t=>{
  const {store,chain,pay}=setup(t)
  const create=(ref,units)=>store.createOrder(ref,String(units),ref,address,()=>{})
  pay('9',KAS) // Before any order.
  chain.tip+=10
  const one=await create('one',KAS),two=await create('two',2*KAS),three=await create('three',3*KAS)
  const jobs=[one,two,three].map(({id})=>({id}))
  pay('1',KAS-1) // Short.
  pay('2',2*KAS+1) // Over.
  pay('3',3*KAS,{is_accepted:false}) // Seen, not accepted.
  chain.tip+=10
  chain.calls=0
  let {found}=await store.find(jobs)
  assert.equal(chain.calls,2,'one score and one listing')
  for(const {id} of jobs)assert.equal(found.get(id).row.status,'pending')
  assert.equal(typeof found.get(one.id).cursor,'number')
  // Two equal transfers: neither is chosen. The TX ID settles it.
  pay('4',KAS);pay('5',KAS)
  // One clear payment next to them.
  pay('6',2*KAS)
  chain.tip+=10
  ;({found}=await store.find(jobs))
  assert.deepEqual([found.get(one.id).row.status,found.get(one.id).cursor],['pending',null])
  assert.equal(found.get(two.id).row.tx,id('6'))
  assert.equal(found.get(two.id).row.status,'confirming')
  assert.equal((await store.verify(store.get(one.id),id('5'))).tx,id('5'))
  // An outage is reported and changes nothing.
  chain.down=true
  assert.deepEqual(await store.find([{id:three.id}]),{found:new Map(),failed:true})
  chain.down=false
  assert.equal((await detect(store,three.id)).status,'pending')
})

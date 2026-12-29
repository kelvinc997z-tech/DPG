// Automatic detection at a shop address that many orders share.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {PublicKey} from 'kaspa-wasm'
import {kaspaStore} from './kaspa.js'
import {bscStore,BSC_USDT} from './bsc.js'
import {transferStore,payable} from './match.js'

const [shop,shop2]=['0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
  '02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5'].map(k=>new PublicKey(k).toAddress(0).toString())
const id=n=>n.toString(16).padStart(64,'0')

test('A price always gets its own amount, below 0.01 more, also after thousands of orders',()=>{
  const used=new Set()
  for(let i=0;i<3000;i++){
    const units=payable('25000000000000000000',18,n=>used.has(n)),extra=BigInt(units)-25n*10n**18n
    assert.ok(extra>0n&&extra<10n**16n&&!used.has(units))
    if(i<40)assert.equal(extra%10n**14n,0n,'four decimals while they last')
    used.add(units)
  }
  assert.throws(()=>payable('1',8,()=>true),{status:409})
})

function kaspa(t,db=new DatabaseSync(':memory:')){
  t.after(()=>db.close())
  const chain={tip:1000,txs:[],down:false,calls:[],units:0}
  let clock=Date.now(),n=0
  t.mock.method(Date,'now',()=>clock)
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const {pathname,searchParams}=new URL(url)
    chain.calls.push(pathname.split('/').at(-1))
    if(chain.down)return new Response('',{status:500})
    if(pathname==='/info/virtual-chain-blue-score'){chain.units++;return Response.json({blueScore:chain.tip})}
    const touches=address=>chain.txs.filter(tx=>[...tx.outputs.map(o=>o.script_public_key_address),...tx.inputs.map(i=>i.previous_outpoint_address)].includes(address))
    if(pathname==='/addresses/active'){
      const {addresses}=JSON.parse(options.body)
      chain.units+=addresses.length+1
      return Response.json(addresses.map(address=>touches(address).length?{address,active:true,lastTxBlockTime:Math.max(...touches(address).map(tx=>tx.block_time))}:{address,active:false}))
    }
    const one=pathname.match(/^\/transactions\/(.+)$/)?.[1]
    if(one){
      const tx=chain.txs.find(x=>x.transaction_id===one)
      return tx?Response.json(tx):new Response('',{status:404})
    }
    const limit=Number(searchParams.get('limit')),before=Number(searchParams.get('before')||Infinity)
    chain.units+=limit+1
    const rows=touches(pathname.split('/')[2]).filter(tx=>tx.block_time<before).sort((a,b)=>b.block_time-a.block_time),page=rows.slice(0,limit)
    return Response.json(page,{headers:rows.length>limit?{'x-next-page-before':String(page.at(-1).block_time)}:{}})
  })
  const transfers=transferStore(db),store=kaspaStore(db,[shop,shop2],()=>null,transfers),told=[]
  const send=(amount,{to=shop,...rest}={})=>{
    const tx={transaction_id:id(++n),block_time:clock,is_accepted:true,subnetwork_id:'0'.repeat(40),
      inputs:[{previous_outpoint_hash:id(0),previous_outpoint_index:'0',previous_outpoint_address:'kaspa:customer'}],
      accepting_block_hash:'e'.repeat(64),accepting_block_blue_score:chain.tip+1,
      outputs:[{index:0,script_public_key_address:to,amount:Number(amount)}],...rest}
    chain.txs.push(tx)
    return tx
  }
  return {chain,db,store,transfers,told,send,
    order:(ref,price,to=shop)=>store.createOrder(ref+'-request',String(price),ref,to,()=>{}),
    read:o=>store.view(store.get(o.id)),strays:(...of)=>transfers.list(of.length?of:[shop]),
    // Time passes, blocks with it at ten a second, and the server timer runs when it is due.
    async wait(seconds,{blocks=seconds*10}={}){
      const end=clock+seconds*1000,speed=blocks/seconds
      let rounds=0
      while(clock<end){
        const step=Math.min(20000,end-clock)
        clock+=step
        chain.tip+=Math.round(step/1000*speed)
        const at=store.next()
        if(at!==null&&at<=clock){rounds++;await store.sweep(5,r=>told.push([r.orderRef,r.status])).catch(()=>{})}
      }
      return rounds
    }}
}

test('KAS: two orders for the same price are told apart and paid without a TX ID',async t=>{
  const k=kaspa(t),a=await k.order('A',25e8),b=await k.order('B',25e8)
  assert.notEqual(a.units,b.units)
  assert.equal(a.price,b.price)
  k.send(b.units)
  await k.wait(40)
  assert.equal(k.read(a).status,'pending')
  assert.equal(k.read(b).status,'confirming')
  k.send(a.units)
  await k.wait(60)
  assert.equal(k.read(b).status,'confirming','not before 1,200 confirmations')
  await k.wait(200)
  assert.equal(k.read(a).status,'paid')
  assert.equal(k.read(b).status,'paid')
  assert.deepEqual(k.strays(),[])
  assert.deepEqual(k.told.filter(([,s])=>s==='paid').map(([ref])=>ref),['B','A'])
})

test('KAS: short, over and unrelated amounts go to the merchant, never to an order',async t=>{
  const k=kaspa(t),a=await k.order('A',25e8),b=await k.order('B',40e8)
  k.send(25e8)
  k.send(BigInt(a.units)+1n)
  k.send(b.price)
  k.send(b.units,{to:shop2})
  k.send(5) // Dust.
  await k.wait(40)
  assert.deepEqual(k.strays(),[],'listed once confirmed')
  await k.wait(200)
  assert.equal(k.read(a).status,'pending')
  assert.equal(k.read(b).status,'pending')
  assert.deepEqual(k.strays().map(s=>s.amount).sort(),[String(25e8),String(BigInt(a.units)+1n),String(40e8)].sort())
  assert.deepEqual(k.strays(shop2),[],'nobody ordered at that address')
  // Short by the extra digits: the merchant accepts it as full payment.
  const short=k.strays().find(s=>s.amount===a.price)
  const settled=k.store.assign(k.transfers.get(shop,short.tx),a.id,true)
  assert.deepEqual([settled.status,settled.missing,settled.accepted,settled.received],['paid','0',true,a.price])
  assert.throws(()=>k.store.assign(k.transfers.get(shop,short.tx),a.id,true),{status:409})
  await k.wait(600)
  assert.equal(k.strays().length,2,'a settled transfer does not come back')
})

test('KAS: a part payment booked by the merchant is completed by the exact remainder',async t=>{
  const k=kaspa(t),a=await k.order('A',25e8)
  k.send(10e8)
  await k.wait(200)
  const part=k.store.assign(k.transfers.get(shop,k.strays()[0].tx),a.id,false)
  assert.equal(part.status,'underpaid')
  k.send(part.missing)
  await k.wait(200)
  assert.equal(k.read(a).status,'paid')
  assert.equal(k.read(a).payments.length,2)
})

test('KAS: paying twice credits the order once and shows the second transfer',async t=>{
  const k=kaspa(t),a=await k.order('A',25e8)
  k.send(a.units)
  k.send(a.units)
  await k.wait(200)
  assert.equal(k.read(a).status,'paid')
  assert.equal(k.read(a).excess,'0')
  assert.equal(k.strays().length,1)
  assert.equal(k.store.paidWith(shop,a.units),'A')
  // The amount is not given to a later order, so an old payer cannot pay a new order.
  for(let i=0;i<60;i++)assert.notEqual((await k.order('N'+i,25e8)).units,a.units)
  k.send(a.units)
  await k.wait(300)
  assert.equal(k.strays().length,2)
  assert.equal(k.store.openAt(shop).length,60)
  assert.ok(k.store.openAt(shop).every(o=>o.received==='0'))
})

test('KAS: late payments are found, and an open checkout makes that quick',async t=>{
  const k=kaspa(t),a=await k.order('A',25e8)
  await k.wait(3*86400,{blocks:1000})
  k.send(a.units)
  await k.wait(6*3600+200,{blocks:20000})
  assert.equal(k.read(a).status,'paid')
  const b=await k.order('B',25e8)
  await k.wait(10*86400,{blocks:1000})
  k.store.watch(k.store.get(b.id))
  k.send(b.units)
  await k.wait(40)
  assert.equal(k.read(b).status,'confirming')
})

test('KAS: transfers from before the order do not count',async t=>{
  const k=kaspa(t)
  const old=k.send(25e8)
  k.chain.tip+=10
  const a=await k.order('A',25e8)
  k.send(a.units,{accepting_block_blue_score:900})
  await k.wait(400)
  assert.equal(k.read(a).status,'pending')
  assert.deepEqual(k.strays(),[],'earlier transfers in the wallet are not brought up')
  await assert.rejects(k.store.verify(k.store.get(a.id),old.transaction_id),/predates/)
})

test('KAS: a reorganised payment is taken back and may return or be replaced',async t=>{
  const k=kaspa(t),a=await k.order('A',25e8),tx=k.send(a.units)
  await k.wait(40)
  assert.equal(k.read(a).status,'confirming')
  Object.assign(tx,{is_accepted:false,accepting_block_hash:null,accepting_block_blue_score:null})
  await k.wait(40)
  assert.equal(k.read(a).status,'pending')
  await k.wait(900)
  Object.assign(tx,{is_accepted:true,accepting_block_hash:'f'.repeat(64),accepting_block_blue_score:k.chain.tip})
  await k.wait(60)
  assert.equal(k.read(a).status,'confirming')
  await k.wait(200)
  assert.equal(k.read(a).status,'paid')
})

test('KAS: an outage of the indexer changes nothing and is caught up',async t=>{
  const k=kaspa(t),a=await k.order('A',25e8)
  k.send(a.units)
  await k.wait(40)
  const before=k.read(a)
  k.chain.down=true
  k.send(7e8)
  await k.wait(1200)
  assert.deepEqual(k.read(a),before)
  k.chain.down=false
  await k.wait(200)
  assert.equal(k.read(a).status,'paid')
  assert.equal(k.strays().length,1)
})

test('KAS: change and the shop moving its own money are not payments',async t=>{
  const k=kaspa(t),a=await k.order('A',25e8)
  const own={previous_outpoint_hash:id(9),previous_outpoint_index:'0',previous_outpoint_address:shop}
  k.send(a.units,{inputs:[own]})
  await k.wait(300)
  assert.equal(k.read(a).status,'pending')
  assert.deepEqual(k.strays(),[])
})

test('KAS: a TX ID still works, also for orders from before this change',async t=>{
  const db=new DatabaseSync(':memory:')
  kaspaStore(db,[shop,shop2])
  // As the previous version left it: no unique amount, no watch.
  db.exec('DROP TABLE kas_watch; DROP INDEX kas_amount; ALTER TABLE kas_orders DROP COLUMN price; ALTER TABLE kas_orders DROP COLUMN accepted')
  db.prepare('INSERT INTO kas_orders(id,requestId,recipient,units,created,startScore,orderRef) VALUES(?,?,?,?,?,?,?)')
    .run('0x'+id(77),'old-request',shop,String(25e8),Date.now(),900,'OLD')
  const k=kaspa(t,db),old=k.store.view(k.store.get('0x'+id(77)))
  assert.equal(old.auto,false)
  const tx=k.send(25e8)
  await k.wait(300)
  assert.equal(k.read(old).status,'pending','a round amount alone does not identify an order')
  assert.equal(k.strays().length,1)
  assert.equal((await k.store.verify(k.store.get(old.id),tx.transaction_id)).status,'paid')
  assert.deepEqual(k.strays(),[])
  const a=await k.order('A',30e8),b=await k.order('B',30e8),right=k.send(a.units)
  await assert.rejects(k.store.verify(k.store.get(b.id),right.transaction_id),{status:422})
  assert.equal((await k.store.verify(k.store.get(a.id),right.transaction_id)).status,'confirming')
  assert.equal(k.read(b).status,'pending')
})

test('KAS: idle shops cost nothing, and quiet ones one indexer unit instead of 21',async t=>{
  const k=kaspa(t)
  assert.equal(k.store.next(),null)
  await k.order('A',25e8)
  await k.order('B',25e8,shop2)
  k.chain.units=0
  await k.wait(20)
  assert.equal(k.chain.units,4)
  const day=await k.wait(86400,{blocks:1000}),month=await k.wait(31*86400,{blocks:1000})
  assert.ok(day<150&&month<170,day+' rounds on the first day, '+month+' in the month after')
  assert.equal(k.store.next(),null)
  assert.ok(!k.chain.calls.includes('full-transactions-page'))
})

// ---- USDT on BNB Smart Chain

const wallet='0x'+'a'.repeat(40),wallet2='0x'+'b'.repeat(40),payer='0x'+'c'.repeat(40)
const event='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const word=address=>'0x'+address.slice(2).toLowerCase().padStart(64,'0')
const hex=n=>'0x'+BigInt(n).toString(16)
const usdt=n=>String(BigInt(Math.round(n*10000))*10n**14n)

function bsc(t){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  // lag: blocks the second node is behind. down: node that does not answer.
  const chain={height:500000,txs:[],lag:0,down:null,forged:[],calls:0,refused:0}
  let clock=Date.now(),n=0
  t.mock.method(Date,'now',()=>clock)
  const block=h=>({number:hex(h),hash:'0x'+id(h+(chain.fork||0)),timestamp:hex(Math.floor((chain.origin+(h-500000)*450)/1000)),transactions:chain.txs.filter(x=>x.block===h).map(x=>x.tx)})
  chain.origin=clock
  const logs=x=>x.moves.map(([from,to,value],i)=>({address:BSC_USDT,topics:[event,word(from),word(to)],data:'0x'+BigInt(value).toString(16).padStart(64,'0'),
    removed:false,transactionHash:x.tx,blockHash:block(x.block).hash,blockNumber:hex(x.block),transactionIndex:hex(block(x.block).transactions.indexOf(x.tx)),logIndex:hex(i)}))
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    chain.calls++
    const first=url.includes('publicnode'),{method,params}=JSON.parse(options.body)
    if(chain.down==='both'||chain.down===(first?'first':'second'))throw Error('down')
    const top=chain.height-(first?0:chain.lag),seen=chain.txs.concat(first?chain.forged:[]).filter(x=>x.block<=top)
    const answer=result=>Response.json({jsonrpc:'2.0',id:1,result})
    if(method==='eth_chainId')return answer('0x38')
    if(method==='eth_blockNumber')return answer(hex(top))
    if(method==='eth_getBlockByNumber')return answer(Number(params[0])<=top?block(Number(params[0])):null)
    if(method==='eth_getTransactionReceipt'){
      const x=seen.find(x=>x.tx===params[0])
      return answer(x?{transactionHash:x.tx,status:x.status||'0x1',from:x.from||x.moves[0][0],to:x.contract||BSC_USDT,blockNumber:hex(x.block),blockHash:block(x.block).hash,
        transactionIndex:hex(block(x.block).transactions.indexOf(x.tx)),logs:logs(x)}:null)
    }
    assert.equal(method,'eth_getLogs')
    assert.ok(first,'BNB Chain turned this call off on its own node')
    const {fromBlock,toBlock,address,topics}=params[0]
    if(top-Number(fromBlock)>9843||Number(toBlock)-Number(fromBlock)>=10000){chain.refused++;return Response.json({jsonrpc:'2.0',id:1,error:{code:-32602}},{status:403})}
    assert.equal(address,BSC_USDT)
    assert.deepEqual(topics.slice(0,2),[event,null])
    return answer(seen.filter(x=>x.block>=Number(fromBlock)&&x.block<=Number(toBlock)).flatMap(logs).filter(l=>topics[2].includes(l.topics[2])))
  })
  const transfers=transferStore(db),store=bscStore(db,transfers),told=[]
  const send=(value,{to=wallet,from=payer,...rest}={})=>{
    const x={tx:'0x'+id(++n+4096),block:chain.height+1,moves:[[from,to,value]],...rest}
    chain.txs.push(x)
    return x
  }
  return {chain,store,transfers,told,send,db,
    order:(ref,price,to=wallet)=>store.create('m-'+to,ref+'-request',usdt(price),ref,to),
    read:o=>store.get(o.id),strays:(to=wallet)=>transfers.list([to]),
    async wait(seconds){
      const end=clock+seconds*1000
      let rounds=0
      while(clock<end){
        const step=Math.min(20000,end-clock)
        clock+=step
        chain.height=500000+Math.floor((clock-chain.origin)/450)
        const at=store.next(),before=chain.calls
        if(at!==null&&at<=clock){rounds++;await store.sweep(r=>told.push([r.orderRef,r.status])).catch(()=>{})}
        assert.ok(chain.calls-before<=24,'calls in one round')
      }
      return rounds
    }}
}

test('USDT: two orders for the same price are told apart and paid without a TX ID',async t=>{
  const k=bsc(t),a=await k.order('A',25),b=await k.order('B',25)
  assert.notEqual(a.units,b.units)
  k.send(b.units)
  await k.wait(40)
  assert.deepEqual([k.read(a).status,k.read(b).status],['pending','paid'])
  k.send(a.units)
  await k.wait(40)
  assert.equal(k.read(a).status,'paid')
  assert.deepEqual(k.strays(),[])
  assert.deepEqual(k.told,[['B','paid'],['A','paid']])
})

test('USDT: short, over, dust, foreign and routed transfers never pay an order',async t=>{
  const k=bsc(t),a=await k.order('A',25),b=await k.order('B',40)
  k.send(usdt(25))
  k.send(BigInt(b.units)+1n)
  k.send(10n**15n)
  k.send(0n)
  k.send(a.units,{to:wallet2})
  k.send(b.units,{from:wallet})
  k.send(a.units,{status:'0x0'})
  k.send(b.units,{contract:'0x'+'d'.repeat(40),moves:[[payer,wallet,b.units]]}) // Through another contract.
  await k.wait(200)
  assert.deepEqual([k.read(a).status,k.read(b).status],['pending','pending'])
  assert.deepEqual(k.strays().map(s=>[s.amount,s.direct]).sort(),[[usdt(25),1],[String(BigInt(b.units)+1n),1],[b.units,0]].sort())
  assert.deepEqual(k.strays(wallet2),[])
  const short=k.strays().find(s=>s.amount===usdt(25))
  const part=k.store.assign(k.transfers.get(wallet,short.tx),a.id,false)
  assert.equal(part.status,'underpaid')
  assert.equal(part.missing,String(BigInt(a.units)-BigInt(usdt(25))))
  assert.equal(k.store.accept(a.id).status,'paid')
  assert.equal(k.read(a).missing,'0')
  assert.throws(()=>k.store.accept(b.id),{status:409})
})

test('USDT: paying twice, a remainder, and a transfer from before the order',async t=>{
  const k=bsc(t)
  k.send(usdt(25))
  await k.wait(20)
  const a=await k.order('A',25)
  k.send(a.units)
  k.send(a.units)
  await k.wait(100)
  assert.equal(k.read(a).status,'paid')
  assert.equal(k.read(a).excess,'0')
  assert.deepEqual(k.strays().map(s=>s.amount),[a.units])
  assert.equal(k.store.paidWith(wallet,a.units),'A')
  k.transfers.ignore(wallet,k.strays()[0].tx,true)
  await k.wait(100)
  assert.deepEqual(k.strays(),[],'stays out of the list once dealt with')
  assert.equal(k.transfers.list([wallet],true).length,1)
  const b=await k.order('B',30)
  k.send(usdt(10))
  await k.wait(60)
  const part=k.store.assign(k.transfers.get(wallet,k.strays()[0].tx),b.id,false)
  k.send(part.missing)
  await k.wait(60)
  assert.equal(k.read(b).status,'paid')
  assert.equal(k.read(b).payments.length,2)
})

test('USDT: one node cannot invent a payment, and a node that is behind only delays it',async t=>{
  const k=bsc(t),a=await k.order('A',25),b=await k.order('B',30)
  k.chain.forged.push({tx:'0x'+id(1),block:k.chain.height+1,moves:[[payer,wallet,a.units]]})
  await k.wait(7200)
  assert.equal(k.read(a).status,'pending')
  assert.deepEqual(k.strays(),[],'not shown either')
  k.chain.lag=300
  k.send(b.units)
  await k.wait(60)
  assert.equal(k.read(b).status,'pending')
  await k.wait(300)
  assert.equal(k.read(b).status,'paid')
  await k.wait(86400)
  assert.equal(k.transfers.nextUnverified(),null,'the invented one is dropped after a day')
})

test('USDT: an outage of either node is caught up from the log',async t=>{
  for(const down of ['first','second','both']){
    const k=bsc(t),a=await k.order('A',25)
    k.chain.down=down
    k.send(a.units)
    await k.wait(1200)
    assert.equal(k.read(a).status,'pending')
    k.chain.down=null
    await k.wait(3700)
    assert.equal(k.read(a).status,'paid',down)
  }
})

test('USDT: a block replaced before 15 confirmations is not used',async t=>{
  const k=bsc(t),a=await k.order('A',25),x=k.send(a.units)
  k.chain.height+=5
  await k.store.sweep()
  assert.equal(k.read(a).status,'pending')
  k.chain.txs=k.chain.txs.filter(y=>y!==x)
  k.chain.fork=7
  await k.wait(200)
  assert.equal(k.read(a).status,'pending')
  k.send(a.units)
  await k.wait(40)
  assert.equal(k.read(a).status,'paid')
})

test('USDT: late payments stay within reach of the log, and rest costs nothing',async t=>{
  const k=bsc(t)
  assert.equal(k.store.next(),null)
  const a=await k.order('A',25)
  await k.order('C',25,wallet2)
  const day=await k.wait(86400)
  assert.ok(day<170,day+' rounds for both shops on the first day')
  k.send(a.units)
  await k.wait(3000)
  assert.equal(k.read(a).status,'paid')
  const month=await k.wait(31*86400)
  assert.ok(month<1600,month+' rounds in the month after')
  assert.equal(k.chain.refused,0,'never asks for blocks the node no longer has')
  assert.equal(k.store.next(),null)
  const b=await k.order('B',25)
  k.send(b.units)
  await k.wait(60)
  assert.equal(k.read(b).status,'paid','a shop that rested is picked up at once')
})

test('USDT: a TX ID still works and explains a refusal',async t=>{
  const k=bsc(t),a=await k.order('A',25),b=await k.order('B',25),x=k.send(a.units)
  await assert.rejects(k.store.verify(a,x.tx),{status:425})
  k.chain.height+=30
  await assert.rejects(k.store.verify(b,x.tx),{status:409})
  assert.equal(k.read(a).status,'paid','the amount decides, not the page the TX ID was typed on')
  assert.equal(k.read(b).status,'pending')
  const y=k.send(usdt(3))
  k.chain.height+=30
  await assert.rejects(k.store.verify(b,y.tx),{status:409})
  assert.equal(k.strays().length,1,'the merchant can see it')
})

test('The payment QR holds the exact KAS amount, and for USDT never the token contract',()=>{
  const read=invoice=>{
    let text
    const context=vm.createContext({qrcode:()=>({addData:value=>{text=value},make(){},getModuleCount:()=>0,isDark:()=>false}),
      document:{createElement:()=>({style:{},append(){},getContext:()=>({fillRect(){}})})}})
    vm.runInContext(readFileSync('invoice-qr.js','utf8'),context)
    context.paymentQR({status:'pending',...invoice},false)
    return text
  }
  assert.equal(read({token:'KAS',recipient:shop,units:'50000660000'}),shop+'?amount=500.0066')
  assert.equal(read({token:'KAS',recipient:shop,units:'1230000'}),shop+'?amount=0.0123')
  assert.equal(read({token:'USDT',recipient:wallet,units:'25004200000000000000',contract:BSC_USDT}),wallet)
  assert.equal(read({token:'KAS',recipient:shop,units:'1',status:'paid'}),undefined)
})

import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {near,payable} from './match.js'
import {BSC_USDT,bscStore} from './bsc.js'
import {world,body} from './edge/world.js'

const kaspa='kaspa:qpumuen7l8wthtz45p3ftn58pvrs9xlumvkuu2xet8egzkcklqtes4ypce9sf',minute=60000

test('Every order at one price gets an amount of its own, always less than 0.01 above it',()=>{
  const taken=new Set(),price=25n*10n**8n
  for(let i=0;i<400;i++){
    const units=payable(String(price),8,n=>taken.has(n)),extra=BigInt(units)-price
    assert.ok(extra>0n&&extra<10n**6n)
    assert.ok(near(units,price,8),'leaving the digits out is recognised')
    taken.add(units)
  }
  assert.equal(taken.size,400)
  assert.ok([...taken].filter(u=>BigInt(u)%10000n===0n).length>=90,'two digits first, more once those run out')
  assert.throws(()=>payable('5',18,()=>true),{status:409})
  assert.equal(near('100','100',8),false)
  assert.equal(near(String(price),String(price-10n**6n),8),false,'0.01 away is another amount')
})

test('KAS without the extra digits is never credited alone. The shop names the order, the customer cannot',async t=>{
  const w=await world(t),api=w.shop('m','Kopi Senja',kaspa)
  const link=async(ref,units='500000000')=>body(await api('/api/invoices',{token:'KAS',units,orderRef:ref},{'Idempotency-Key':'rid-'+ref+'-000','X-Expected-Recipient':kaspa}))
  let n=0
  const transfer=amount=>{
    const transaction_id=(++n).toString(16).padStart(64,'0')
    w.net.tip+=10
    w.net.txs.unshift({transaction_id,block_time:Date.now(),is_accepted:true,subnetwork_id:'0'.repeat(40),payload:'',
      inputs:[{previous_outpoint_hash:'a'.repeat(64),previous_outpoint_index:'0',previous_outpoint_address:'kaspa:buyer'}],
      accepting_block_hash:'e'.repeat(64),accepting_block_blue_score:w.net.tip,
      outputs:[{index:0,script_public_key_address:kaspa,amount:Number(amount)}]})
    return transaction_id
  }
  const later=ms=>w.until(Date.now()+ms),read=async id=>body(await w.call('pay',{},'/api/invoices/'+id))
  const report=async()=>(await body(await api('/api/report'))).near
  const a=await link('A'),b=await link('B'),c=await link('C','900000000')
  const rounded=transfer(500000000),other=transfer(500000001),short=transfer(400000000)
  w.net.tip+=1300
  await later(2*minute)
  for(const o of [a,b,c])assert.equal((await read(o.id)).status,'pending')
  const list=await report()
  assert.deepEqual(list.map(x=>x.tx).sort(),[rounded,other],'a transfer 1 KAS short is not one of these')
  assert.deepEqual(list[0].orders.map(o=>o.orderRef).sort(),['A','B'])
  const verify=(call,o,hash,site='')=>call(site+'/api/invoices/'+o.id+'/verify',{hash,orderRef:o.orderRef})
  const customer=(path,data)=>w.call('pay',{},path,data)
  assert.equal((await verify(customer,a,rounded)).status,422)
  assert.equal((await verify(api,c,rounded)).status,422,'nor for an order at another price')
  assert.equal((await verify(api,a,short)).status,422)
  const paid=await body(await verify(api,a,rounded))
  assert.deepEqual([paid.status,paid.units,paid.received,paid.price,paid.missing],['paid','500000000','500000000','500000000','0'])
  assert.equal((await verify(api,b,rounded)).status,409,'one transfer, one order')
  assert.deepEqual((await report()).map(x=>[x.tx,x.orders.length]),[[other,1]])
  const stranger=w.shop('x','Lain','kaspa:other')
  await body(await stranger('/api/near',{recipient:kaspa,tx:other}))
  assert.equal((await report()).length,1,'another shop cannot dismiss it')
  await body(await api('/api/near',{recipient:kaspa,tx:other}))
  assert.deepEqual(await report(),[])
  // Paid twice before the first look: the amount can only mean B, and the first transfer pays it.
  const first=transfer(b.units)
  transfer(b.units)
  w.net.tip+=1300
  await later(3*minute)
  assert.deepEqual([(await read(b.id)).status,(await read(b.id)).tx],['paid',first])
  // An amount that is another order's own is refused for this one, even from the shop.
  w.sql.prepare('UPDATE kas_orders SET units=? WHERE id=?').run('900500000',c.id)
  const d=await link('D','900000000')
  w.sql.prepare('UPDATE kas_orders SET units=? WHERE id=?').run('900600000',d.id)
  assert.equal((await verify(api,c,transfer(900600000))).status,409)
})

test('USDT without the extra digits: both nodes confirm what arrived before the shop can use it',async t=>{
  const db=new DatabaseSync(':memory:'),missed=[]
  t.after(()=>db.close())
  const store=bscStore(db,(...args)=>missed.push(args)),shop='0x'+'a'.repeat(40),from='0x'+'b'.repeat(40),E=10n**18n
  const topic=a=>'0x'+a.slice(2).padStart(64,'0'),word=n=>BigInt(n).toString(16).padStart(64,'0'),hash='0x'+'c'.repeat(64),tx='0x'+'d'.repeat(64)
  const chain={height:100,amount:25n*E,lie:false}
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const {method}=JSON.parse(options.body),amount=chain.lie&&url.includes('bnbchain')?chain.amount-1n:chain.amount
    const log={transactionHash:tx,blockHash:hash,blockNumber:'0x65',transactionIndex:'0x0',address:BSC_USDT,removed:false,data:'0x'+word(amount),
      topics:['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',topic(from),topic(shop)]}
    return Response.json({jsonrpc:'2.0',id:1,result:{eth_chainId:'0x38',eth_blockNumber:'0x'+chain.height.toString(16),eth_getLogs:[log],
      eth_getTransactionReceipt:{...log,status:'0x1',from,to:BSC_USDT,logs:[log]},
      eth_getTransactionByHash:{hash:tx,blockHash:hash,from,to:BSC_USDT,input:'0xa9059cbb'+topic(shop).slice(2)+word(amount)},
      eth_getBlockByNumber:{hash,number:'0x65',transactions:[tx],timestamp:'0x'+Math.floor(Date.now()/1000+5).toString(16)}}[method]})
  })
  const make=ref=>store.create('m',ref,String(25n*E),ref,shop,undefined,undefined,null,null,true)
  const [a,b]=[await make('order-a'),await make('order-b')]
  assert.notEqual(a.units,b.units)
  chain.height=120
  await store.find([{id:a.id},{id:b.id}])
  assert.deepEqual(missed[0],['USDT',shop,tx,25n*E])
  assert.equal(store.get(a.id).status,'pending')
  await assert.rejects(store.verify(a,tx),{status:409})
  chain.lie=true
  await assert.rejects(store.verify(a,tx,true),{status:409})
  chain.lie=false
  const paid=await store.verify(a,tx,true)
  assert.deepEqual([paid.status,paid.units,paid.price],['paid',String(25n*E),String(25n*E)])
  await assert.rejects(store.verify(b,tx,true),{status:409})
})

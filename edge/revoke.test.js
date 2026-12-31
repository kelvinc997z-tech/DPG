// Revoking a payment link through the real Worker, with both networks in memory.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {world,body} from './world.js'
import {BSC_USDT} from '../bsc.js'

const kaspa='kaspa:qpumuen7l8wthtz45p3ftn58pvrs9xlumvkuu2xet8egzkcklqtes4ypce9sf',bsc='0x'+'a'.repeat(40),payer='0x'+'b'.repeat(40)
const day=86400000,word=n=>BigInt(n).toString(16).padStart(64,'0'),topic=a=>'0x'+a.slice(2).padStart(64,'0')
const event='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

async function setup(t){
  const w=await world(t),api=w.shop('m','Kopi Senja',kaspa)
  w.sql.prepare('INSERT INTO wallets VALUES(?,?)').run(bsc,'m')
  const chain={score:5000,height:1000,kas:new Map(),usdt:new Map()}
  let n=0
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const {hostname,pathname}=new URL(url)
    if(hostname==='shop.example.org'){chain.hooks.push(JSON.parse(options.body));return new Response('{}')}
    if(hostname==='api.kaspa.org'){
      if(pathname.startsWith('/info'))return Response.json({blueScore:chain.score})
      if(pathname.startsWith('/addresses/'))return Response.json([...chain.kas.values()])
      const tx=chain.kas.get(pathname.split('/').at(-1))
      return tx?Response.json(tx):new Response('',{status:404})
    }
    const {method,params}=JSON.parse(options.body),tx=chain.usdt.get(params[0])
    return Response.json({jsonrpc:'2.0',id:1,result:{eth_chainId:'0x38',eth_blockNumber:'0x'+chain.height.toString(16),
      eth_getTransactionReceipt:tx?.receipt??null,eth_getTransactionByHash:tx?.signed??null,eth_getLogs:[],
      eth_getBlockByNumber:[...chain.usdt.values()].find(x=>x.receipt.blockNumber===params[0])?.block??null}[method]})
  })
  chain.hooks=[]
  // Sends exactly what an invoice asks for, the way a wallet with the old page open would.
  const send=(invoice,token=invoice.token)=>{
    n++
    if(token==='KAS'){
      const id=n.toString(16).padStart(64,'0')
      chain.score+=10
      chain.kas.set(id,{transaction_id:id,subnetwork_id:'0'.repeat(40),block_time:Date.now(),is_accepted:true,payload:invoice.paymentTag??'',
        accepting_block_hash:'e'.repeat(64),accepting_block_blue_score:chain.score,
        inputs:[{previous_outpoint_hash:'f'.repeat(64),previous_outpoint_index:'0',previous_outpoint_address:'kaspa:customer'}],
        outputs:[{index:0,script_public_key_address:kaspa,amount:Number(invoice.units)}]})
      return id
    }
    const id='0x'+n.toString(16).padStart(64,'0'),blockHash='0x'+word(n),blockNumber='0x'+(++chain.height).toString(16)
    const base={transactionHash:id,blockHash,blockNumber,transactionIndex:'0x0'}
    chain.usdt.set(id,{signed:{hash:id,blockHash,from:payer,to:BSC_USDT,input:'0xa9059cbb'+topic(bsc).slice(2)+word(invoice.units)+(invoice.paymentTag??'')},
      receipt:{...base,status:'0x1',from:payer,to:BSC_USDT,logs:[{...base,address:BSC_USDT,removed:false,topics:[event,topic(payer),topic(bsc)],data:'0x'+word(invoice.units)}]},
      block:{hash:blockHash,number:blockNumber,transactions:[id],timestamp:'0x'+Math.floor(Date.now()/1000).toString(16)}})
    return id
  }
  const make=(token,ref,units='2500000000',extra={},headers={})=>api('/api/invoices',{token,units,orderRef:ref,...extra},
    {'Idempotency-Key':'rid-'+token+ref+'-000','X-Expected-Recipient':token==='KAS'?kaspa:bsc,...headers})
  return {...w,api,chain,send,make,
    act:(id,step='revoke',headers)=>api('/api/invoices/'+id+'/'+step,{},headers),
    pays:(invoice,hash)=>w.call('pay',{},'/api/invoices/'+invoice.id+'/verify',{hash,orderRef:invoice.orderRef}),
    seen:async id=>body(await w.call('pay',{},'/api/invoices/'+id)),
    report:async()=>body(await api('/api/report')),
    settle(){chain.score+=1300;chain.height+=20}}
}

for(const token of ['KAS','USDT'])test(token+': a revoked link stops asking for payment, once and for good',async t=>{
  const w=await setup(t),a=await body(await w.make(token,'A'))
  assert.equal((await w.call('pay',{},'/api/invoices/'+a.id+'/revoke',{})).status,404,'not from the checkout')
  assert.equal((await w.call('merchant',{},'/api/invoices/'+a.id+'/revoke',{})).status,401)
  assert.equal((await w.shop('x','Lain','kaspa:other')('/api/invoices/'+a.id+'/revoke',{})).status,404,'not by another shop')
  const [one,two]=await Promise.all([w.act(a.id),w.act(a.id)]).then(r=>Promise.all(r.map(body)))
  assert.equal(one.status,'revoked')
  assert.ok(one.revokedAt)
  assert.equal(two.revokedAt,one.revokedAt,'a second click or device changes nothing')
  const seen=await w.seen(a.id)
  assert.deepEqual([seen.status,seen.orderRef,seen.shop,seen.received],['revoked','A','Kopi Senja','0'])
  for(const field of ['recipient','units','paymentTag','contract','missing','payments'])assert.ok(!(field in seen),field+' stays with the merchant')
  assert.ok(!JSON.stringify(seen).includes(token==='KAS'?kaspa:bsc))
  const report=await w.report(),asset=report.assets.find(x=>x.token===token)
  assert.deepEqual([asset.open.count,asset.open.units,report.review.count],[0,'0',0])
  assert.equal((await body(await w.api('/api/report/invoices?status=revoked'))).total,1)
  // The usual reason to revoke is a mistake, so the same number and amount can go out again at once.
  const b=await body(await w.make(token,'A','2500000000',{},{'Idempotency-Key':'rid-second-try'}))
  assert.notEqual(b.id,a.id)
  assert.equal(b.status,'pending')
  assert.equal(b.paymentTag,undefined)
  assert.equal((await w.make(token,'A','3',{},{'Idempotency-Key':'rid-third-try'})).status,409,'but only one open link per number')
})

for(const token of ['KAS','USDT'])test(token+': paid and confirming links cannot be revoked',async t=>{
  const w=await setup(t),a=await body(await w.make(token,'A')),tx=w.send(a)
  if(token==='KAS'){
    assert.equal((await body(await w.pays(a,tx))).status,'confirming')
    assert.equal((await w.act(a.id)).status,409)
  }
  w.settle()
  assert.equal((await body(await w.pays(a,tx))).status,'paid')
  assert.equal((await w.act(a.id)).status,409)
  assert.equal((await w.act(a.id,'accept')).status,409,'nothing to accept either')
  assert.equal((await w.seen(a.id)).status,'paid')
})

for(const token of ['KAS','USDT'])test(token+': a transfer sent anyway is kept in view, and the merchant decides',async t=>{
  const w=await setup(t),a=await body(await w.make(token,'A')),tx=w.send(a)
  await body(await w.act(a.id))
  assert.equal((await w.act(a.id,'accept')).status,409,'no money yet')
  w.settle()
  const told=await body(await w.pays(a,tx))
  assert.deepEqual([told.status,told.received,told.tx],['revoked',a.units,tx])
  assert.ok(!('recipient' in told))
  const report=await w.report()
  assert.deepEqual(report.review.items.map(r=>[r.id,r.status]),[[a.id,'revoked']])
  assert.equal(report.assets.find(x=>x.token===token).received,a.units,'it did reach the wallet')
  assert.equal((await body(await w.api('/api/report/payments'))).items[0].tx,tx)
  const refund=await body(await w.api('/api/business/refunds',{invoice:a.id,name:'dicabut',units:a.units}))
  await body(await w.api('/api/business/refunds',{action:'reject',id:refund.id}))
  assert.equal((await body(await w.act(a.id,'accept'))).status,'paid')
  assert.equal((await w.seen(a.id)).recipient,a.recipient,'a settled order reads as before')
  assert.equal((await w.report()).review.count,0)
  assert.equal((await w.act(a.id)).status,409)
})

for(const token of ['KAS','USDT'])test(token+': a revoked link cannot take the transfer of the link that replaced it',async t=>{
  const w=await setup(t),a=await body(await w.make(token,'A'))
  await body(await w.act(a.id))
  const b=await body(await w.make(token,'B')),tx=w.send(b)
  w.settle()
  assert.ok([409,422].includes((await w.pays(a,tx)).status))
  assert.equal((await body(await w.pays(b,tx))).status,'paid')
  assert.ok([409,422].includes((await w.pays(a,tx)).status))
  // Once the newer one is settled, a second transfer can be reported on the old link.
  const late=w.send(a)
  w.settle()
  assert.equal((await body(await w.pays(a,late))).received,a.units)
})

for(const token of ['KAS','USDT'])test(token+': part of the amount never counts, before or after revoking',async t=>{
  const w=await setup(t),a=await body(await w.make(token,'A')),part=w.send({...a,units:'1000000000'})
  w.settle()
  assert.ok([409,422].includes((await w.pays(a,part)).status))
  await body(await w.act(a.id))
  assert.ok([409,422].includes((await w.pays(a,part)).status))
  assert.equal((await w.seen(a.id)).received,'0')
})

test('After revoking a product order, the next buyer has another amount and a late transfer is found on its own',async t=>{
  const w=await setup(t),product=(await body(await w.api('/api/business/products',{name:'Kopi',token:'KAS',units:'2500000000'}))).id
  await body(await w.api('/api/business/orders',{id:product,published:true}))
  const order=async key=>body(await w.call('pay',{},'/api/product',{action:'checkout',product,key:key.repeat(64)}))
  const first=await w.seen((await order('a')).invoice)
  assert.equal(first.paymentTag,undefined)
  await body(await w.act(first.id))
  const second=await w.seen((await order('b')).invoice)
  assert.equal(second.recipient,first.recipient)
  assert.equal(second.price,first.price)
  assert.notEqual(second.units,first.units)
  w.send(first)
  await w.until(Date.now()+60000)
  w.settle()
  await w.until(Date.now()+60000)
  assert.deepEqual((await w.report()).review.items.map(r=>[r.id,!!r.paidAt]),[[first.id,true]])
  assert.equal((await w.seen(second.id)).status,'pending')
})

test('A revoked digital order gives its code back and delivers only once accepted',async t=>{
  const w=await setup(t),products=d=>w.api('/api/business/products',d)
  const id=(await body(await products({name:'Voucher',token:'KAS',units:'500',digital:'codes'}))).id
  await body(await products({action:'codes',id,codes:['ONLY']}))
  const a=await body(await w.make('KAS','A','500',{product:id}))
  assert.equal((await w.make('KAS','B','500',{product:id})).status,409,'one code, one open order')
  const tx=w.send(a)
  await body(await w.act(a.id))
  await body(await w.make('KAS','B','500',{product:id}))
  w.settle()
  await body(await w.pays(a,tx))
  const item=async()=>(await body(await w.call('pay',{},'/api/goods',{id:a.id}))).state
  assert.equal(await item(),'locked')
  await body(await w.act(a.id,'accept'))
  assert.equal(await item(),'ready')
})

test('Write keys may revoke but not accept, read keys neither, and the webhook hears of both',async t=>{
  const w=await setup(t)
  w.sql.prepare('INSERT INTO hooks VALUES(?,?,?)').run('m','https://shop.example.org/events','secret')
  const key=async scope=>({Authorization:'Bearer '+(await body(await w.api('/api/business/developers',{name:scope,scope}))).secret})
  const [read,write,sandbox]=[await key('read'),await key('write'),await key('test')]
  const a=await body(await w.make('USDT','A'))
  assert.equal((await w.act(a.id,'revoke',read)).status,403)
  assert.equal((await w.act(a.id,'revoke',sandbox)).status,403)
  assert.equal((await body(await w.act(a.id,'revoke',write))).status,'revoked')
  const tx=w.send(a)
  w.settle()
  await body(await w.pays(a,tx))
  assert.equal((await w.act(a.id,'accept',write)).status,403)
  await body(await w.act(a.id,'accept'))
  await w.gateway.biz.flush()
  assert.deepEqual(w.chain.hooks.map(h=>h.status).sort(),['paid','pending','revoked'])
})

test('Automatic billing leaves a revoked invoice behind and bills the next period',async t=>{
  const w=await setup(t)
  const customer=(await body(await w.api('/api/business/customers',{name:'Sari',email:'sari@example.com'}))).id
  const next=Math.ceil(Date.now()/day)*day
  await body(await w.api('/api/business/subscriptions',{customer,token:'KAS',units:'2500000000',days:7,next,auto:true}))
  // The bill itself goes out through Resend, which this network does not have.
  await w.until(next+60000)
  const [plan]=await body(await w.api('/api/business/subscriptions'))
  await body(await w.act(plan.bill.invoice))
  assert.equal((await w.api('/api/business/subscriptions',{action:'resend',id:plan.id})).status,409)
  await w.until(next+7*day+3600000)
  const [later]=await body(await w.api('/api/business/subscriptions'))
  assert.equal(later.bill.period,next+7*day)
  assert.equal(later.bill.status,'pending')
})

// Invoices from before shared store wallets count every transfer to their address.
function older(w,units='2500000000',id='0x'+'9'.repeat(64)){
  w.sql.prepare('INSERT INTO kas_invoices(id,requestId,recipient,units,created,startScore,orderRef) VALUES(?,?,?,?,?,?,?)')
    .run(id,'m:old',kaspa,units,Date.now(),w.chain.score,'OLD')
  return {id,orderRef:'OLD',units,token:'KAS'}
}

test('Revoking an older KAS invoice frees its address, and old and new never share a transfer',async t=>{
  const w=await setup(t),old=older(w)
  const refused=await w.make('KAS','A')
  assert.equal(refused.status,409,'the open one keeps the address')
  const done=await body(await w.act(old.id))
  assert.deepEqual([done.status,done.received,done.orderRef],['revoked','0','OLD'])
  assert.equal((await body(await w.act(old.id))).revokedAt,done.revokedAt)
  const seen=await w.seen(old.id)
  assert.deepEqual([seen.status,'recipient' in seen,'units' in seen],['revoked',false,false])
  assert.equal((await body(await w.api('/api/report/invoices'))).total,1,'still listed once')
  // Other amounts at the address are the new links' alone, found without a transaction ID.
  const other=await body(await w.make('KAS','B','700000000')),tx=w.send(other)
  await w.until(Date.now()+60000)
  w.settle()
  await w.until(Date.now()+60000)
  assert.equal((await w.seen(other.id)).status,'paid')
  assert.ok([409,422].includes((await w.pays(old,tx)).status))
  assert.equal((await w.seen(old.id)).received,'0')
  // The same price: the newer link has an amount of its own, and one transfer pays one invoice.
  const same=await body(await w.make('KAS','OLD')),paid=w.send(same)
  w.settle()
  assert.equal((await w.pays(old,paid)).status,422)
  assert.equal((await body(await w.pays(same,paid))).status,'paid')
  const late=w.send(old)
  w.settle()
  assert.equal((await body(await w.pays(old,late))).received,old.units)
  assert.equal((await body(await w.act(old.id,'accept'))).status,'paid')
  assert.equal((await w.report()).assets.find(x=>x.token==='KAS').received,String(BigInt(old.units)+BigInt(same.units)+BigInt(other.units)))
})

test('A late transfer for a revoked older invoice is found on its own',async t=>{
  const w=await setup(t),old=older(w)
  await body(await w.act(old.id))
  w.send(old)
  await w.until(Date.now()+60000)
  w.settle()
  await w.until(Date.now()+60000)
  assert.deepEqual((await w.report()).review.items.map(r=>[r.id,r.received]),[[old.id,old.units]])
})

test('An older KAS invoice that turns out to be paid is not revoked',async t=>{
  const w=await setup(t),old=older(w)
  w.sql.prepare('INSERT INTO hooks VALUES(?,?,?)').run('m','https://shop.example.org/events','secret')
  w.sql.prepare('UPDATE kas_invoices SET checkedAt=?').run(Date.now())
  w.send(old)
  assert.equal((await w.act(old.id)).status,409,'waiting for confirmations')
  assert.equal((await w.seen(old.id)).status,'confirming')
  w.settle()
  assert.equal((await w.act(old.id)).status,409)
  assert.equal((await w.seen(old.id)).status,'paid')
  await body(await w.make('KAS','A'))
  await w.gateway.biz.flush()
  assert.ok(w.chain.hooks.some(h=>h.invoice===old.id&&h.status==='paid'))
})

test('A partly paid older KAS invoice can be revoked and keeps what it received',async t=>{
  const w=await setup(t),old=older(w),part=w.send({...old,units:'1000000000'})
  assert.equal((await w.act(old.id)).status,409,'its transfer is still confirming')
  w.settle()
  const done=await body(await w.act(old.id))
  assert.deepEqual([done.status,done.received,done.tx,done.paidAt,done.missing],['revoked','1000000000',part,null,'0'])
  const report=await w.report()
  assert.equal(report.assets.find(x=>x.token==='KAS').received,'1000000000')
  assert.deepEqual(report.review.items.map(r=>r.id),[old.id])
  assert.equal((await w.act(old.id,'accept')).status,409,'a part is not the whole')
  assert.equal((await w.make('KAS','OLD')).status,409,'its number stays taken')
  const refund=units=>w.api('/api/business/refunds',{invoice:old.id,name:'dicabut',units})
  assert.equal((await refund('1000000001')).status,409)
  await body(await refund('1000000000'))
  // The part belongs to the old invoice, also when a new link asks for exactly that much.
  const next=await body(await w.make('KAS','A','1000000000'))
  assert.ok([409,422].includes((await w.pays(next,part)).status))
  await w.until(Date.now()+60000)
  assert.equal((await w.seen(old.id)).received,'1000000000','later rounds do not drop it')
})

test('An older KAS invoice stays as it was while the network cannot be read, and in single-use accounts',async t=>{
  const w=await setup(t),old=older(w),online=globalThis.fetch
  globalThis.fetch=async()=>new Response('{}',{status:500})
  assert.equal((await w.act(old.id)).status,503)
  globalThis.fetch=online
  assert.equal((await w.seen(old.id)).status,'pending')
  w.sql.prepare('DELETE FROM identities').run()
  assert.equal((await w.act(old.id)).status,409)
})

test('An old database gains the column',async t=>{
  const {DatabaseSync}=await import('node:sqlite'),{bscStore}=await import('../bsc.js')
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(`CREATE TABLE bsc_invoices(id TEXT PRIMARY KEY,merchant TEXT NOT NULL,requestId TEXT NOT NULL,recipient TEXT NOT NULL,units TEXT NOT NULL,
    orderRef TEXT,created INTEGER NOT NULL,startBlock INTEGER NOT NULL,tx TEXT UNIQUE,blockHash TEXT,paidAt INTEGER,UNIQUE(merchant,requestId));
    INSERT INTO bsc_invoices VALUES('0x1','m','r','0xa','5','O',1,1,NULL,NULL,NULL)`)
  assert.equal(bscStore(db).revoke('0x1').status,'revoked')
  assert.equal(bscStore(db).get('0x1').status,'revoked')
})

test('Revocation stops if a merchant is frozen while the Kaspa indexer is reading',async t=>{
  const w=await setup(t),old=older(w),online=globalThis.fetch
  globalThis.fetch=async(url,options)=>{
    if(url.includes('/addresses/'))w.sql.exec("INSERT INTO merchant_freezes VALUES('m',1,'review')")
    return online(url,options)
  }
  assert.equal((await w.act(old.id)).status,423)
  assert.equal((await w.seen(old.id)).status,'suspended')
  assert.equal(w.sql.prepare('SELECT COUNT(*) AS n FROM kas_invoices').get().n,1)
})

test('A truncated indexer history cannot release the old address for reuse',async t=>{
  const w=await setup(t),old=older(w),online=globalThis.fetch
  globalThis.fetch=async(url,options)=>url.includes('/addresses/')?
    Response.json([],{headers:{'x-next-page-before':String(Date.now())}}):online(url,options)
  assert.equal((await w.act(old.id)).status,503)
  assert.equal((await w.seen(old.id)).status,'pending')
  assert.equal((await w.make('KAS','NEW')).status,409)
})

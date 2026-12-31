import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {BSC_USDT,bscStore,validBscAddress} from './bsc.js'

const address='0x'+'a'.repeat(40),from='0x'+'b'.repeat(40)
const tx='0x'+'c'.repeat(64),blockHash='0x'+'d'.repeat(64)
const units='1234567890123456789'
const topic=address=>'0x'+address.slice(2).padStart(64,'0')
const encode=n=>'0x'+BigInt(n).toString(16).padStart(64,'0')
const event='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
// One round of the search, for one order.
const detect=async(store,id)=>(await store.find([{id}])).found.get(id)
async function fixture(t,sender=null){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const store=bscStore(db)
  const chain={height:100,change:()=>{}}
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    const {method,params}=JSON.parse(options.body)
    const hash= ['eth_getTransactionByHash','eth_getTransactionReceipt'].includes(method)?params[0]:tx
    const base={transactionHash:hash,blockHash,blockNumber:'0x65',transactionIndex:'0x0'}
    const log={...base,topics:[event,topic(from),topic(address)],address:BSC_USDT,data:encode(units),removed:false}
    const result={
      eth_getTransactionByHash:{hash,blockHash,from,to:BSC_USDT,input:'0xa9059cbb'+topic(address).slice(2)+encode(units).slice(2)+(chain.tag||'')},
      eth_getLogs:[log],eth_chainId:'0x38',eth_blockNumber:'0x'+chain.height.toString(16),
      eth_getTransactionReceipt:{...base,status:'0x1',from,to:BSC_USDT,logs:[log]},
      eth_getBlockByNumber:{hash:blockHash,number:'0x65',transactions:[tx],timestamp:'0x'+Math.floor(Date.now()/1000).toString(16)}
    }
    if(url.includes('bnbchain.org'))chain.change(result,log)
    return Response.json({id:1,jsonrpc:'2.0',result:result[method]})
  })
  const row=await store.create('merchant','order-123',units,null,address,undefined,undefined,sender)
  chain.height=115
  return {row,chain,store}
}

test('BEP-20 rejects malformed checksums, burn addresses and token contract',()=>{
  assert.ok(validBscAddress(address))
  for(const invalid of ['0x123','0x'+'0'.repeat(40),'0x'+'0'.repeat(36)+'dead',BSC_USDT,
    '0xA'+'a'.repeat(39),null])assert.equal(validBscAddress(invalid),false)
})

test('BSC rejects ambiguous open amounts and supports idempotent retries',async t=>{
  const {store,row}=await fixture(t)
  assert.deepEqual(await store.create('merchant','order-123',units,null,address),row)
  await assert.rejects(store.create('merchant','order-123','5',null,address),{status:409})
  await assert.rejects(store.create('second','order-123',units,null,address),{status:409})
  assert.deepEqual(store.list('second'),[])
  assert.equal(store.list('merchant').length,1)
  assert.equal(row.status,'pending')
  assert.equal(row.units,units)
  assert.equal(row.chain,'0x38')
  assert.equal(row.token,'USDT')
})

test('BSC payment requires 15 confirmations, tolerates concurrent retries and never overwrites settlement',async t=>{
  const {store,row,chain}=await fixture(t)
  chain.height=114
  await assert.rejects(store.verify(row,tx),{status:425})
  chain.height=115
  const [a,b]=await Promise.all([store.verify(row,tx),store.verify(row,tx)])
  assert.deepEqual(a,b)
  assert.equal(a.status,'paid')
  assert.equal(a.tx,tx)
  assert.equal(a.blockHash,blockHash)
  assert.deepEqual(await store.verify(row,tx),a)
  await assert.rejects(store.verify(row,blockHash),{status:409})
})

test('one RPC disagreement or malformed transfer keeps BSC invoice unpaid',async t=>{
  const {store,row,chain}=await fixture(t)
  for(const change of [
    a=>a.eth_chainId='0x1',
    a=>a.eth_getTransactionReceipt=null,
    a=>a.eth_getTransactionReceipt.status='0x0',
    a=>a.eth_getTransactionReceipt.to=address,
    a=>a.eth_getTransactionReceipt.blockNumber='0x64',
    a=>a.eth_getBlockByNumber.timestamp='0x1',
    a=>a.eth_getBlockByNumber.hash=tx,
    a=>a.eth_getBlockByNumber.transactions=[],
    (a,l)=>l.address=address,
    (a,l)=>l.data=encode(BigInt(units)+1n),
    (a,l)=>l.topics[2]=topic(from),
    (a,l)=>l.topics[1]=topic(address),
    (a,l)=>l.removed=true,
    (a,l)=>a.eth_getTransactionReceipt.logs.push(l),
    (a,l)=>{l.blockHash=a.eth_getBlockByNumber.hash=a.eth_getTransactionReceipt.blockHash=tx},
    ()=>{throw Error('RPC down')}
  ]){
    chain.change=change
    await assert.rejects(store.verify(row,tx),e=>[409,425,503].includes(e.status))
    assert.equal(store.get(row.id).status,'pending')
  }
})

test('BEP-20 product invoice requires the sender recorded at checkout',async t=>{
  const {store,row}=await fixture(t,'0x'+'e'.repeat(40))
  await assert.rejects(store.verify(row,tx),/Wrong sending wallet/)
  assert.equal(store.get(row.id).status,'pending')
})

test('Automatic USDT discovery checks both RPC receipts before settlement',async t=>{
  const {store,row,chain}=await fixture(t)
  chain.change=r=>{r.eth_getTransactionReceipt.status='0x0'}
  assert.equal((await detect(store,row.id)).row.status,'pending')
  chain.change=()=>{}
  const match=await detect(store,row.id)
  assert.equal(match.row.status,'paid')
  assert.equal(match.row.tx,tx)
})

test('BSC requires matching signed calldata even with identical Transfer logs',async t=>{
  const {row,chain,store}=await fixture(t)
  chain.height=100
  const tag='44504701'+'aa'.repeat(16)
  const marked=await store.create('merchant','other-order',units,'ref',address,undefined,undefined,null,tag)
  chain.height=115
  await assert.rejects(store.verify(marked,tx),{status:409})
  chain.tag=tag
  await assert.rejects(store.verify(row,tx),{status:409})
  assert.equal((await detect(store,marked.id)).row.status,'paid')
})

// The same bytes are pinned in DrackPayTest.kt of Drack-Wallet-Manager. Change both together.
test('calldata signed by DRACK Wallet settles its own invoice and no other',async t=>{
  const recipient='0x'+'a1'.repeat(20),amount='25001300000000000001',tag='44504701'+'0123456789abcdef'.repeat(2)
  const input='0xa9059cbb000000000000000000000000a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a10000000000000000000000000000000000000000000000015af675e32ef94001'
  for(const [sent,own] of [[input,'plain'],[input+tag,'tagged']])await t.test(own,async t=>{
    const {store,chain}=await fixture(t)
    const gateway=globalThis.fetch
    t.mock.method(globalThis,'fetch',async(url,options)=>{
      const body=await (await gateway(url,options)).json(),{method}=JSON.parse(options.body)
      if(method==='eth_getTransactionByHash')body.result.input=sent
      if(method==='eth_getTransactionReceipt')Object.assign(body.result.logs[0],{topics:[event,topic(from),topic(recipient)],data:encode(amount)})
      return Response.json(body)
    })
    chain.height=100
    const invoices={}
    for(const [name,mark] of [['plain',null],['tagged',tag],['other',tag.slice(0,-1)+'0']])
      invoices[name]=await store.create('wallet',name,amount,null,recipient,undefined,undefined,null,mark)
    chain.height=115
    for(const name in invoices)if(name!==own)await assert.rejects(store.verify(invoices[name],tx),{status:409},name)
    assert.equal((await store.verify(invoices[own],tx)).status,'paid')
  })
})

test('USDT payout proof checks both RPCs, the schedule, transfer logs and confirmations',async t=>{
  const {bscPayoutProof}=await import('./bsc.js')
  const {chain}=await fixture(t)
  const data={created:Date.now(),recipient:address,units}
  assert.deepEqual(await bscPayoutProof(data,tx),{from,blockHash})
  await assert.rejects(bscPayoutProof({...data,created:Date.now()+5000},tx),{status:409})
  await assert.rejects(bscPayoutProof({...data,units:'1'},tx),{status:409})
  chain.height=114
  await assert.rejects(bscPayoutProof(data,tx),{status:425})
  chain.height=115
  chain.change=(_,log)=>{log.removed=true}
  await assert.rejects(bscPayoutProof(data,tx),{status:409})
})

test('One USDT search serves many orders, at any age, and tells equal amounts apart by their tag',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const store=bscStore(db),shop='0x'+'f'.repeat(40)
  const chain={height:100,transfers:[],calls:[],refuse:0,second:0}
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const {method,params}=JSON.parse(options.body),main=url.includes('publicnode')
    chain.calls.push(method)
    if(main&&chain.refuse&&chain.refuse--)return new Response('',{status:429})
    const hex=n=>'0x'+n.toString(16),hashOf=n=>'0x'+String(n).padStart(64,'9')
    const inBlock=x=>chain.transfers.filter(y=>y.block===x.block).map(y=>y.tx)
    const log=x=>({transactionHash:x.tx,blockHash:hashOf(x.block),blockNumber:hex(x.block),transactionIndex:hex(inBlock(x).indexOf(x.tx)),address:BSC_USDT,
      topics:[event,topic(from),topic(x.to)],data:encode(x.units),removed:false})
    const x=chain.transfers.find(x=>x.tx===params[0]||hex(x.block)===params[0])
    const answer={
      eth_chainId:()=>'0x38',eth_blockNumber:()=>hex(chain.height-(main?0:chain.second)),
      eth_getLogs:()=>{
        const [low,high]=[params[0].fromBlock,params[0].toBlock].map(Number)
        chain.range=[low,high]
        return chain.transfers.filter(x=>x.block>=low&&x.block<=high&&params[0].topics[2].includes(topic(x.to))).map(log)
      },
      eth_getTransactionByHash:()=>({hash:x.tx,blockHash:hashOf(x.block),from,to:BSC_USDT,
        input:'0xa9059cbb'+topic(x.to).slice(2)+encode(x.units).slice(2)+(x.tag||'')}),
      eth_getTransactionReceipt:()=>({...log(x),status:'0x1',from,to:BSC_USDT,logs:[log(x)]}),
      eth_getBlockByNumber:()=>({hash:hashOf(x.block),number:hex(x.block),transactions:inBlock(x),timestamp:hex(Math.floor(Date.now()/1000)+5)})
    }
    return Response.json({id:1,jsonrpc:'2.0',result:answer[method]()})
  })
  let n=0
  const send=(amount,extra={})=>{
    const x={tx:'0x'+(++n).toString(16).padStart(64,'0'),block:chain.height,to:address,units:amount,...extra}
    chain.transfers.push(x)
    return x.tx
  }
  const create=(ref,tag=null,to=address)=>store.create('merchant',ref,'500',ref,to,undefined,undefined,null,tag)
  send('500') // Before any order.
  const tag='44504701'+'cd'.repeat(16)
  const plain=await create('plain-order'),tagged=await create('tagged-order',tag),elsewhere=await create('second-shop',null,shop)
  const jobs=[plain,tagged,elsewhere].map(({id})=>({id}))
  // Long after the order: the search starts where the node still answers.
  chain.height=60000
  for(const amount of ['499','501','50000'])send(amount) // Short, over and another order's price.
  send('500',{to:'0x'+'9'.repeat(40)}) // Someone else's shop.
  chain.height+=20
  chain.calls=[]
  let round=await store.find(jobs)
  assert.deepEqual(chain.calls,['eth_blockNumber','eth_getLogs'],'one search for three orders')
  assert.deepEqual(chain.range,[60020-14-9000,60020-14])
  for(const {id} of jobs)assert.deepEqual([round.found.get(id).row.status,round.found.get(id).cursor],['pending',60006])
  const marked=send('500',{tag}),bare=send('500'),other=send('500',{to:shop})
  chain.height+=14
  chain.second=3 // The second node is three blocks behind, so nothing is paid yet.
  round=await store.find(jobs)
  assert.deepEqual(round.found.get(plain.id),{row:store.get(plain.id),soon:true})
  assert.equal(store.get(tagged.id).status,'pending')
  chain.second=0
  chain.refuse=1
  // Two verifications a round. The order that was not reached keeps its place.
  round=await store.find(jobs)
  assert.equal(round.failed,undefined,'one refusal is tried again')
  assert.equal(round.found.has(elsewhere.id),false)
  await store.find(jobs)
  assert.deepEqual([plain,tagged,elsewhere].map(r=>store.get(r.id).tx),[bare,marked,other])
  // Nothing is asked for settled orders. A refusal that lasts is reported, not guessed around.
  chain.calls=[]
  await store.find(jobs)
  assert.deepEqual(chain.calls,[])
  const later=await create('later-order')
  chain.refuse=2
  assert.deepEqual(await store.find([{id:later.id}]),{found:new Map(),failed:true})
  assert.equal(store.get(later.id).status,'pending')
})

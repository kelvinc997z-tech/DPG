import {test} from 'node:test'
import assert from 'node:assert/strict'
import {world,body,start} from './world.js'
import {BSC_USDT} from '../bsc.js'

const url='/api/business/payouts',minute=60000
const store='0x'+'a1'.repeat(20),word=v=>BigInt(v).toString(16).padStart(64,'0'),hex=n=>'0x'+n.toString(16)
const event='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const person=n=>'0x'+String(n).padStart(2,'0').repeat(20)

// Two nodes that read the same small chain. Every transaction gets a block of its own.
async function setup(t,count=3,extra={}){
  const w=await world(t),chain={height:5000,nonce:7,txs:[],logs:true,down:false,searches:0}
  const mocked=globalThis.fetch
  t.mock.method(globalThis,'fetch',async(target,options)=>{
    if(!/bnbchain|publicnode/.test(target))return mocked(target,options)
    const {method,params}=JSON.parse(options.body)
    if(chain.down)return new Response(null,{status:500})
    const answer=result=>Response.json({jsonrpc:'2.0',id:1,result})
    const receipt=tx=>tx&&{transactionHash:tx.hash,transactionIndex:'0x0',blockNumber:hex(tx.block),blockHash:tx.blockHash,status:tx.ok?'0x1':'0x0',from:tx.from,logs:tx.logs}
    if(method==='eth_chainId')return answer('0x38')
    if(method==='eth_blockNumber')return answer(hex(chain.height))
    if(method==='eth_getTransactionCount'){chain.asked?.();chain.asked=null}
    if(method==='eth_getTransactionCount')return answer(hex(chain.nonce))
    if(method==='eth_getTransactionReceipt')return answer(receipt(chain.txs.find(x=>x.hash===params[0]))||null)
    if(method==='eth_getBlockByNumber'){
      const tx=chain.txs.find(x=>hex(x.block)===params[0])
      return answer({hash:tx.blockHash,number:params[0],transactions:[tx.hash]})
    }
    assert.equal(method,'eth_getLogs')
    chain.searches++
    if(!chain.logs)return new Response(null,{status:403})
    const [{fromBlock,toBlock,topics}]=params
    return answer(chain.txs.filter(x=>x.ok&&x.block>=Number(fromBlock)&&x.block<=Number(toBlock)).flatMap(x=>x.logs).filter(l=>l.topics[1]===topics[1]))
  })
  chain.send=(pays,{ok=true,from=store}={})=>{
    const block=++chain.height,hash='0x'+word(0xf000+block),blockHash='0x'+word(0xb000+block)
    chain.nonce++
    chain.txs.push({hash,block,blockHash,ok,from,logs:ok?pays.map(([to,units],i)=>({address:BSC_USDT,topics:[event,'0x'+word(store),'0x'+word(to)],
      data:'0x'+word(units),removed:false,transactionHash:hash,blockHash,blockNumber:hex(block),transactionIndex:'0x0',logIndex:hex(i)})):[]})
    return hash
  }
  t.mock.timers.setTime(start)
  const api=w.shop('alpha','Alpha','kaspa:alpha')
  w.sql.prepare('INSERT INTO wallets VALUES(?,?)').run(store,'alpha')
  const items=Array.from({length:count},(_,i)=>({ref:'p'+(i+1),token:'USDT',units:String((i+1)*10**6),recipient:person(i+11)}))
  await body(await api(url,{action:'plan',due:Date.now(),interval:0,items,...extra}))
  const rows=async()=>(await body(await api(url))).sort((a,b)=>a.ref<b.ref?-1:1)
  const states=async()=>(await rows()).map(r=>r.state).join()
  return {...w,chain,api,rows,states,ids:(await rows()).map(r=>r.id)}
}
const refuse=async(response,status,message)=>{assert.equal(response.status,status);if(message)assert.match((await response.json()).error,message)}

test('One signed batch pays and verifies every row through its own transfer log',async t=>{
  const {api,chain,ids,rows,states}=await setup(t,3,{interval:7})
  const {send,transfers}=await body(await api(url,{action:'start',ids,from:store.toUpperCase().replace('X','x'),batch:true}))
  assert.deepEqual(transfers.map(r=>[r.recipient,r.units]),[[person(11),'1000000'],[person(12),'2000000'],[person(13),'3000000']])
  assert.equal(await states(),'sending,sending,sending')
  // Locked: nobody can send, cancel or record these rows again.
  await refuse(await api(url,{action:'start',ids:[ids[0]],from:store,batch:false}),409,/Schedule changed/)
  await refuse(await api(url,{action:'cancel',id:ids[0]}),409)
  await refuse(await api(url,{action:'record',id:ids[0],tx:'0x'+'e'.repeat(64)}),409)
  const tx=chain.send(transfers.map(r=>[r.recipient,r.units]))
  await body(await api(url,{action:'sent',send,tx}))
  await refuse(await api(url,{action:'release',send}),409)
  chain.height+=5
  assert.equal((await body(await api(url,{action:'settle'}))).locked.length,3,'not deep enough yet')
  chain.height+=20
  assert.deepEqual((await body(await api(url,{action:'settle'}))).locked,[])
  const done=(await rows()).filter(r=>r.state==='verified')
  assert.deepEqual(done.map(r=>[r.ref,r.tx,r.proof.from]),[['p1',tx,store],['p2',tx,store],['p3',tx,store]])
  assert.equal(done.some(r=>r.send),false)
  const next=(await rows()).filter(r=>r.state==='planned')
  assert.deepEqual(next.map(r=>r.due),Array(3).fill(done[0].due+7*86400000))
  await body(await api(url,{action:'settle'}))
  assert.equal((await rows()).length,6,'nothing is counted twice')
})

test('Only the owner of a registered wallet can lock rows, and only USDT that is due',async t=>{
  const {api,shop,sql,chain,ids,states}=await setup(t)
  const beta=shop('beta','Beta','kaspa:beta')
  await refuse(await beta(url,{action:'start',ids,from:store,batch:true}),409,/Unregistered/)
  await refuse(await api(url,{action:'start',ids,from:person(77),batch:true}),409,/Unregistered/)
  await refuse(await api(url,{action:'start',ids,from:store,batch:false}),400)
  await refuse(await api(url,{action:'start',ids:[ids[0],ids[0]],from:store,batch:true}),400)
  await refuse(await api(url,{action:'start',ids:Array(11).fill('x').map((x,i)=>x+i),from:store,batch:true}),400)
  sql.prepare('UPDATE payout_plans SET due=due+? WHERE id=?').run(minute,ids[1])
  await refuse(await api(url,{action:'start',ids,from:store,batch:true}),409,/Schedule changed/)
  assert.equal(await states(),'planned,planned,planned')
  const {send}=await body(await api(url,{action:'start',ids:[ids[0]],from:store,batch:false}))
  for(const action of ['release','unlock','settle'])await refuse(await beta(url,{action,send}),409)
  await refuse(await beta(url,{action:'sent',send,tx:'0x'+'1'.repeat(64)}),409)
  chain.asked=()=>sql.exec("INSERT INTO merchant_freezes VALUES('alpha',1,'review')")
  await refuse(await api(url,{action:'start',ids:[ids[2]],from:store,batch:false}),423)
  assert.equal(sql.prepare("SELECT count(*) n FROM payout_plans WHERE state='sending'").get().n,1)
})

test('A refusal in the wallet opens the rows, silence keeps them locked until the chain answers',async t=>{
  const {api,chain,ids,states,rows}=await setup(t,2)
  let {send}=await body(await api(url,{action:'start',ids,from:store,batch:true}))
  await body(await api(url,{action:'release',send}))
  assert.equal(await states(),'planned,planned')
  ;({send}=await body(await api(url,{action:'start',ids,from:store,batch:true})))
  await refuse(await api(url,{action:'unlock',send}),409,/Too early/)
  t.mock.timers.setTime(Date.now()+11*minute)
  // A quiet search over a stalled chain proves nothing.
  await refuse(await api(url,{action:'unlock',send}),409,/No clear answer/)
  chain.height+=1400
  // Neither does a node that refuses the search, nor the wallet's own count for a batch.
  chain.logs=false
  await refuse(await api(url,{action:'unlock',send}),409,/No clear answer/)
  chain.logs=true
  assert.equal((await rows())[0].send.unlock<=Date.now(),true)
  await body(await api(url,{action:'unlock',send}))
  assert.equal(await states(),'planned,planned')
  // One row was paid after all, although the wallet never told this page: unlocking finds it.
  ;({send}=await body(await api(url,{action:'start',ids:[ids[0]],from:store,batch:false})))
  const tx=chain.send([[person(11),'1000000']])
  chain.height+=1400
  t.mock.timers.setTime(Date.now()+61*minute)
  assert.equal((await body(await api(url,{action:'unlock',send}))).sent,true)
  assert.deepEqual((await rows()).map(r=>[r.state,r.tx]),[['verified',tx],['planned',null]])
})

test('Without a log search the wallet count decides, and a gap in the search is never taken for an answer',async t=>{
  const {api,chain,ids,states}=await setup(t,2)
  const {send}=await body(await api(url,{action:'start',ids:[ids[0]],from:store,batch:false}))
  chain.logs=false
  chain.height+=1400
  t.mock.timers.setTime(Date.now()+11*minute)
  chain.nonce++
  await refuse(await api(url,{action:'unlock',send}),409,/No clear answer/)
  chain.nonce--
  await body(await api(url,{action:'unlock',send}))
  const again=await body(await api(url,{action:'start',ids:[ids[1]],from:store,batch:true}))
  chain.logs=true
  chain.height+=20000 // Further back than the nodes search.
  t.mock.timers.setTime(Date.now()+11*minute)
  await refuse(await api(url,{action:'unlock',send:again.send}),409,/No clear answer/)
  assert.equal(await states(),'planned,sending')
})

test('A failed transaction sends nothing, and the alarm finishes a payout after the page is closed',async t=>{
  const {api,chain,ids,states,until,sql,alarm}=await setup(t,2)
  let {send}=await body(await api(url,{action:'start',ids,from:store,batch:true}))
  await body(await api(url,{action:'sent',send,tx:chain.send([],{ok:false})}))
  chain.height+=20
  await body(await api(url,{action:'settle'}))
  assert.equal(await states(),'sending,sending')
  await body(await api(url,{action:'unlock',send}))
  assert.equal(await states(),'planned,planned')
  await body(await api(url,{action:'start',ids:[ids[0]],from:store,batch:false}))
  await body(await api(url,{action:'start',ids:[ids[1]],from:store,batch:false}))
  chain.send([[person(12),'2000000']])
  chain.down=true
  await until(Date.now()+3*minute)
  chain.down=false
  chain.send([[person(11),'1000000']])
  chain.height+=20
  await until(Date.now()+10*minute)
  assert.equal(await states(),'verified,verified')
  assert.equal(sql.prepare('SELECT count(*) n FROM payout_sends').get().n,0)
  await until(Date.now()+60*minute)
  assert.equal(alarm(),null,'the alarm rests')
})

test('Equal transfers are matched one to one, and a verified TX ID is not used again',async t=>{
  const {api,chain,sql,rows,ids}=await setup(t,2)
  const details=JSON.parse(sql.prepare('SELECT details FROM payout_plans WHERE id=?').get(ids[0]).details)
  sql.prepare('UPDATE payout_plans SET details=? WHERE id=?').run(JSON.stringify(details),ids[1])
  await body(await api(url,{action:'start',ids:[ids[0]],from:store,batch:false}))
  await body(await api(url,{action:'start',ids:[ids[1]],from:store,batch:false}))
  const tx=chain.send([[person(11),'1000000']])
  chain.height+=20
  assert.equal((await body(await api(url,{action:'settle'}))).locked.length,1)
  assert.equal((await body(await api(url,{action:'settle'}))).locked.length,1,'one transfer pays one row')
  await body(await api(url,{action:'plan',due:Date.now(),interval:0,items:[{ref:'z',token:'USDT',units:'5',recipient:person(40)}]}))
  const z=(await rows()).find(r=>r.ref==='z')
  await refuse(await api(url,{action:'record',id:z.id,tx}),409,/Duplicate/)
  assert.equal((await rows()).filter(r=>r.tx===tx).length,1)
})

test('A list holds fifty rows',async t=>{
  const {api}=await setup(t)
  const items=n=>Array.from({length:n},(_,i)=>({ref:('r'+i).padEnd(40,'x'),token:'USDT',units:'9'.repeat(24),recipient:person(20)}))
  const plan=n=>api(url,{action:'plan',due:Date.now(),interval:0,items:items(n)})
  await refuse(await plan(51),400)
  assert.equal((await body(await plan(50))).planned,50)
})

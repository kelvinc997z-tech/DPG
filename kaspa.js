import {atomic} from './atomic.js'
import {randomBytes} from 'node:crypto'
import {Address} from 'kaspa-wasm'
import {payable,pace,watchable,isDust,transferStore} from './match.js'

function requireValue(ok,status,message){
  if(!ok)throw Object.assign(Error(message),{status})
}
const hex=/^[a-f0-9]{64}$/
const native='0'.repeat(40)
// About two minutes at 10 blocks per second, the wait Kraken lists for KAS deposits.
// A local risk threshold, not a network finality guarantee.
export const CONFIRMATIONS=1200
// api.kaspa.org charges a listing by its page size against a shared allowance, so
// ask for little first. A single-use address rarely needs a second page.
const PAGES=[20,100,200,200]
export function validKaspa(address){
  try{
    if(!/^kaspa:[a-z0-9]{60,65}$/.test(address))return false
    const parsed=new Address(address)
    try{return parsed.toString()===address}finally{parsed.free()}
  }catch{return false}
}
function indexer(){
  let blockedUntil=0,calls=0
  async function request(path,options={}){
    requireValue(Date.now()>=blockedUntil,503,'Kaspa indexer is busy, checking resumes shortly')
    calls++
    const res=await fetch('https://api.kaspa.org'+path,{redirect:'manual',signal:AbortSignal.timeout(8000),...options})
    if(res.status===429)blockedUntil=Date.now()+Math.min(Math.max(Number(res.headers.get('retry-after'))||60,1),600)*1000
    requireValue(res.status!==404,404,'Kaspa transaction not found')
    requireValue(res.ok,503,'Kaspa indexer unavailable')
    return res
  }
  const mainnet=async path=>(await request(path)).json()
  const score=async()=>{
    const {blueScore}=await mainnet('/info/virtual-chain-blue-score')
    requireValue(Number.isSafeInteger(blueScore)&&blueScore>0,503,'Invalid blue score')
    return blueScore
  }
  // When each address last took part in a transaction. One unit per address, where reading its
  // history costs 21, so an address is only read after something happened there.
  async function latest(addresses){
    const res=await request('/addresses/active',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({addresses})})
    const rows=await res.json()
    requireValue(Array.isArray(rows),503,'Kaspa indexer unavailable')
    return new Map(rows.filter(r=>r.active===false||Number.isSafeInteger(r.lastTxBlockTime)).map(r=>[r.address,r.active?r.lastTxBlockTime:0]))
  }
  // Newest first, back to an hour before the invoice. complete says nothing newer was left out.
  async function history(address,created){
    const query='&resolve_previous_outpoints=light&fields=transaction_id,subnetwork_id,block_time,is_accepted,'+
      'accepting_block_hash,accepting_block_blue_score,inputs,outputs'
    const found=new Map()
    let before='', complete=false
    for(const limit of PAGES){
      const res=await request('/addresses/'+address+'/full-transactions-page?limit='+limit+before+query)
      const rows=await res.json(), next=res.headers.get('x-next-page-before')
      requireValue(Array.isArray(rows),503,'Kaspa indexer unavailable')
      for(const tx of rows)found.set(tx.transaction_id,tx)
      complete=!next||Number(next)<created-3600000
      if(complete)break
      requireValue(/^[0-9]+$/.test(next),503,'Kaspa indexer unavailable')
      before='&before='+next
    }
    return {txs:[...found.values()],complete}
  }
  return {mainnet,score,history,latest,busy:()=>Date.now()<blockedUntil,calls:()=>calls}
}
const paysTo=(tx,address)=>(tx.outputs||[]).filter(o=>o.script_public_key_address===address&&
  Number.isInteger(o.amount)&&o.amount>0)
// Wallets often return change to the address they spend from. When the merchant
// moves funds out of an invoice address, that change is not a customer payment.
function incoming(txs,address){
  const own=new Set(txs.flatMap(tx=>paysTo(tx,address).map(o=>tx.transaction_id+':'+o.index)))
  return txs.filter(tx=>hex.test(tx.transaction_id)&&tx.subnetwork_id===native&&tx.inputs?.length>0&&
    !tx.inputs.some(i=>i.previous_outpoint_address===address||
      own.has(i.previous_outpoint_hash+':'+i.previous_outpoint_index)))
    .map(tx=>({tx,amount:paysTo(tx,address).reduce((sum,o)=>sum+BigInt(o.amount),0n)}))
    .filter(p=>p.amount>0n)
}

export function kaspaStore(db,addresses,owner=()=>null,transfers=transferStore(db)){
  const {mainnet,score,history,latest,busy,calls}=indexer()
  requireValue(addresses.every(validKaspa)&&new Set(addresses).size===addresses.length,500,'Invalid or duplicate Kaspa mainnet address')
  db.exec(`CREATE TABLE IF NOT EXISTS kas_invoices(
    id TEXT PRIMARY KEY, requestId TEXT UNIQUE NOT NULL, recipient TEXT UNIQUE NOT NULL,
    units TEXT NOT NULL, created INTEGER NOT NULL, startScore INTEGER NOT NULL,
    tx TEXT UNIQUE, blockHash TEXT, paidAt INTEGER)`)
  if(!db.prepare('PRAGMA table_info(kas_invoices)').all().some(c=>c.name==='checkedAt'))
    db.exec('ALTER TABLE kas_invoices ADD COLUMN checkedAt INTEGER')
  if(!db.prepare('PRAGMA table_info(kas_invoices)').all().some(c=>c.name==='orderRef'))
    db.exec('ALTER TABLE kas_invoices ADD COLUMN orderRef TEXT')
  // score is null while a transaction is not accepted, for example after a reorganisation.
  db.exec(`CREATE TABLE IF NOT EXISTS kas_payments(
    invoice TEXT NOT NULL, tx TEXT NOT NULL, amount TEXT NOT NULL, blockHash TEXT, score INTEGER,
    depth INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL, confirmedAt INTEGER, PRIMARY KEY(invoice,tx))`)
  // Databases from before kas_payments kept one matching transaction on the invoice itself.
  db.exec(`INSERT OR IGNORE INTO kas_payments(invoice,tx,amount,blockHash,depth,seen,confirmedAt)
    SELECT id,tx,units,blockHash,0,COALESCE(paidAt,created),paidAt FROM kas_invoices WHERE tx IS NOT NULL`)
  // Keep the original single-address table intact for legacy invoices.
  db.exec(`CREATE TABLE IF NOT EXISTS kas_orders(
    id TEXT PRIMARY KEY,requestId TEXT UNIQUE NOT NULL,recipient TEXT NOT NULL,units TEXT NOT NULL,
    created INTEGER NOT NULL,startScore INTEGER NOT NULL,tx TEXT UNIQUE,blockHash TEXT,paidAt INTEGER,
    checkedAt INTEGER,orderRef TEXT NOT NULL)`)
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS kas_open ON kas_orders(recipient,units) WHERE paidAt IS NULL')
  // price is what the merchant asked for and units what the payer sends. Orders from before
  // automatic detection have no price: their amount is not unique enough to match by itself.
  const columns=table=>db.prepare('PRAGMA table_info('+table+')').all().map(c=>c.name)
  if(!columns('kas_orders').includes('price')){
    db.exec('ALTER TABLE kas_orders ADD COLUMN price TEXT')
    db.exec('ALTER TABLE kas_orders ADD COLUMN accepted INTEGER')
  }
  db.exec('CREATE INDEX IF NOT EXISTS kas_recipient ON kas_orders(recipient)')
  db.exec('CREATE INDEX IF NOT EXISTS kas_amount ON kas_orders(recipient,units)')
  db.exec('CREATE INDEX IF NOT EXISTS kas_payment_tx ON kas_payments(tx)')
  db.exec('CREATE INDEX IF NOT EXISTS kas_unconfirmed ON kas_payments(invoice) WHERE confirmedAt IS NULL')
  // One row per shop address with an order made or opened in the last 30 days. Transfers accepted
  // at or before start are not ours to record. History has been read up to since, less ten
  // minutes for clocks that differ.
  if(!columns('kas_watch').length){
    db.exec('CREATE TABLE kas_watch(recipient TEXT PRIMARY KEY,start INTEGER NOT NULL,since INTEGER NOT NULL,active INTEGER NOT NULL)')
    db.prepare(`INSERT INTO kas_watch SELECT o.recipient,MAX(o.startScore),COALESCE((SELECT MIN(c.created) FROM kas_orders c
      JOIN kas_payments p ON p.invoice=c.id WHERE c.recipient=o.recipient AND c.paidAt IS NULL AND p.confirmedAt IS NULL),?),
      ? FROM kas_orders o WHERE o.paidAt IS NULL GROUP BY o.recipient`).run(Date.now()-600000,Date.now())
  }
  const fields='id,requestId,recipient,units,created,startScore,tx,blockHash,paidAt,checkedAt,orderRef'
  const invoices=`(SELECT ${fields},0 AS shared,NULL AS price,NULL AS accepted FROM kas_invoices
    UNION ALL SELECT ${fields},1 AS shared,price,accepted FROM kas_orders)`
  const counted=id=>db.prepare(`SELECT * FROM kas_payments WHERE invoice=?
    AND (confirmedAt IS NOT NULL OR score IS NOT NULL) ORDER BY seen,rowid`).all(id)
  const sum=rows=>rows.reduce((n,p)=>n+BigInt(p.amount),0n)
  function view(row){
    if(!row)return
    const {requestId,startScore,accepted,...invoice}=row
    const payments=counted(row.id), units=BigInt(row.units), received=sum(payments)
    return {...invoice,price:row.price??row.units,auto:!row.shared||!!row.price,accepted:!!accepted,token:'KAS',chain:'kaspa-mainnet',
      tx:payments[0]?.tx??null,blockHash:payments[0]?.blockHash??null,
      status:row.paidAt?'paid':!received?'pending':received<units?'underpaid':'confirming',
      received:String(received),
      missing:String(received<units&&!accepted?units-received:0n),
      excess:String(received>units?received-units:0n),
      required:CONFIRMATIONS,
      payments:payments.map(p=>({tx:p.tx,amount:p.amount,seen:p.seen,
        status:p.confirmedAt?'confirmed':'confirming',
        confirmations:p.confirmedAt?CONFIRMATIONS:Math.min(p.depth,CONFIRMATIONS)}))}
  }
  function get(id){
    const row=db.prepare(`SELECT * FROM ${invoices} WHERE id=?`).get(id)
    return row&&(addresses.includes(row.recipient)||owner(row.recipient))?row:null
  }
  const byRequest=key=>db.prepare(`SELECT * FROM ${invoices} WHERE requestId=?`).get(key)
  async function create(requestId,units,orderRef=null,pool=addresses,expected){
    requireValue(pool.length,503,'KAS mainnet disabled')
    const start=byRequest(requestId)?null:await score()
    return atomic(db,()=>{
      if(!byRequest(requestId)){
        const recipient=pool.find(a=>!db.prepare('SELECT 1 FROM kas_invoices WHERE recipient=?').get(a))
        requireValue(recipient,409,'No unused Kaspa addresses')
        requireValue(!expected||expected===recipient,409,'Receiving address changed')
        db.prepare('INSERT INTO kas_invoices(id,requestId,recipient,units,created,startScore,orderRef) VALUES(?,?,?,?,?,?,?)')
          .run('0x'+randomBytes(32).toString('hex'),requestId,recipient,units,Date.now(),start,orderRef)
      }
      const row=byRequest(requestId)
      requireValue(row.units===units&&row.orderRef===orderRef&&pool.includes(row.recipient),409,'Idempotency conflict')
      return view(row)
    })
  }
  async function createOrder(requestId,price,orderRef,recipient,guard){
    const start=byRequest(requestId)?null:await score()
    return atomic(db,()=>{
      const old=byRequest(requestId)
      if(old){
        requireValue((old.price??old.units)===price&&old.orderRef===orderRef&&old.recipient===recipient,409,'Idempotency conflict')
        return view(old)
      }
      guard()
      requireValue(!db.prepare('SELECT 1 FROM kas_invoices WHERE recipient=? AND paidAt IS NULL').get(recipient),409,'Legacy invoice still open')
      const units=payable(price,8,n=>db.prepare('SELECT 1 FROM kas_orders WHERE recipient=? AND units=?').get(recipient,n))
      const now=Date.now()
      db.prepare('INSERT INTO kas_orders(id,requestId,recipient,units,price,created,startScore,orderRef) VALUES(?,?,?,?,?,?,?,?)')
        .run('0x'+randomBytes(32).toString('hex'),requestId,recipient,units,price,now,start,orderRef)
      attend(recipient,start)
      return view(byRequest(requestId))
    })
  }
  const orders=(where,...args)=>db.prepare(`SELECT ${fields},1 AS shared,price,accepted FROM kas_orders WHERE ${where}`).all(...args)
  // Open orders that already hold part of their money.
  const partial=recipient=>orders(`recipient=? AND paidAt IS NULL AND EXISTS(SELECT 1 FROM kas_payments WHERE invoice=kas_orders.id)`,recipient)
    .map(view).filter(o=>o.received!=='0')
  // The one order that asked for exactly this amount. The rest of a part-paid order counts too.
  // Anything less certain gives none, and the transfer goes to the merchant.
  function match(recipient,amount,accepted,claim){
    const same=orders('recipient=? AND units=?',recipient,amount)
    const rest=partial(recipient).filter(o=>o.missing===amount)
    const found=same.length+rest.length===1?same[0]??get(rest[0].id):same.find(o=>o.id===claim)
    if(!found||found.paidAt||accepted<=found.startScore||(!found.price&&found.id!==claim))return
    return rest.some(o=>o.id===found.id)||!counted(found.id).length?found.id:undefined
  }
  function pay(invoice,{tx,amount,blockHash,score,depth}){
    const now=Date.now()
    db.prepare(`INSERT INTO kas_payments(invoice,tx,amount,blockHash,score,depth,seen,confirmedAt)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(invoice,tx) DO UPDATE SET amount=excluded.amount,
      blockHash=excluded.blockHash,score=excluded.score,depth=excluded.depth,confirmedAt=excluded.confirmedAt
      WHERE confirmedAt IS NULL`)
      .run(invoice,tx,amount,blockHash,score,depth,now,depth>=CONFIRMATIONS?now:null)
  }
  const close=(id,table='kas_orders')=>{
    if(sum(counted(id).filter(p=>p.confirmedAt))>=BigInt(get(id).units))
      db.prepare(`UPDATE ${table} SET paidAt=? WHERE id=? AND paidAt IS NULL`).run(Date.now(),id)
  }
  // Books every transfer to a shop address: to its order, or to the list the merchant settles.
  // Returns the orders that changed and the block time from which history must be read again.
  function book(recipient,{txs,complete},tip,claim){
    const now=Date.now(),current=new Set(),changed=new Set(),again=[]
    return atomic(db,()=>{
      const start=db.prepare('SELECT start FROM kas_watch WHERE recipient=?').get(recipient)?.start??Infinity
      for(const {tx,amount} of incoming(txs,recipient).reverse()){
        const accepted=tx.accepting_block_blue_score,recent=now-tx.block_time<3600000
        if(tx.is_accepted!==true||!hex.test(tx.accepting_block_hash)||!Number.isSafeInteger(accepted)){
          if(recent)again.push(tx.block_time)
          continue
        }
        const known=db.prepare(`SELECT p.invoice,p.confirmedAt FROM kas_payments p JOIN kas_orders o ON o.id=p.invoice
          WHERE p.tx=? AND o.recipient=?`).get(tx.transaction_id,recipient)
        // A transfer on the merchant's list stays there, unless a payer now names its order.
        const kept=transfers.get(recipient,tx.transaction_id)
        if(known?.confirmedAt||(kept&&(!claim||kept.invoice||kept.ignored)))continue
        const value=String(amount),depth=Math.max(0,tip-accepted)
        const invoice=known?.invoice??match(recipient,value,accepted,claim)
        if(depth<CONFIRMATIONS&&(invoice||accepted>start))again.push(tx.block_time)
        if(invoice){
          current.add(tx.transaction_id)
          changed.add(invoice)
          pay(invoice,{tx:tx.transaction_id,amount:value,blockHash:tx.accepting_block_hash,score:accepted,depth})
          if(kept)transfers.settle(recipient,tx.transaction_id,invoice)
        }else if(accepted>start&&depth>=CONFIRMATIONS&&!isDust(amount,8))
          transfers.add({recipient,tx:tx.transaction_id,token:'KAS',amount:value,block:accepted,blockHash:tx.accepting_block_hash,at:tx.block_time})
      }
      // Gone after a reorganisation: no longer counted, and looked for again for an hour.
      const listed=new Set(txs.map(tx=>tx.transaction_id))
      for(const p of db.prepare(`SELECT p.* FROM kas_payments p INDEXED BY kas_unconfirmed JOIN kas_orders o ON o.id=p.invoice
        WHERE p.confirmedAt IS NULL AND o.recipient=?`).all(recipient)){
        if(current.has(p.tx))continue
        if(complete||listed.has(p.tx)){
          if(p.score!==null)changed.add(p.invoice)
          db.prepare('UPDATE kas_payments SET score=NULL,depth=0 WHERE invoice=? AND tx=?').run(p.invoice,p.tx)
        }
        if(p.score!==null||now-p.seen<3600000)again.push(p.seen-600000)
      }
      for(const id of changed){
        close(id)
        db.prepare('UPDATE kas_orders SET checkedAt=? WHERE id=?').run(now,id)
      }
      return {changed:[...changed],again:again.length?Math.min(...again):null}
    })
  }
  // When each address was last opened by a customer, and when it is next read. Kept in memory: a
  // restart only makes a check come early, and quiet checks cost the free plan no written rows.
  const viewed=new Map(),dues=new Map()
  const watching=recipient=>db.prepare('SELECT * FROM kas_watch WHERE recipient=?').get(recipient)
  function attend(recipient,start){
    const now=Date.now(),w=watching(recipient)
    dues.set(recipient,Math.min(dues.get(recipient)??0,now))
    // An address that was at rest starts afresh, so older transfers are not brought up.
    if(!w||!watchable(w.active,now))db.prepare('INSERT OR REPLACE INTO kas_watch VALUES(?,?,?,?)').run(recipient,start,now-600000,now)
    else if(now-w.active>400000)db.prepare('UPDATE kas_watch SET active=? WHERE recipient=?').run(now,recipient)
  }
  // since: block time of the oldest transfer still to be followed, null when there is none.
  function reschedule(recipient,since){
    const now=Date.now(),active=Math.max(watching(recipient)?.active||0,viewed.get(recipient)||0)
    dues.set(recipient,now+(since?20000:pace(now-active,21600000)))
    if(since!==undefined)db.prepare('UPDATE kas_watch SET since=? WHERE recipient=?').run(Math.min((since??Infinity)-1,now-600000),recipient)
  }
  function record(row,{txs,complete},tip){
    const now=Date.now(), current=new Set()
    return atomic(db,()=>{
      const live=get(row.id)
      if(!live)return
      if(live.paidAt&&db.prepare('SELECT 1 FROM kas_orders WHERE recipient=?').get(row.recipient))return
      for(const {tx,amount} of incoming(txs,row.recipient)){
        const accepted=tx.accepting_block_blue_score
        if(tx.is_accepted!==true||!hex.test(tx.accepting_block_hash)||!Number.isSafeInteger(accepted))continue
        if(accepted<=row.startScore)continue // Predates the invoice.
        current.add(tx.transaction_id)
        pay(row.id,{tx:tx.transaction_id,amount:String(amount),blockHash:tx.accepting_block_hash,score:accepted,depth:Math.max(0,tip-accepted)})
      }
      const listed=new Set(txs.map(tx=>tx.transaction_id))
      for(const p of db.prepare('SELECT tx FROM kas_payments WHERE invoice=? AND confirmedAt IS NULL').all(row.id))
        if(!current.has(p.tx)&&(complete||listed.has(p.tx)))
          db.prepare('UPDATE kas_payments SET score=NULL,depth=0 WHERE invoice=? AND tx=?').run(row.id,p.tx)
      close(row.id,'kas_invoices')
      db.prepare('UPDATE kas_invoices SET checkedAt=? WHERE id=?').run(now,row.id)
    })
  }
  const scanning=new Map()
  function scan(row,tip){
    if(!scanning.has(row.id))scanning.set(row.id,(async()=>{
      // Read the tip first, so a slow history call can only understate the depth.
      const blueScore=tip??await score()
      record(row,await history(row.recipient,row.created),blueScore)
    })().finally(()=>scanning.delete(row.id)))
    return scanning.get(row.id)
  }
  // The address decides what was paid. The hash only asks for a check now and
  // tells the payer why their transaction is not counted.
  async function verify(row,hash,notify){
    requireValue(typeof hash==='string'&&hex.test(hash),400,'Expected Kaspa transaction ID')
    if(row.shared){
      const mine=()=>counted(row.id).some(p=>p.tx===hash)
      if(!mine()&&!row.paidAt){
        const tip=await score()
        const tx=await mainnet('/transactions/'+hash+'?resolve_previous_outpoints=light')
        requireValue(tx.transaction_id===hash&&tx.subnetwork_id===native&&paysTo(tx,row.recipient).length,
          422,'Transaction does not pay this invoice address')
        requireValue(tx.is_accepted===true,409,'Transaction not accepted yet')
        requireValue(tx.accepting_block_blue_score>row.startScore,422,'Payment predates invoice')
        // The payer names the order here, so an order without a unique amount can be matched too.
        const {changed}=book(row.recipient,{txs:[tx],complete:false},tip,row.id)
        reschedule(row.recipient,tx.block_time)
        for(const id of changed)if(id!==row.id)notify?.(view(get(id)))
        requireValue(mine(),422,'Transfer does not match order')
      }
      requireValue(mine(),409,'Order already has a transaction')
      return view(get(row.id))
    }
    const known=()=>counted(row.id).some(p=>p.tx===hash)
    if(!known()||Date.now()-(row.checkedAt||0)>=5000)await scan(row)
    if(!known()){
      const tx=await mainnet('/transactions/'+hash)
      requireValue(tx.transaction_id===hash&&tx.subnetwork_id===native&&paysTo(tx,row.recipient).length,
        422,'Transaction does not pay this invoice address')
      requireValue(tx.is_accepted===true,409,'Transaction not accepted yet')
      requireValue(!(tx.accepting_block_blue_score<=row.startScore),422,'Payment predates invoice')
      requireValue(false,503,'Payment not indexed yet, it will be checked again automatically')
    }
    return view(get(row.id))
  }
  const watched=new Map(), retry=new Map()
  function watch(row){
    if(!row.shared)return watched.set(row.id,Date.now())
    if(row.paidAt)return
    viewed.set(row.recipient,Date.now())
    attend(row.recipient,row.startScore)
  }
  function due(row,now){
    if((retry.get(row.id)||0)>now)return false
    const open=db.prepare('SELECT 1 FROM kas_payments WHERE invoice=? AND confirmedAt IS NULL AND score IS NOT NULL').get(row.id)
    const active=open||now-(watched.get(row.id)||0)<600000
    // Older invoices are checked less often, but a late payment is still found within a day.
    const wait=active?0:Math.min((now-row.created)/60,86400000)
    return now-(row.checkedAt||0)>=Math.max(wait,19000)
  }
  const legacy=`SELECT ${fields},0 AS shared FROM kas_invoices i WHERE paidAt IS NULL
    OR NOT EXISTS(SELECT 1 FROM kas_orders o WHERE o.recipient=i.recipient)`
  const shops=()=>db.prepare('SELECT * FROM kas_watch').all().filter(w=>watchable(w.active,Date.now()))
  // When the next check is due, or null while there is nothing to wait for.
  const next=()=>db.prepare(legacy+' LIMIT 1').get()?Date.now()
    :shops().reduce((at,w)=>Math.min(at??Infinity,dues.get(w.recipient)??0),null)
  // Called by a server timer, so payments are recorded with every checkout page closed. A round
  // starts no new address after 14 calls: Cloudflare's free plan allows 50 for the whole timer.
  async function sweep(limit=5,notify){
    const now=Date.now()
    if(busy())return
    for(const map of [watched,viewed])for(const [id,at] of map)if(now-at>=600000)map.delete(id)
    const rows=db.prepare(legacy).all().sort((a,b)=>(a.checkedAt||0)-(b.checkedAt||0))
      .filter(row=>(addresses.includes(row.recipient)||owner(row.recipient))&&due(row,now)).slice(0,limit)
    const list=shops().filter(w=>(dues.get(w.recipient)??0)<=now).sort((a,b)=>(dues.get(a.recipient)??0)-(dues.get(b.recipient)??0)).slice(0,60)
    if(!rows.length&&!list.length)return
    const before=calls(),full=()=>busy()||calls()-before>=14
    const tip=await score()
    for(const row of rows){
      if(full())return
      try{await scan(row,tip);retry.delete(row.id);notify?.(view(get(row.id)))}
      catch{retry.set(row.id,now+60000)}
    }
    if(!list.length||full())return
    const last=await latest(list.map(w=>w.recipient))
    let read=0
    for(const w of list){
      // An address missing from the answer is read rather than taken for quiet.
      if((last.get(w.recipient)??Infinity)<=w.since){reschedule(w.recipient);continue}
      if(read++>=limit||full())continue // Still due, so it goes first in the next round.
      try{
        const {changed,again}=book(w.recipient,await history(w.recipient,w.since),tip)
        reschedule(w.recipient,again)
        for(const id of changed)notify?.(view(get(id)))
      }catch{dues.set(w.recipient,now+60000)}
    }
  }
  // The merchant's own decision about a transfer that fits no order.
  function accept(id){
    const row=get(id)
    requireValue(row?.shared&&!row.paidAt&&view(row).payments.some(p=>p.status==='confirmed'),409,'Order cannot be settled')
    db.prepare('UPDATE kas_orders SET paidAt=?,accepted=1 WHERE id=?').run(Date.now(),id)
    return view(get(id))
  }
  function assign(transfer,id,short){
    return atomic(db,()=>{
      const row=typeof id==='string'&&get(id)
      requireValue(row&&row.shared&&row.recipient===transfer.recipient,404,'Invoice not found')
      requireValue(!row.paidAt,409,'Order already has a transaction')
      pay(id,{tx:transfer.tx,amount:transfer.amount,blockHash:transfer.blockHash,score:transfer.block,depth:CONFIRMATIONS})
      transfers.settle(transfer.recipient,transfer.tx,id)
      close(id)
      return short&&!get(id).paidAt?accept(id):view(get(id))
    })
  }
  const openAt=recipient=>orders('recipient=? AND paidAt IS NULL ORDER BY created DESC LIMIT 100',recipient).map(view)
  const paidWith=(recipient,units)=>orders('recipient=? AND units=? AND paidAt IS NOT NULL LIMIT 1',recipient,units)[0]?.orderRef??null
  return {create,createOrder,verify,view,get,byRequest,watch,sweep,next,assign,accept,openAt,paidWith,
    list:(limit=100,pool=addresses)=>db.prepare(`SELECT * FROM ${invoices}
      WHERE recipient IN (SELECT value FROM json_each(?)) ORDER BY created DESC LIMIT ?`)
      .all(JSON.stringify(pool),limit).map(view)}
}

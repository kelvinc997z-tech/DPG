import {settlements} from './edge/settlement.js'
import {atomic} from './atomic.js'
import {revocation} from './revoke.js'
import {payable,near} from './match.js'
import {createHash,randomBytes} from 'node:crypto'
import {Address} from 'kaspa-wasm'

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
  let blockedUntil=0
  async function request(path){
    requireValue(Date.now()>=blockedUntil,503,'Kaspa indexer is busy, checking resumes shortly')
    const res=await fetch('https://api.kaspa.org'+path,{redirect:'manual',signal:AbortSignal.timeout(8000)})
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
  // Newest first, back to an hour before the invoice. complete says nothing newer was left out.
  async function history(address,created){
    const query='&resolve_previous_outpoints=light&fields=transaction_id,subnetwork_id,block_time,is_accepted,'+
      'accepting_block_hash,accepting_block_blue_score,payload,inputs,outputs'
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
  return {mainnet,score,history,busy:()=>Date.now()<blockedUntil}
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

export function kaspaStore(db,addresses,owner=()=>null,missed=()=>{}){
  const {mainnet,score,history,busy}=indexer()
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
  // A legacy invoice has no sender constraint and must remain exclusive.
  if(!db.prepare('PRAGMA table_info(kas_orders)').all().some(c=>c.name==='senderKey'))
    db.exec('ALTER TABLE kas_orders ADD COLUMN senderKey TEXT')
  // price is what the merchant asked for, units what the customer sends. Older orders have no price.
  if(!db.prepare('PRAGMA table_info(kas_orders)').all().some(c=>c.name==='price'))
    db.exec('ALTER TABLE kas_orders ADD COLUMN price TEXT')
  db.exec('CREATE INDEX IF NOT EXISTS kas_amount ON kas_orders(recipient,units)')
  const fingerprint=address=>createHash('sha256').update(address).digest('hex')
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS kas_orders_by_sender ON kas_orders(recipient,units,senderKey) WHERE paidAt IS NULL')
  db.exec('DROP INDEX IF EXISTS kas_open')
  // A round of checks reads the orders that are open, not every order ever made.
  db.exec('CREATE INDEX IF NOT EXISTS kas_claimed ON kas_orders(checkedAt) WHERE paidAt IS NULL AND tx IS NOT NULL')
  db.exec('CREATE INDEX IF NOT EXISTS kas_recipient ON kas_orders(recipient)')
  const ledger=settlements(db,requireValue,validKaspa,payoutProof)
  const target=row=>ledger.snapshot(row.id)?.treasury||row.recipient
  const treasuryInput=tx=>tx.inputs.some(i=>i.previous_outpoint_address&&db.prepare('SELECT 1 FROM kas_policy WHERE address=?').get(i.previous_outpoint_address))
  const {revoke:revokeOrder,accept,outranked,contested,shadowed}=revocation(db,'kas_orders',row=>view(row&&{...row,shared:1}))
  const fields='id,requestId,recipient,units,created,startScore,tx,blockHash,paidAt,checkedAt,orderRef'
  const invoices=`(SELECT ${fields},NULL AS senderKey,NULL AS revokedAt,NULL AS price,0 AS shared FROM kas_invoices UNION ALL SELECT ${fields},senderKey,revokedAt,price,1 AS shared FROM kas_orders)`
  const counted=id=>db.prepare(`SELECT * FROM kas_payments WHERE invoice=?
    AND (confirmedAt IS NOT NULL OR score IS NOT NULL) ORDER BY seen,rowid`).all(id)
  const sum=rows=>rows.reduce((n,p)=>n+BigInt(p.amount),0n)
  function view(row){
    if(!row)return
    const {requestId,startScore,senderKey,...invoice}=row
    const payments=counted(row.id), units=BigInt(row.units), received=sum(payments)
    const plan=ledger.snapshot(row.id)
    return {...invoice,...(plan?{recipient:plan.treasury,settlement:{fee:String(plan.fee),net:String(plan.net)}}:{}),price:row.price??row.units,...(senderKey?.startsWith("tag:")?{paymentTag:senderKey.slice(4)}:senderKey?{senderBound:true}:{}),token:'KAS',chain:'kaspa-mainnet',
      tx:payments[0]?.tx??null,blockHash:payments[0]?.blockHash??null,
      status:row.revokedAt?'revoked':row.paidAt?'paid':!received?'pending':received<units?'underpaid':'confirming',
      received:String(received),
      missing:String(received<units&&!row.revokedAt?units-received:0n),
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
  async function create(requestId,units,orderRef=null,pool=addresses,expected,guard=()=>{}){
    requireValue(pool.length,503,'KAS mainnet disabled')
    const start=byRequest(requestId)?null:await score()
    return atomic(db,()=>{
      guard()
      if(!byRequest(requestId)){
        requireValue(!ledger.policy().enabled,409,"Retry invoice creation")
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
  // unique adds the order's own digits to the price. Without it the amount is asked for as it is.
  async function createOrder(requestId,price,orderRef,recipient,guard,issued,sender=null,paymentTag=null,unique=false){
    requireValue(paymentTag===null||(!sender&&/^44504701[a-f0-9]{32}$/.test(paymentTag)),400,'Invalid payment tag')
    const senderKey=paymentTag?'tag:'+paymentTag:sender?fingerprint(sender):null
    const start=byRequest(requestId)?null:await score()
    return atomic(db,()=>{
      const old=byRequest(requestId)
      if(old){
        requireValue((old.price??old.units)===price&&old.orderRef===orderRef&&old.recipient===recipient&&old.senderKey===senderKey,409,'Idempotency conflict')
        return view(old)
      }
      guard()
      requireValue(!db.prepare('SELECT 1 FROM kas_invoices WHERE recipient=? AND paidAt IS NULL').get(recipient),409,'Legacy invoice still open')
      const policy=ledger.policy()
      const units=unique?payable(price,8,n=>(policy.enabled&&ledger.taken(policy.address,n))||db.prepare('SELECT 1 FROM kas_orders WHERE recipient=? AND units=?').get(recipient,n)):price
      requireValue(paymentTag||!db.prepare('SELECT 1 FROM kas_orders WHERE recipient=? AND units=? AND paidAt IS NULL AND revokedAt IS NULL AND (senderKey IS NULL OR ? IS NULL OR senderKey=?)').get(recipient,units,senderKey,senderKey),409,'An invoice for this amount is still open')
      db.prepare('INSERT INTO kas_orders(id,requestId,recipient,units,created,startScore,orderRef,senderKey,price) VALUES(?,?,?,?,?,?,?,?,?)')
        .run('0x'+randomBytes(32).toString('hex'),requestId,recipient,units,Date.now(),start,orderRef,senderKey,unique?price:null)
      const fresh=byRequest(requestId)
      ledger.lock(fresh,owner(recipient),policy)
      const created=view(fresh)
      issued?.(created)
      return created
    })
  }
  function matchesPayload(row,tx){
    const payload=(tx.payload??'').toLowerCase().replace(/^0x/,'')
    return row.senderKey?.startsWith('tag:')?payload===row.senderKey.slice(4):!payload.startsWith('44504701')
  }
  function record(row,{txs,complete},tip,claim){
    const table=row.shared?'kas_orders':'kas_invoices'
    const now=Date.now(), current=new Set()
    return atomic(db,()=>{
      const live=get(row.id)
      // Revoked while its history was being read: it no longer takes every transfer to its address.
      if(!live||live.shared!==row.shared)return
      if(!row.shared&&live.paidAt&&db.prepare('SELECT 1 FROM kas_orders WHERE recipient=?').get(row.recipient))return
      if(row.shared){
        requireValue(!live.tx||live.tx===(claim||row.tx),409,'Order already has a transaction')
        if(live.paidAt)return
      }
      for(const {tx,amount} of incoming(txs,target(live))){
        if(treasuryInput(tx)||db.prepare('SELECT 1 FROM kas_settlements WHERE tx=?').get(tx.transaction_id))continue
        if(ledger.snapshot(live.id)&&(!tx.inputs.every(i=>i.previous_outpoint_address)||amount!==BigInt(live.units)))continue
        if(row.shared&&(tx.transaction_id!==(claim||live.tx)||amount!==BigInt(row.units)))continue
        if(!matchesPayload(live,tx))continue
        if(live.senderKey&&!live.senderKey.startsWith('tag:')&&(!tx.inputs[0]?.previous_outpoint_address||
          fingerprint(tx.inputs[0].previous_outpoint_address)!==live.senderKey))continue
        const accepted=tx.accepting_block_blue_score
        if(tx.is_accepted!==true||!hex.test(tx.accepting_block_hash)||!Number.isSafeInteger(accepted))continue
        if(accepted<=row.startScore)continue // Predates the invoice.
        if(row.shared&&!live.tx){
          requireValue(!db.prepare('SELECT 1 FROM kas_payments WHERE tx=?').get(tx.transaction_id),409,'Transfer already claimed')
          requireValue(!outranked(live),409,'A newer payment link uses this amount')
          db.prepare('UPDATE kas_orders SET tx=?,units=? WHERE id=?').run(tx.transaction_id,row.units,row.id)
        }
        current.add(tx.transaction_id)
        const depth=Math.max(0,tip-accepted)
        db.prepare(`INSERT INTO kas_payments(invoice,tx,amount,blockHash,score,depth,seen,confirmedAt)
          VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(invoice,tx) DO UPDATE SET amount=excluded.amount,
          blockHash=excluded.blockHash,score=excluded.score,depth=excluded.depth,confirmedAt=excluded.confirmedAt
          WHERE confirmedAt IS NULL`)
          .run(row.id,tx.transaction_id,String(amount),tx.accepting_block_hash,accepted,depth,now,depth>=CONFIRMATIONS?now:null)
      }
      const listed=new Set(txs.map(tx=>tx.transaction_id))
      for(const p of db.prepare('SELECT tx FROM kas_payments WHERE invoice=? AND confirmedAt IS NULL').all(row.id))
        if(!current.has(p.tx)&&(complete||listed.has(p.tx)))
          db.prepare('UPDATE kas_payments SET score=NULL,depth=0 WHERE invoice=? AND tx=?').run(row.id,p.tx)
      if(sum(counted(row.id).filter(p=>p.confirmedAt))>=BigInt(row.units))
        db.prepare(`UPDATE ${table} SET paidAt=? WHERE id=? AND paidAt IS NULL`).run(now,row.id)
      db.prepare(`UPDATE ${table} SET checkedAt=? WHERE id=?`).run(now,row.id)
    })
  }
  const scanning=new Map()
  function scan(row,tip){
    if(!scanning.has(row.id))scanning.set(row.id,(async()=>{
      // Read the tip first, so a slow history call can only understate the depth.
      const blueScore=tip??await score()
      const result=row.shared?{txs:[await mainnet('/transactions/'+row.tx+'?resolve_previous_outpoints=light')],complete:false}:await history(row.recipient,row.created)
      record(row,result,blueScore)
      return result.complete
    })().finally(()=>scanning.delete(row.id)))
    return scanning.get(row.id)
  }
  // A legacy invoice counts every transfer to its address, so an unpaid one keeps that address from
  // new orders. Revoking makes it an order like the others: a late transfer of the exact amount is
  // claimed by its TX ID, once, and the address is free. What was already received stays recorded.
  async function revoke(id,guard=()=>{}){
    const row=get(id)
    if(!row||row.shared||row.paidAt)return revokeOrder(id)
    // It may be a day since the last check, and the payment may have arrived since.
    const complete=await scan(row)
    return atomic(db,()=>{
      guard()
      requireValue(complete,503,'Kaspa indexer unavailable')
      const live=get(id)
      requireValue(live,404,'Invoice not found')
      if(!live.shared){
        const paid=counted(id)
        requireValue(sum(paid)<BigInt(live.units),409,'Payment link cannot be revoked')
        requireValue(paid.every(p=>p.confirmedAt),409,'Waiting for Kaspa confirmations')
        db.prepare(`INSERT INTO kas_orders(${fields}) SELECT id,requestId,recipient,units,created,startScore,
          NULL,NULL,NULL,checkedAt,coalesce(orderRef,'') FROM kas_invoices WHERE id=?`).run(id)
        db.prepare('DELETE FROM kas_invoices WHERE id=?').run(id)
        db.prepare('UPDATE kas_orders SET revokedAt=? WHERE id=?').run(Date.now(),id)
      }
      return view(get(id))
    })
  }
  // The address decides what was paid. The hash only asks for a check now and
  // tells the payer why their transaction is not counted.
  // merchant means that the shop itself names the order. Then a transfer that only misses the
  // extra digits is taken as payment, and the order keeps the amount that really arrived.
  async function verify(row,hash,merchant=false){
    requireValue(typeof hash==='string'&&hex.test(hash),400,'Expected Kaspa transaction ID')
    if(row.shared){
      requireValue(!row.tx||row.tx===hash,409,'Order already has a transaction')
      if(!row.paidAt){
        const tip=await score()
        const tx=await mainnet('/transactions/'+hash+'?resolve_previous_outpoints=light')
        const amount=incoming([tx],target(row))[0]?.amount
        if(merchant&&!ledger.snapshot(row.id)&&!row.tx&&row.price&&amount&&near(row.units,amount,8)){
          requireValue(!db.prepare('SELECT 1 FROM kas_orders WHERE recipient=? AND units=? AND id<>? AND price<>units').get(row.recipient,String(amount),row.id),409,'Transfer matches another order')
          row={...row,units:String(amount)}
        }else if(!ledger.snapshot(row.id)&&row.price&&amount&&near(row.units,amount,8)&&tx.transaction_id===hash&&tx.is_accepted===true&&tx.accepting_block_blue_score>row.startScore)missed('KAS',row.recipient,hash,amount)
        record(row,{txs:[tx],complete:false},tip,hash)
        requireValue(counted(row.id).some(p=>p.tx===hash),422,'Transfer does not match order or is not yet accepted')
      }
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
  const watch=id=>watched.set(id,Date.now())
  function due(row,now){
    if((retry.get(row.id)||0)>now)return false
    const open=db.prepare('SELECT 1 FROM kas_payments WHERE invoice=? AND confirmedAt IS NULL AND score IS NOT NULL').get(row.id)
    const active=open||now-(watched.get(row.id)||0)<600000
    // Older invoices are checked less often, but a late payment is still found within a day.
    const wait=active?0:Math.min((now-row.created)/60,86400000)
    return now-(row.checkedAt||0)>=Math.max(wait,19000)
  }
  const claimed=`SELECT ${fields},senderKey,1 AS shared FROM kas_orders INDEXED BY kas_claimed WHERE paidAt IS NULL AND tx IS NOT NULL`
  const legacy=`SELECT ${fields},NULL AS senderKey,0 AS shared FROM kas_invoices i WHERE paidAt IS NULL
    OR NOT EXISTS(SELECT 1 FROM kas_orders o WHERE o.recipient=i.recipient)`
  const waiting=()=>!!(db.prepare(claimed+' LIMIT 1').get()||db.prepare(legacy+' LIMIT 1').get())
  // Called by a server timer, so payments are recorded with every checkout page closed.
  async function sweep(limit=5,notify){
    const now=Date.now()
    if(busy())return
    for(const [id,at] of watched)if(now-at>=600000)watched.delete(id)
    const rows=db.prepare(claimed).all().concat(db.prepare(legacy).all()).sort((a,b)=>(a.checkedAt||0)-(b.checkedAt||0))
      .filter(row=>(addresses.includes(row.recipient)||owner(row.recipient))&&due(row,now)).slice(0,limit)
    if(!rows.length)return
    const tip=await score()
    for(const row of rows){
      if(busy())return
      try{await scan(row,tip);retry.delete(row.id);notify?.(view(get(row.id)))}
      catch{retry.set(row.id,now+60000)}
    }
  }
  // Looks for the payments of many orders with one history read per shop address,
  // for at most two addresses a round. A listing is a hint only: verify() claims the transaction.
  async function find(jobs){
    const found=new Map(),shops=new Map()
    for(const job of jobs){
      const row=get(job.id)
      if(row&&!row.tx&&shadowed(row))found.set(job.id,{})
      else if(!row?.shared||(row.senderKey&&!row.senderKey.startsWith('tag:'))||row.paidAt||row.tx||outranked(row))found.set(job.id,{row:view(row)})
      else if(shops.has(target(row)))shops.get(target(row)).push({row,since:Math.max(row.created,job.cursor||0)})
      else if(shops.size<2)shops.set(target(row),[{row,since:Math.max(row.created,job.cursor||0)}])
    }
    if(!shops.size)return {found}
    let checks=4
    try{
      const tip=await score()
      for(const [recipient,orders] of shops){
        const started=Date.now()
        const {txs,complete}=await history(recipient,Math.min(...orders.map(o=>o.since)))
        const paid=incoming(txs,recipient)
        for(const {row} of orders){
          const matches=paid.filter(({tx,amount})=>
            matchesPayload(row,tx)&&tx.is_accepted===true&&tx.accepting_block_blue_score>row.startScore&&amount===BigInt(row.units)&&
            !db.prepare('SELECT 1 FROM kas_payments WHERE tx=?').get(tx.transaction_id))
          // Two equal transfers are not told apart here, so the TX ID decides which one was meant.
          // An amount of its own can only mean this order, so then the first transfer pays it.
          if(row.price&&!ledger.snapshot(row.id))for(const {tx,amount} of paid)
            if(near(row.units,amount,8)&&tx.is_accepted===true&&tx.accepting_block_blue_score>row.startScore)missed('KAS',recipient,tx.transaction_id,amount)
          if(row.price&&matches.length)matches.splice(0,matches.length-1)
          if(matches.length===1&&tip>=matches[0].tx.accepting_block_blue_score){
            if(!checks--)return {found}
            try{found.set(row.id,{row:await verify(row,matches[0].tx.transaction_id)})}
            catch{found.set(row.id,{row:view(get(row.id)),soon:true})}
          }else found.set(row.id,{row:view(get(row.id)),cursor:complete&&!matches.length?started:null})
        }
      }
      return {found}
    }catch{return {found,failed:true}}
  }
  async function payoutProof({recipient,units,created,treasury},hash){
    requireValue(typeof hash==='string'&&hex.test(hash)&&validKaspa(recipient),400,'Invalid TX ID')
    const tx=await mainnet('/transactions/'+hash+'?resolve_previous_outpoints=light')
    requireValue(tx?.transaction_id===hash&&tx.subnetwork_id===native&&tx.inputs?.length>0&&
      tx.inputs.every(i=>!!i.previous_outpoint_address)&&Array.isArray(tx.outputs)&&
      tx.outputs.every(o=>Number.isSafeInteger(o.amount)&&o.amount>0),409,'Payout mismatch')
    const from=tx.inputs[0].previous_outpoint_address
    if(treasury)requireValue(from===treasury&&tx.outputs.every(o=>o.script_public_key_address===recipient||o.script_public_key_address===treasury),409,'Settlement source or destination mismatch')
    else requireValue(!treasuryInput(tx),409,'Reserved treasury')
    requireValue(validKaspa(from)&&tx.inputs.every(i=>i.previous_outpoint_address===from)&&
      incoming([tx],recipient)[0]?.amount===BigInt(units),409,'Payout mismatch')
    const accepted=tx.accepting_block_blue_score
    requireValue(tx.is_accepted===true&&typeof tx.accepting_block_hash==='string'&&hex.test(tx.accepting_block_hash)&&
      Number.isSafeInteger(accepted)&&accepted>0,425,'Waiting for Kaspa confirmations')
    requireValue(Number.isSafeInteger(tx.block_time)&&tx.block_time>=created,409,'Transfer predates schedule')
    const confirmed=await score()-accepted>=CONFIRMATIONS
    if(treasury&&!confirmed)return {from,pending:true,blockHash:tx.accepting_block_hash}
    requireValue(confirmed,425,'Waiting for Kaspa confirmations')
    return {from,blockHash:tx.accepting_block_hash}
  }
  return {ledger,payoutProof,revoke,accept,contested,find,create,createOrder,verify,view,get,byRequest,watch,sweep,waiting,
    list:(limit=100,pool=addresses)=>db.prepare(`SELECT * FROM ${invoices}
      WHERE recipient IN (SELECT value FROM json_each(?)) ORDER BY created DESC LIMIT ?`)
      .all(JSON.stringify(pool),limit).map(view)}
}

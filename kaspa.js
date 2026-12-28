import {randomBytes} from 'node:crypto'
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
    const res=await fetch('https://api.kaspa.org'+path,{redirect:'error',signal:AbortSignal.timeout(8000)})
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

export function kaspaStore(db,addresses,owner=()=>null){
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
  const counted=id=>db.prepare(`SELECT * FROM kas_payments WHERE invoice=?
    AND (confirmedAt IS NOT NULL OR score IS NOT NULL) ORDER BY seen,rowid`).all(id)
  const sum=rows=>rows.reduce((n,p)=>n+BigInt(p.amount),0n)
  function view(row){
    if(!row)return
    const {requestId,startScore,...invoice}=row
    const payments=counted(row.id), units=BigInt(row.units), received=sum(payments)
    return {...invoice,token:'KAS',chain:'kaspa-mainnet',
      tx:payments[0]?.tx??null,blockHash:payments[0]?.blockHash??null,
      status:row.paidAt?'paid':!received?'pending':received<units?'underpaid':'confirming',
      received:String(received),
      missing:String(received<units?units-received:0n),
      excess:String(received>units?received-units:0n),
      required:CONFIRMATIONS,
      payments:payments.map(p=>({tx:p.tx,amount:p.amount,seen:p.seen,
        status:p.confirmedAt?'confirmed':'confirming',
        confirmations:p.confirmedAt?CONFIRMATIONS:Math.min(p.depth,CONFIRMATIONS)}))}
  }
  function get(id){
    const row=db.prepare('SELECT * FROM kas_invoices WHERE id=?').get(id)
    return row&&(addresses.includes(row.recipient)||owner(row.recipient))?row:null
  }
  const byRequest=key=>db.prepare('SELECT * FROM kas_invoices WHERE requestId=?').get(key)
  async function create(requestId,units,orderRef=null,pool=addresses,expected){
    requireValue(pool.length,503,'KAS mainnet disabled')
    const start=byRequest(requestId)?null:await score()
    db.exec('BEGIN IMMEDIATE')
    try{
      if(!byRequest(requestId)){
        const recipient=pool.find(a=>!db.prepare('SELECT 1 FROM kas_invoices WHERE recipient=?').get(a))
        requireValue(recipient,409,'No unused Kaspa addresses')
        requireValue(!expected||expected===recipient,409,'Receiving address changed')
        db.prepare('INSERT INTO kas_invoices(id,requestId,recipient,units,created,startScore,orderRef) VALUES(?,?,?,?,?,?,?)')
          .run('0x'+randomBytes(32).toString('hex'),requestId,recipient,units,Date.now(),start,orderRef)
      }
      const row=byRequest(requestId)
      requireValue(row.units===units&&row.orderRef===orderRef&&pool.includes(row.recipient),409,'Idempotency conflict')
      db.exec('COMMIT')
      return view(row)
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  function record(row,{txs,complete},tip){
    const now=Date.now(), current=new Set()
    db.exec('BEGIN IMMEDIATE')
    try{
      for(const {tx,amount} of incoming(txs,row.recipient)){
        const accepted=tx.accepting_block_blue_score
        if(tx.is_accepted!==true||!hex.test(tx.accepting_block_hash)||!Number.isSafeInteger(accepted))continue
        if(accepted<=row.startScore)continue // Predates the invoice.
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
        db.prepare('UPDATE kas_invoices SET paidAt=? WHERE id=? AND paidAt IS NULL').run(now,row.id)
      db.prepare('UPDATE kas_invoices SET checkedAt=? WHERE id=?').run(now,row.id)
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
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
  async function verify(row,hash){
    requireValue(typeof hash==='string'&&hex.test(hash),400,'Expected Kaspa transaction ID')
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
  // Called by a server timer, so payments are recorded with every checkout page closed.
  async function sweep(limit=5){
    const now=Date.now()
    if(busy())return
    for(const [id,at] of watched)if(now-at>=600000)watched.delete(id)
    const rows=db.prepare('SELECT * FROM kas_invoices ORDER BY COALESCE(checkedAt,0)').all()
      .filter(row=>(addresses.includes(row.recipient)||owner(row.recipient))&&due(row,now)).slice(0,limit)
    if(!rows.length)return
    const tip=await score()
    for(const row of rows){
      if(busy())return
      try{await scan(row,tip);retry.delete(row.id)}
      catch{retry.set(row.id,now+60000)}
    }
  }
  return {create,verify,view,get,byRequest,watch,sweep,
    list:(limit=100,pool=addresses)=>db.prepare(`SELECT * FROM kas_invoices
      WHERE recipient IN (SELECT value FROM json_each(?)) ORDER BY created DESC LIMIT ?`)
      .all(JSON.stringify(pool),limit).map(view)}
}

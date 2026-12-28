import {randomBytes} from 'node:crypto'
import {Address} from 'kaspa-wasm'

function requireValue(ok,status,message){
  if(!ok)throw Object.assign(Error(message),{status})
}
const hex=/^[a-f0-9]{64}$/
async function mainnet(path){
  const res=await fetch('https://api.kaspa.org'+path,{redirect:'error',signal:AbortSignal.timeout(8000)})
  requireValue(res.status!==404,404,'Kaspa transaction not found')
  requireValue(res.ok,503,'Kaspa indexer unavailable')
  return res.json()
}
function validate(address){
  try{
    if(!/^kaspa:[a-z0-9]{60,65}$/.test(address))return false
    const parsed=new Address(address)
    try{return parsed.toString()===address}finally{parsed.free()}
  }catch{return false}
}
const score=async()=>{
  const {blueScore}=await mainnet('/info/virtual-chain-blue-score')
  requireValue(Number.isSafeInteger(blueScore)&&blueScore>0,503,'Invalid blue score')
  return blueScore
}

export function kaspaStore(db,addresses){
  requireValue(addresses.every(validate)&&new Set(addresses).size===addresses.length,500,'Invalid or duplicate Kaspa mainnet address')
  db.exec(`CREATE TABLE IF NOT EXISTS kas_invoices(
    id TEXT PRIMARY KEY, requestId TEXT UNIQUE NOT NULL, recipient TEXT UNIQUE NOT NULL,
    units TEXT NOT NULL, created INTEGER NOT NULL, startScore INTEGER NOT NULL,
    tx TEXT UNIQUE, blockHash TEXT, paidAt INTEGER)`)
  function view(row){
    if(!row)return
    const {requestId,startScore,...invoice}=row
    return {...invoice,token:'KAS',chain:'kaspa-mainnet',status:row.paidAt?'paid':row.tx?'confirming':'pending'}
  }
  function get(id){
    const row=db.prepare('SELECT * FROM kas_invoices WHERE id=?').get(id)
    return row&&addresses.includes(row.recipient)?row:null
  }
  const byRequest=key=>db.prepare('SELECT * FROM kas_invoices WHERE requestId=?').get(key)
  async function create(requestId,units){
    requireValue(addresses.length,503,'KAS mainnet disabled')
    const start=byRequest(requestId)?null:await score()
    db.exec('BEGIN IMMEDIATE')
    try{
      if(!byRequest(requestId)){
        const recipient=addresses.find(a=>!db.prepare('SELECT 1 FROM kas_invoices WHERE recipient=?').get(a))
        requireValue(recipient,409,'No unused Kaspa addresses')
        db.prepare('INSERT INTO kas_invoices(id,requestId,recipient,units,created,startScore) VALUES(?,?,?,?,?,?)')
          .run('0x'+randomBytes(32).toString('hex'),requestId,recipient,units,Date.now(),start)
      }
      const row=byRequest(requestId)
      requireValue(row.units===units&&addresses.includes(row.recipient),409,'Idempotency conflict')
      db.exec('COMMIT')
      return view(row)
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  async function verify(row,hash){
    requireValue(typeof hash==='string'&&hex.test(hash),400,'Expected Kaspa transaction ID')
    if(row.paidAt){
      requireValue(row.tx===hash,409,'Already paid')
      return view(row)
    }
    const tx=await mainnet('/transactions/'+hash)
    requireValue(tx.transaction_id===hash&&tx.is_accepted===true&&hex.test(tx.accepting_block_hash)&&
      tx.subnetwork_id==='0'.repeat(40)&&tx.inputs?.length>0,422,'Expected an accepted native KAS payment')
    const accepted=tx.accepting_block_blue_score
    requireValue(Number.isSafeInteger(accepted)&&accepted>row.startScore&&
      Number.isSafeInteger(tx.block_time)&&tx.block_time>=row.created,422,'Payment predates invoice')
    const outputs=tx.outputs.filter(o=>o.script_public_key_address===row.recipient)
    requireValue(outputs.length===1&&Number.isSafeInteger(outputs[0].amount)&&
      String(outputs[0].amount)===row.units,422,'Kaspa recipient or amount mismatch')
    const depth=(await score())-accepted
    requireValue(depth>=0,503,'Indexer catching up')
    // Local risk threshold, not a network finality guarantee.
    const paidAt=depth>=100?Date.now():null
    const saved=db.prepare(`UPDATE OR IGNORE kas_invoices SET tx=?,blockHash=?,paidAt=?
      WHERE id=? AND paidAt IS NULL AND (tx IS NULL OR tx=?)`).run(hash,tx.accepting_block_hash,paidAt,row.id,hash)
    requireValue(saved.changes||get(row.id)?.tx===hash,409,'Payment already assigned')
    return view(get(row.id))
  }
  return {create,verify,view,get,byRequest,
    list:()=>db.prepare('SELECT * FROM kas_invoices ORDER BY created DESC LIMIT 100').all()
      .filter(row=>addresses.includes(row.recipient)).map(view)}
}

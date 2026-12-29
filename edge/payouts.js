import {randomUUID} from 'node:crypto'
import {validKaspa} from '../kaspa.js'
import {BSC_USDT,validBscAddress,bscPayoutProof} from '../bsc.js'

export function preparePayouts(db){
  db.exec(`CREATE TABLE IF NOT EXISTS payout_plans(
    shop TEXT NOT NULL,ref TEXT NOT NULL,id TEXT UNIQUE NOT NULL,details TEXT NOT NULL,
    due INTEGER NOT NULL,state TEXT NOT NULL,tx TEXT,PRIMARY KEY(shop,ref),UNIQUE(shop,tx))`)
}

// A merchant signs every transfer in their wallet. A reference records an intended
// transfer, never a payment confirmation or an instruction to broadcast funds.
export function payouts(db,check,shop,data,now=Date.now(),context){
  preparePayouts(db)
  const sql=s=>db.prepare(s)
  if(data?.action==='verify')return verifyTransfer(sql,db,check,shop,data,context)
  const active=()=>sql("SELECT COUNT(*) n FROM payout_plans WHERE shop=? AND state='planned'").get(shop).n
  if(!data||data.action==='attention'){
    // Older recorded transfers still need verification even if newer plans fill the default list.
    const rows=data
      ?sql(`SELECT * FROM payout_plans WHERE shop=? AND ((state='planned' AND due<=?) OR state='recorded')
        ORDER BY state='planned' DESC,due,ref LIMIT 300`).all(shop,now)
      :sql(`SELECT * FROM payout_plans WHERE shop=? ORDER BY state='planned' DESC,
        CASE WHEN state='planned' THEN due ELSE -due END,ref LIMIT 300`).all(shop)
    return rows.map(({id,ref,due,state,tx,details})=>({id,ref,due,state,tx,...JSON.parse(details)}))
  }
  const add=(ref,due,details)=>{
    check(!sql('SELECT 1 FROM payout_plans WHERE shop=? AND ref=?').get(shop,ref),409,'Duplicate payout reference')
    sql("INSERT INTO payout_plans(shop,ref,id,details,due,state) VALUES (?,?,?,?,?,'planned')").run(shop,ref,randomUUID(),JSON.stringify(details),due)
  }
  return db.transactionSync(()=>{
    if(data.action==='plan'){
      const {items,due,interval}=data
      check(Array.isArray(items)&&items.length>=1&&items.length<=10&&active()+items.length<=200,400,'Invalid payout batch')
      check([0,7,30,90].includes(interval)&&Number.isSafeInteger(due)&&due>=now-86400000&&due<now+366*86400000,400,'Invalid schedule')
      for(const item of items){
        const {ref,token,units,recipient}=item||{}
        const kas=token==='KAS'
        check(typeof ref==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}$/.test(ref)&&typeof recipient==='string'&&
          (kas?validKaspa(recipient):token==='USDT'&&validBscAddress(recipient))&&
          typeof units==='string'&&(kas?/^[1-9]\d{0,11}$/:/^[1-9]\d{0,23}$/).test(units),400,'Invalid payout batch')
        add(ref,due,{created:now,token,units,recipient,interval,base:ref,chain:kas?'kaspa-mainnet':'0x38',contract:kas?null:BSC_USDT})
      }
      return {planned:items.length}
    }
    const row=typeof data.id==='string'&&sql('SELECT * FROM payout_plans WHERE shop=? AND id=?').get(shop,data.id)
    check(row&&row.state==='planned',409,'Schedule changed')
    const details=JSON.parse(row.details)
    let tx=null
    if(data.action==='record'){
      check(row.due<=now&&typeof data.tx==='string'&&(details.token==='KAS'?/^[a-f0-9]{64}$/i:/^0x[a-f0-9]{64}$/i).test(data.tx),400,'Invalid TX ID')
      tx=data.tx.toLowerCase()
      check(!sql('SELECT 1 FROM payout_plans WHERE shop=? AND tx=?').get(shop,tx),409,'Duplicate payout TX ID')
      if(details.interval){
        const next=row.due+details.interval*86400000
        add(details.base+'~'+next,next,{...details,created:now})
      }
    }else check(data.action==='cancel',400,'Invalid action')
    sql('UPDATE payout_plans SET tx=?,state=? WHERE shop=? AND id=?').run(tx,tx?'recorded':'cancelled',shop,row.id)
    return {ok:true}
  })
}

// A recorded TX ID is a merchant note. Only a matching final transfer from a
// registered wallet can be marked verified. No invoice or payment state changes.
async function verifyTransfer(sql,db,check,shop,data,context){
  check(context&&typeof data.id==='string'&&typeof data.tx==='string',400,'Invalid TX ID')
  context.limit('proof:'+shop,6)
  const get=()=>sql('SELECT * FROM payout_plans WHERE shop=? AND id=?').get(shop,data.id)
  const row=get()
  check(row&&row.state==='recorded'&&data.original===row.tx,409,'Schedule changed')
  const details=JSON.parse(row.details),tx=data.tx.toLowerCase()
  check(!details.proof,409,'Schedule changed')
  const info={...details,created:Math.max(row.due,details.created||0)}
  let evidence
  try{
    evidence=details.token==='KAS'?await context.kas.payoutProof(info,tx):await bscPayoutProof(info,tx)
  }catch(error){
    if(error.status===409)check(false,409,error.message.startsWith('Transfer predates')?'Transfer predates schedule':'Payout mismatch')
    throw error
  }
  return db.transactionSync(()=>{
    const current=get()
    check(!context.frozen(shop),423,'Merchant frozen')
    check(current?.state==='recorded'&&current.tx===row.tx&&current.details===row.details,409,'Schedule changed')
    check(context.owner(evidence.from)===shop,409,'Unregistered sending wallet')
    check(!sql('SELECT 1 FROM payout_plans WHERE shop=? AND tx=? AND id<>?').get(shop,tx,row.id),409,'Duplicate payout TX ID')
    details.proof={...evidence,at:Date.now(),...(tx!==row.tx&&{previous:row.tx})}
    sql("UPDATE payout_plans SET details=?,tx=?,state='verified' WHERE shop=? AND id=?")
      .run(JSON.stringify(details),tx,shop,row.id)
    return {ok:true}
  })
}

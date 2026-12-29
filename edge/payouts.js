import {randomUUID} from 'node:crypto'
import {validKaspa} from '../kaspa.js'
import {BSC_USDT,validBscAddress} from '../bsc.js'

// A merchant signs every transfer in their wallet. A reference records an intended
// transfer, never a payment confirmation or an instruction to broadcast funds.
export function payouts(db,check,shop,data,now=Date.now()){
  db.exec(`CREATE TABLE IF NOT EXISTS payout_plans(
    shop TEXT NOT NULL,ref TEXT NOT NULL,id TEXT UNIQUE NOT NULL,details TEXT NOT NULL,
    due INTEGER NOT NULL,state TEXT NOT NULL,tx TEXT,PRIMARY KEY(shop,ref),UNIQUE(shop,tx))`)
  const sql=s=>db.prepare(s)
  const active=()=>sql("SELECT COUNT(*) n FROM payout_plans WHERE shop=? AND state='planned'").get(shop).n
  if(!data){
    const rows=sql(`SELECT * FROM payout_plans WHERE shop=? ORDER BY state='planned' DESC,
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
        add(ref,due,{token,units,recipient,interval,base:ref,chain:kas?'kaspa-mainnet':'0x38',contract:kas?null:BSC_USDT})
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
        add(details.base+'~'+next,next,details)
      }
    }else check(data.action==='cancel',400,'Invalid action')
    sql('UPDATE payout_plans SET tx=?,state=? WHERE shop=? AND id=?').run(tx,tx?'recorded':'cancelled',shop,row.id)
    return {ok:true}
  })
}

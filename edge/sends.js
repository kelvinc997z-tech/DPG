import {randomUUID} from 'node:crypto'
import {addPlan} from './payouts.js'
import {validBscAddress,bscSender,bscSent} from '../bsc.js'

// USDT payouts that the merchant signs in a browser wallet. DRACK Pay holds no key and asks for
// no token approval. A row is locked before the wallet opens, because from then on it may have
// been sent. Only a refusal in the wallet or the chain itself opens it again.
const minute=60000,hour=60*minute
// MetaMask takes at most ten calls in one approval.
export const CHUNK=10
// A node that stopped following the chain cannot show that a transfer is missing.
const BLOCKS=600
export function payoutSends(db,check,{owner,frozen,limit}){
  // seen: every block after the lock up to this one was searched without a gap.
  db.exec(`CREATE TABLE IF NOT EXISTS payout_sends(id TEXT PRIMARY KEY,shop TEXT NOT NULL,sender TEXT NOT NULL,
    block INTEGER NOT NULL,nonce INTEGER,at INTEGER NOT NULL,tx TEXT,seen INTEGER NOT NULL,failed INTEGER NOT NULL,due INTEGER)`)
  db.exec('CREATE INDEX IF NOT EXISTS payout_sends_due ON payout_sends(due) WHERE due IS NOT NULL')
  db.exec("CREATE INDEX IF NOT EXISTS payout_sending ON payout_plans(shop) WHERE state='sending'")
  const sql=query=>db.prepare(query)
  const wait=send=>send.at+(send.failed?0:send.tx?hour:10*minute)
  const get=(shop,id)=>{
    const send=typeof id==='string'&&sql('SELECT * FROM payout_sends WHERE shop=? AND id=?').get(shop,id)
    check(send,409,'Schedule changed')
    return send
  }
  const locked=shop=>sql("SELECT * FROM payout_plans WHERE shop=? AND state='sending' ORDER BY rowid").all(shop)
    .map(row=>({...row,details:JSON.parse(row.details)}))
  function unlockRows(shop,id){
    for(const row of locked(shop))if(row.details.send===id){
      const {send,...details}=row.details
      sql("UPDATE payout_plans SET state='planned',details=? WHERE shop=? AND id=?").run(JSON.stringify(details),shop,row.id)
    }
    sql('DELETE FROM payout_sends WHERE id=?').run(id)
  }
  function view(id){
    const send=sql('SELECT * FROM payout_sends WHERE id=?').get(id)
    return send&&{id,from:send.sender,at:send.at,tx:send.tx,failed:!!send.failed,unlock:wait(send)}
  }

  // Locks the rows of one approval, and answers what the wallet has to sign.
  async function start(shop,{ids,from,batch}){
    check(Array.isArray(ids)&&ids.length>=1&&ids.length<=(batch===true?CHUNK:1)&&new Set(ids).size===ids.length&&
      ids.every(id=>typeof id==='string')&&validBscAddress(from),400,'Invalid payout batch')
    from=from.toLowerCase()
    const pick=()=>{
      check(!frozen(shop),423,'Merchant frozen')
      check(owner(from)===shop,409,'Unregistered sending wallet')
      return ids.map(id=>{
        const row=sql('SELECT * FROM payout_plans WHERE shop=? AND id=?').get(shop,id)
        check(row&&row.state==='planned'&&row.due<=Date.now(),409,'Schedule changed')
        const details=JSON.parse(row.details)
        check(details.token==='USDT'&&details.recipient.toLowerCase()!==from,400,'Invalid payout batch')
        return {row,details}
      })
    }
    pick()
    const {block,nonce}=await bscSender(from)
    return db.transactionSync(()=>{
      const rows=pick(),id=randomUUID(),now=Date.now()
      // Another account can pay the fee of a batch, so the wallet's own count proves nothing there.
      sql('INSERT INTO payout_sends VALUES(?,?,?,?,?,?,NULL,?,0,?)').run(id,shop,from,block,batch?null:nonce,now,block,now+minute)
      for(const {row,details} of rows)
        sql("UPDATE payout_plans SET state='sending',details=? WHERE shop=? AND id=?").run(JSON.stringify({...details,send:id}),shop,row.id)
      return {send:id,transfers:rows.map(({row,details})=>({id:row.id,recipient:details.recipient,units:details.units}))}
    })
  }
  // A transaction hash from the wallet, or typed in. It only says where to look.
  function sent(shop,{send,tx}){
    check(typeof tx==='string'&&/^0x[0-9a-f]{64}$/i.test(tx),400,'Invalid TX ID')
    get(shop,send)
    sql('UPDATE payout_sends SET tx=?,failed=0,due=? WHERE id=?').run(tx.toLowerCase(),Date.now()+20000,send)
    return {ok:true}
  }
  // The wallet itself answered that nothing was signed.
  function release(shop,{send}){
    return db.transactionSync(()=>{
      check(!get(shop,send).tx,409,'Schedule changed')
      unlockRows(shop,send)
      return {ok:true}
    })
  }

  // A typed TX ID that was never verified does not count. Claiming its transfer here can leave that
  // row open, while the opposite could offer a paid row for sending again.
  const used=(shop,tx,index)=>!!sql("SELECT 1 FROM payout_plans WHERE shop=? AND (tx=? OR (tx=? AND state='verified'))").get(shop,tx+'#'+index,tx)
  async function look(shop,sender,budget){
    const load=()=>{
      const sends=sql('SELECT * FROM payout_sends WHERE shop=? AND sender=? ORDER BY at').all(shop,sender)
      const byId=new Map(sends.map(s=>[s.id,s]))
      return {sends,rows:locked(shop).filter(r=>byId.has(r.details.send)).map(r=>({...r,send:byId.get(r.details.send)}))}
    }
    const {sends,rows}=load()
    if(!sends.length)return true
    const fits=(row,to,units)=>row.details.recipient.toLowerCase()===to&&row.details.units===units
    const {receipts,searched}=await bscSent({from:sender,budget,
      since:Math.min(...sends.map(s=>Math.max(s.block,s.seen-400))),known:[...new Set(sends.map(s=>s.tx).filter(Boolean))],
      wanted:(to,units,tx,index)=>rows.some(r=>fits(r,to,units))&&!used(shop,tx,index)})
    return db.transactionSync(()=>{
      const now=Date.now(),{sends,rows}=load(),held=frozen(shop)
      if(!held)for(const r of receipts){
        if(!r.ok){
          if(r.direct)sql('UPDATE payout_sends SET failed=1 WHERE shop=? AND tx=?').run(shop,r.tx)
          continue
        }
        for(const log of r.transfers){
          if(used(shop,r.tx,log.index))continue
          const open=rows.filter(row=>!row.done&&row.send.block<r.block&&fits(row,log.to,log.units))
          const row=open.find(o=>o.send.tx===r.tx)||open[0]
          if(!row)continue
          row.done=true
          const {send,...details}=row.details
          sql("UPDATE payout_plans SET state='verified',tx=?,details=? WHERE shop=? AND id=?")
            .run(r.tx+'#'+log.index,JSON.stringify({...details,proof:{from:sender,blockHash:r.blockHash,at:now}}),shop,row.id)
          if(details.interval){
            const next=row.due+details.interval*86400000
            addPlan(db,check,shop,details.base+'~'+next,next,{...details,created:now})
          }
        }
      }
      let complete=!!searched&&!held
      for(const s of sends){
        if(!rows.some(row=>row.send.id===s.id&&!row.done)){sql('DELETE FROM payout_sends WHERE id=?').run(s.id);continue}
        const reached=searched&&!held&&searched.from<=s.seen+1
        if(!reached||searched.to<s.block+BLOCKS)complete=false
        const age=now-s.at
        sql('UPDATE payout_sends SET seen=?,due=? WHERE id=?').run(reached?Math.max(s.seen,searched.to):s.seen,
          age>24*hour?null:now+Math.max(20000,Math.min(hour/2,Math.floor(age/5))),s.id)
      }
      return complete
    })
  }
  const open=shop=>locked(shop).map(row=>row.id)
  async function settle(shop,{send}){
    limit('proof:'+shop,6)
    const from=send===undefined?sql('SELECT sender FROM payout_sends WHERE shop=? ORDER BY at').get(shop)?.sender:get(shop,send).sender
    if(from)await look(shop,from,8)
    return {locked:open(shop)}
  }
  // The merchant's own decision, and only once the chain shows that nothing arrived.
  async function unlock(shop,{send}){
    limit('proof:'+shop,6)
    const before=get(shop,send)
    check(before.failed||wait(before)<=Date.now(),409,'Too early to unlock')
    const complete=await look(shop,before.sender,8)
    const now=sql('SELECT * FROM payout_sends WHERE shop=? AND id=?').get(shop,send)
    if(!now)return {sent:true}
    check(now.tx===before.tx,409,'Schedule changed')
    let idle=false
    if(!now.failed&&!complete&&now.nonce!==null){
      const seen=await bscSender(now.sender)
      idle=seen.nonce<=now.nonce&&seen.block>=now.block+BLOCKS
    }
    check(now.failed||complete||idle,409,'No clear answer from the network yet')
    return db.transactionSync(()=>{
      check(get(shop,send).tx===now.tx,409,'Schedule changed')
      unlockRows(shop,send)
      return {ok:true}
    })
  }
  const next=()=>sql('SELECT due FROM payout_sends WHERE due IS NOT NULL ORDER BY due LIMIT 1').get()?.due??null
  // Closing the page does not stop the check. Four transactions a round leave room for other work.
  async function sweep(){
    const send=sql('SELECT * FROM payout_sends WHERE due<=? ORDER BY due LIMIT 1').get(Date.now())
    if(!send)return
    try{await look(send.shop,send.sender,4)}
    catch{sql('UPDATE payout_sends SET due=? WHERE shop=? AND sender=? AND due IS NOT NULL').run(Date.now()+2*minute,send.shop,send.sender)}
  }
  return {start,sent,release,settle,unlock,view,next,sweep}
}

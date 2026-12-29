// Orders share the shop's own wallet address, so the amount tells them apart. Every order asks
// for its price plus a few extra digits that no other order at that address has ever used.
// A transfer that fits no order is kept for the merchant to settle. It is never guessed.
import {randomBytes} from 'node:crypto'

function check(ok,status,message){
  if(!ok)throw Object.assign(Error(message),{status})
}
const DAY=86400000
export const WATCH_DAYS=30

// The extra is always below 0.01 of the asset: two visible digits first (0.0001 to 0.0099),
// one more digit each time those run out for this price.
export function payable(price,decimals,taken){
  for(let digits=4;digits<=8;digits++){
    const step=10n**BigInt(decimals-digits),count=10**(digits-2)-1
    for(let i=0;i<24;i++){
      const units=String(BigInt(price)+BigInt(1+randomBytes(4).readUInt32BE()%count)*step)
      if(!taken(units))return units
    }
  }
  check(false,409,'No free amount for this price')
}
// Every 20 seconds at first, then a twentieth of the time since the order was made or opened.
export const pace=(age,longest)=>Math.min(Math.max(age/20,20000),longest)
export const watchable=(active,now)=>now-active<WATCH_DAYS*DAY
// Dust is sent to many addresses as a scam. It only counts when an order asks for that amount.
export const isDust=(amount,decimals)=>BigInt(amount)<10n**BigInt(decimals-2)

// Transfers that reached a shop address and belong to no order. verified is empty while the
// network nodes have yet to confirm one.
export function transferStore(db){
  db.exec(`CREATE TABLE IF NOT EXISTS transfers(
    recipient TEXT NOT NULL,tx TEXT NOT NULL,token TEXT NOT NULL,amount TEXT NOT NULL,block INTEGER NOT NULL,
    blockHash TEXT,at INTEGER,seen INTEGER NOT NULL,verified INTEGER,direct INTEGER,
    due INTEGER,tries INTEGER NOT NULL DEFAULT 0,invoice TEXT,ignored INTEGER,PRIMARY KEY(recipient,tx))`)
  db.exec('CREATE INDEX IF NOT EXISTS transfers_unverified ON transfers(due) WHERE verified IS NULL')
  const get=(recipient,tx)=>db.prepare('SELECT * FROM transfers WHERE recipient=? AND tx=?').get(recipient,tx)
  const run=(sql,...args)=>db.prepare(sql).run(...args)
  return {get,
    // A transfer the nodes have confirmed, with their answer as the final word on the amount.
    add:({recipient,tx,token,amount,block,blockHash,at,direct=true})=>
      run(`INSERT INTO transfers(recipient,tx,token,amount,block,blockHash,at,seen,verified,direct) VALUES(?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(recipient,tx) DO UPDATE SET amount=excluded.amount,block=excluded.block,blockHash=excluded.blockHash,
        at=excluded.at,verified=excluded.verified,direct=excluded.direct,due=NULL WHERE verified IS NULL`,
      recipient,tx,token,amount,block,blockHash,at,Date.now(),Date.now(),direct?1:0),
    found:({recipient,tx,token,amount,block})=>run(`INSERT INTO transfers(recipient,tx,token,amount,block,seen,due)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(recipient,tx) DO NOTHING`,recipient,tx,token,amount,block,Date.now(),Date.now()),
    unverified:(now,limit)=>db.prepare('SELECT * FROM transfers WHERE verified IS NULL AND due<=? ORDER BY due LIMIT ?').all(now,limit),
    nextUnverified:()=>db.prepare('SELECT due FROM transfers WHERE verified IS NULL ORDER BY due LIMIT 1').get()?.due??null,
    retry:row=>run('UPDATE transfers SET tries=tries+1,due=? WHERE recipient=? AND tx=?',
      Date.now()+Math.min(20000*2**row.tries,3600000),row.recipient,row.tx),
    remove:row=>run('DELETE FROM transfers WHERE recipient=? AND tx=? AND verified IS NULL',row.recipient,row.tx),
    settle:(recipient,tx,invoice)=>run('UPDATE transfers SET invoice=? WHERE recipient=? AND tx=?',invoice,recipient,tx),
    ignore:(recipient,tx,on)=>run('UPDATE transfers SET ignored=? WHERE recipient=? AND tx=? AND invoice IS NULL',on?Date.now():null,recipient,tx),
    list:(recipients,ignored=false)=>db.prepare(`SELECT recipient,tx,token,amount,at,direct,ignored FROM transfers
      WHERE recipient IN (SELECT value FROM json_each(?)) AND verified IS NOT NULL AND invoice IS NULL
      AND ignored IS ${ignored?'NOT ':''}NULL ORDER BY at DESC LIMIT 50`).all(JSON.stringify(recipients))}
}

// What a merchant sees and may do. stores holds the KAS and USDT order stores by token.
export function transferDesk({transfers,stores,addresses,notify}){
  function open(id){
    const own=addresses(id),items=transfers.list(own)
    const at=[...new Map(items.map(t=>[t.recipient,t.token]))]
    return {items:items.map(t=>({...t,direct:!!t.direct,twin:stores[t.token].paidWith(t.recipient,t.amount)})),
      orders:at.flatMap(([recipient,token])=>stores[token].openAt(recipient)),ignored:transfers.list(own,true)}
  }
  function act(id,data){
    const {action,recipient,tx,invoice,accept=false}=data
    check(typeof accept==='boolean',400,'Invalid request')
    if(action==='accept'){
      const store=Object.values(stores).find(s=>typeof invoice==='string'&&s.get(invoice))
      check(addresses(id).includes(store?.get(invoice).recipient),404,'Invoice not found')
      return notify(store.accept(invoice))
    }
    check(typeof recipient==='string'&&typeof tx==='string'&&addresses(id).includes(recipient),404,'Transfer not found')
    const transfer=transfers.get(recipient,tx)
    check(transfer?.verified,404,'Transfer not found')
    check(!transfer.invoice,409,'Transfer already claimed')
    if(action==='ignore'||action==='restore'){
      transfers.ignore(recipient,tx,action==='ignore')
      return {ok:true}
    }
    check(action==='assign',400,'Invalid request')
    check(!transfer.ignored,409,'Transfer already claimed')
    return notify(stores[transfer.token].assign(transfer,invoice,accept))
  }
  return {open,act,count:id=>transfers.list(addresses(id)).length}
}

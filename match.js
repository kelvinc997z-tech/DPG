// Orders share the shop's own wallet address, so the amount tells them apart. Every order asks for
// its price plus a few extra digits that no other order at that address has ever used.
import {randomBytes} from 'node:crypto'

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
  throw Object.assign(Error('No free amount for this price'),{status:409})
}
// A customer who leaves out or rounds the extra digits ends up less than 0.01 away.
export function near(units,amount,decimals){
  const gap=BigInt(units)-BigInt(amount)
  return gap!==0n&&(gap<0n?-gap:gap)<10n**BigInt(decimals-2)
}

// Transfers that came that close to an open order. They are never credited by themselves: the
// merchant says which order one was for, and only then is it verified like any other payment.
export function nearStore(db){
  db.exec(`CREATE TABLE IF NOT EXISTS near_transfers(recipient TEXT NOT NULL,tx TEXT NOT NULL,token TEXT NOT NULL,
    amount TEXT NOT NULL,seen INTEGER NOT NULL,ignored INTEGER,PRIMARY KEY(recipient,tx))`)
  const tables={KAS:['kas_orders',8,'EXISTS(SELECT 1 FROM kas_payments WHERE tx=?)'],USDT:['bsc_invoices',18,'EXISTS(SELECT 1 FROM bsc_invoices WHERE tx=?)']}
  const all=(sql,...args)=>db.prepare(sql).all(...args)
  return {
    add:(token,recipient,tx,amount)=>db.prepare('INSERT OR IGNORE INTO near_transfers VALUES(?,?,?,?,?,NULL)').run(recipient,tx,token,String(amount),Date.now()),
    ignore:(recipients,recipient,tx)=>{if(recipients.includes(recipient))db.prepare('UPDATE near_transfers SET ignored=? WHERE recipient=? AND tx=?').run(Date.now(),recipient,tx)},
    list:recipients=>recipients.flatMap(recipient=>all('SELECT * FROM near_transfers WHERE recipient=? AND ignored IS NULL ORDER BY seen DESC LIMIT 20',recipient))
      .map(({ignored,...t})=>{
        const [table,decimals,used]=tables[t.token]
        if(db.prepare('SELECT '+used+' used').get(t.tx).used)return
        const orders=all('SELECT id,orderRef,units,price FROM '+table+' WHERE recipient=? AND paidAt IS NULL AND tx IS NULL AND revokedAt IS NULL AND senderKey IS NULL ORDER BY created DESC LIMIT 200',t.recipient)
          // An older order asks for its bare price, so the transfer can also be exactly its amount.
          .filter(o=>o.price?near(o.units,t.amount,decimals):o.units===t.amount)
        return orders.length?{...t,orders}:null
      }).filter(Boolean)
  }
}

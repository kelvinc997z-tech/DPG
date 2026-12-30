import {near} from './match.js'
// Taking back a payment link. Funds cannot be stopped or returned from here, so a transfer that
// still arrives is recorded on the revoked invoice and the merchant decides what it was for.
function check(ok,status,message){
  if(!ok)throw Object.assign(Error(message),{status})
}
// table is kas_orders or bsc_invoices. view returns an invoice as the API shows it.
export function revocation(db,table,view){
  if(!db.prepare('PRAGMA table_info('+table+')').all().some(c=>c.name==='revokedAt'))
    db.exec('ALTER TABLE '+table+' ADD COLUMN revokedAt INTEGER')
  const read=id=>view(db.prepare('SELECT * FROM '+table+' WHERE id=?').get(id))
  // Asking twice, or from two devices, gives the same answer.
  function revoke(id){
    const invoice=read(id)
    if(invoice?.status==='revoked')return invoice
    check(invoice?.status==='pending',409,'Payment link cannot be revoked')
    db.prepare('UPDATE '+table+' SET revokedAt=? WHERE id=?').run(Date.now(),id)
    return read(id)
  }
  // The merchant takes a late payment as payment for this order after all.
  function accept(id){
    const invoice=read(id)
    check(invoice?.status==='revoked'&&invoice.paidAt,409,'No confirmed payment to accept')
    db.prepare('UPDATE '+table+' SET revokedAt=NULL WHERE id=?').run(id)
    return read(id)
  }
  // Without a payment tag only the amount and address tell transfers apart. While a newer link asks
  // for the same amount at the same address, a transfer is that link's, not the revoked one's.
  const outranked=row=>!!row.revokedAt&&!row.senderKey?.startsWith('tag:')&&!!db.prepare('SELECT 1 FROM '+table+
    " WHERE recipient=? AND units=? AND paidAt IS NULL AND tx IS NULL AND revokedAt IS NULL AND coalesce(senderKey,'') NOT LIKE 'tag:%'").get(row.recipient,row.units)
  // The other way round: the transfer for a link revoked up to a day before this one was made may
  // still be on its way, and it looks the same. Then only a TX ID says which link was paid.
  const contested=row=>!row.senderKey&&!row.paymentTag&&!!db.prepare('SELECT 1 FROM '+table+
    " WHERE recipient=? AND units=? AND paidAt IS NULL AND tx IS NULL AND revokedAt>? AND coalesce(senderKey,'') NOT LIKE 'tag:%' AND id<>?").get(row.recipient,row.units,row.created-86400000,row.id)
  // An order from before unique amounts asks for its bare price. That is also what arrives when the
  // customer of a newer order leaves the extra digits out, so from then on only a TX ID settles it.
  const decimals=table==='kas_orders'?8:18
  const shadowed=row=>(!row.price||row.price===row.units)&&!row.senderKey&&!row.paymentTag&&
    db.prepare('SELECT units FROM '+table+' WHERE recipient=? AND price IS NOT NULL').all(row.recipient).some(o=>near(row.units,o.units,decimals))
  return {revoke,accept,outranked,contested:row=>contested(row)||shadowed(row),shadowed}
}

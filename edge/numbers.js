// The next invoice number for a shop: one above its highest INV- number, so a shop that numbered
// its first links by hand carries on from there. Revoked links count, so no number comes back on
// its own. Longer runs of digits, such as a date, are the shop's own scheme and are left out.
export function nextNumber(db,merchant){
  const used=`WITH mine AS (SELECT recipient FROM wallets WHERE owner=?),
    used AS (SELECT orderRef FROM bsc_invoices WHERE merchant=?
      UNION ALL SELECT orderRef FROM kas_orders WHERE recipient IN mine
      UNION ALL SELECT orderRef FROM kas_invoices WHERE recipient IN mine)`
  const {last}=db.prepare(used+`
    SELECT max(CAST(substr(orderRef,5) AS INTEGER)) last FROM used
    WHERE orderRef GLOB 'INV-[0-9]*' AND substr(orderRef,5) NOT GLOB '*[^0-9]*' AND length(orderRef)<=11`)
    .get(merchant,merchant)
  if(last!==9999999)return 'INV-'+String((last||0)+1).padStart(6,'0')
  // Once seven digits are exhausted, skip occupied numbers without jumping to a date.
  const {next}=db.prepare(used+`, candidates(n) AS (
    SELECT 10000000 UNION ALL SELECT CAST(substr(orderRef,5) AS INTEGER)+1 FROM used
    WHERE orderRef GLOB 'INV-[1-9]*' AND length(orderRef) BETWEEN 12 AND 19
      AND substr(orderRef,5) NOT GLOB '*[^0-9]*')
    SELECT min(n) AS next FROM candidates
    WHERE 'INV-'||n NOT IN (SELECT orderRef FROM used WHERE orderRef IS NOT NULL)`).get(merchant,merchant)
  return 'INV-'+next
}

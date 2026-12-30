// Counts only, scoped to the authenticated shop. This read must never issue a bill,
// run a transfer, retry a delivery or expose customer details and digital codes.
export function attention(db, shop, now = Date.now()) {
  const count = (query, ...args) => db.prepare('SELECT count(*) AS n FROM ' + query).get(shop, ...args).n
  const goods = count('goods_orders WHERE merchant=? AND short=1 AND content IS NULL')
  const manual = count(`business b WHERE b.merchant=? AND b.kind='subscriptions'
    AND coalesce(json_extract(b.data,'$.paused'),0)=0 AND json_extract(b.data,'$.next')<=?
    AND NOT EXISTS(SELECT 1 FROM schedules s WHERE s.id=b.id)`, now)
  const blocked = count(`schedules WHERE merchant=? AND due IS NOT NULL
    AND note IN ('address','amount','mail','quota','unpaid','network')`)
  const refunds = count(`business WHERE merchant=? AND kind='refunds'
    AND json_extract(data,'$.status') IN ('pending','approved')`)
  const services = count(`business WHERE merchant=? AND kind='services'
    AND coalesce(json_extract(data,'$.service'),'') NOT IN ('KYC','KYB')
    AND json_extract(data,'$.status')='needs_info'`)
  const {verification,verificationUpdates} = db.prepare(`SELECT
    count(*) FILTER (WHERE json_extract(data,'$.status') NOT IN ('rejected','cancelled')
      AND (json_extract(data,'$.status')='needs_info' OR json_extract(data,'$.profile') IS NULL)) AS verification,
    count(*) FILTER (WHERE json_extract(data,'$.unread')=1) AS verificationUpdates
    FROM business WHERE merchant=? AND kind='services'
    AND json_extract(data,'$.service') IN ('KYC','KYB')`).get(shop)
  const transfers = count("payout_plans WHERE shop=? AND ((state='planned' AND due<=?) OR state IN ('recorded','sending'))", now)
  return {goods, manual, blocked, refunds, services, verification, verificationUpdates, transfers}
}

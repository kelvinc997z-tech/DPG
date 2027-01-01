// Internal QRIS checkout exercise. No provider, wallet, fulfillment or webhook bindings.
export const testPath = /^\/api\/qris\/test(?:\/(qt_[a-f0-9]{32}))?$/
const ttl = 15 * 60_000
const retention = 24 * 60 * 60_000
const fields = 'id,merchant,amount,created,outcome,changed,orderRef'
export function qrisTest(db, check, json, limit) {
  db.exec(`CREATE TABLE IF NOT EXISTS qris_test_orders(
    id TEXT PRIMARY KEY, merchant TEXT NOT NULL, request TEXT NOT NULL,
    amount INTEGER NOT NULL, created INTEGER NOT NULL, outcome TEXT, changed INTEGER, orderRef TEXT,
    UNIQUE(merchant, request))`)
  if (!db.prepare('PRAGMA table_info(qris_test_orders)').all().some(c => c.name === 'orderRef'))
    db.exec('ALTER TABLE qris_test_orders ADD COLUMN orderRef TEXT')
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS qris_test_ref ON qris_test_orders(merchant,orderRef)')
  db.exec('CREATE INDEX IF NOT EXISTS qris_test_age ON qris_test_orders(created)')
  const get = (sql,...args) => db.prepare(sql).get(...args)
  function view(row, now, privateView = true) {
    const expires = row.created + ttl
    const status = row.outcome || (now >= expires ? 'expired' : 'pending')
    return {sandbox:true, mode:'internal', id:row.id, currency:'IDR', amount:row.amount,
      ...(privateView && row.orderRef && {orderRef:row.orderRef}),
      created:row.created, expires, status:'test_' + status,
      updated:row.changed ?? (now >= expires ? expires : row.created),
      checkout:'https://pay.drackpay.online/qris/test#' + row.id}
  }
  // Only the random link holder can see the anonymous public projection. No public writes.
  function lookup(id, now, merchant) {
    const row = get('SELECT ' + fields + ' FROM qris_test_orders WHERE id=? AND created>?', id, now-retention)
    check(row && (merchant === undefined || row.merchant === merchant), 404, 'Test order not found')
    return row
  }
  return {
    preview(id, peer, active) {
      limit('qris-test-view:' + peer, 60)
      const now = Date.now(), row = lookup(id, now)
      active(row.merchant)
      return json(view(row, now, false))
    },
    merchant(merchant, req, id, data) {
      const now = Date.now()
      if (id) {
        const row = lookup(id, now, merchant)
        if (!data) return json(view(row, now))
        check(Object.keys(data).length === 1 && ['success','failed','cancelled','expired'].includes(data.outcome),
          400, 'Invalid test outcome')
        if (row.outcome) {
          check(row.outcome === data.outcome, 409, 'Test order closed')
          return json(view(row, now))
        }
        check(now < row.created + ttl, 409, 'Test order expired')
        db.prepare('UPDATE qris_test_orders SET outcome=?,changed=? WHERE id=? AND merchant=? AND outcome IS NULL')
          .run(data.outcome,now,id,merchant)
        return json(view(lookup(id,now,merchant), now))
      }
      if (!data) {
        const count = new URL(req.url).searchParams.get('limit') === '100' ? 100 : 50
        const rows = db.prepare('SELECT ' + fields + ' FROM qris_test_orders WHERE merchant=? AND created>? ORDER BY created DESC,rowid DESC LIMIT ?')
          .all(merchant,now-retention,count)
        return json({sandbox:true,mode:'internal',orders:rows.map(row => view(row,now))})
      }
      const key = req.headers.get('Idempotency-Key')
      check(key && /^[a-zA-Z0-9_-]{8,80}$/.test(key), 400, 'Invalid idempotency key')
      check(Object.keys(data).every(k => k==='amount' || k==='orderRef') && Number.isSafeInteger(data.amount) &&
        data.amount>=1500 && data.amount<=10000000,400,'Invalid test amount')
      const {orderRef = null} = data
      check(!Object.hasOwn(data,'orderRef') || (typeof orderRef === 'string' &&
        /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(orderRef)),400,'Invalid order reference')
      db.prepare('DELETE FROM qris_test_orders WHERE created<=?').run(now-retention)
      const prior = get('SELECT ' + fields + ' FROM qris_test_orders WHERE merchant=? AND request=?',merchant,key)
      if (prior) {
        check(prior.amount===data.amount && prior.orderRef===orderRef,409,'Idempotency conflict')
        return json(view(prior,now))
      }
      limit('qris-test-create:' + merchant, 10)
      check(!orderRef || !get('SELECT 1 FROM qris_test_orders WHERE merchant=? AND orderRef=?',merchant,orderRef),
        409,'Order reference already used')
      check(get('SELECT count(*) AS n FROM qris_test_orders WHERE merchant=?',merchant).n<100,429,'Test limit')
      const fresh = 'qt_' + crypto.randomUUID().replaceAll('-','')
      db.prepare('INSERT INTO qris_test_orders(id,merchant,request,amount,created,orderRef) VALUES(?,?,?,?,?,?)')
        .run(fresh,merchant,key,data.amount,now,orderRef)
      return json(view(lookup(fresh,now,merchant),now),201)
    },
  }
}

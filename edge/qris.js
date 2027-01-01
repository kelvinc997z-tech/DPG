import {createHash,randomBytes,timingSafeEqual} from 'node:crypto'
import {validKaspa} from '../kaspa.js'
import {atomic} from '../atomic.js'

// Midtrans Core API Sandbox. The origin is fixed so this integration cannot charge real funds.
const origin = 'https://api.sandbox.midtrans.com'
export const qrisNotificationPath = '/api/qris/midtrans/notify'
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
export const qrisRoute = /^\/api\/qris\/([a-f0-9-]{36})(\/image)?$/
const states = {
  pending: 'pending', settlement: 'paid', deny: 'failed', failure: 'failed',
  expire: 'expired', cancel: 'cancelled', refund: 'refunded', partial_refund: 'partially_refunded',
}

export function midtransSandbox(key, fetcher = fetch) {
  const authorization = 'Basic ' + Buffer.from(key + ':').toString('base64')
  async function call(path, payload) {
    return fetcher(origin + path, {
      method: payload ? 'POST' : 'GET',
      headers: {Authorization: authorization, ...(payload ? {'Content-Type': 'application/json'} : {})},
      body: payload && JSON.stringify(payload),
      redirect: 'manual', // Workers refuse 'error'. A redirect is never response.ok.
      signal: AbortSignal.timeout(10_000),
    })
  }
  const order = id => 'drack-qris-' + id

  function verified(row, result) {
    const amount = /^(\d+)(?:\.00)?$/.exec(String(result.gross_amount))
    const status = Object.hasOwn(states, result.transaction_status) ? states[result.transaction_status] : null
    if (result.order_id !== order(row.id) || result.payment_type !== 'qris' ||
        result.currency !== 'IDR' || !amount || Number(amount[1]) !== row.amount ||
        !uuid.test(result.transaction_id || '') || !status ||
        (status === 'paid' && (String(result.status_code) !== '200' ||
          (result.fraud_status && result.fraud_status !== 'accept'))) ||
        (row.providerId && row.providerId !== result.transaction_id)) {
      throw new Error('Unexpected Midtrans QRIS response')
    }
    return {providerId: result.transaction_id, status}
  }

  async function status(row) {
    const response = await call('/v2/' + order(row.id) + '/status')
    if (response.status === 404) return null
    const result = await response.json()
    if (String(result.status_code) === '404') return null
    if (!response.ok) throw new Error('Midtrans status unavailable')
    return verified(row, result)
  }

  return {
    status,
    async charge(row) {
      const response = await call('/v2/charge', {
        payment_type: 'qris',
        transaction_details: {order_id: order(row.id), gross_amount: row.amount},
        qris: {acquirer: 'gopay'},
      })
      const result = await response.json()
      if (response.ok && String(result.status_code) === '201') return verified(row, result)
      // A retry uses the same order ID, including when the response from a prior charge was lost.
      const existing = await status(row)
      if (!existing) throw new Error('Midtrans could not create the QRIS charge')
      return existing
    },
    image(providerId) {
      if (!uuid.test(providerId)) throw new Error('Invalid Midtrans transaction ID')
      return call('/v2/qris/' + providerId + '/qr-code')
    },
  }
}

export function qrisSandbox(db, env, check, json, limit, providerFactory = midtransSandbox) {
  db.exec(`CREATE TABLE IF NOT EXISTS qris_sandbox (
    id TEXT PRIMARY KEY, merchant TEXT NOT NULL, request TEXT NOT NULL,
    amount INTEGER NOT NULL, providerId TEXT, status TEXT NOT NULL DEFAULT 'creating',
    updated INTEGER NOT NULL DEFAULT 0, UNIQUE(merchant, request))`)
  db.exec(`CREATE TABLE IF NOT EXISTS kas_purchase_tests (
    id TEXT PRIMARY KEY REFERENCES qris_sandbox(id), address TEXT NOT NULL, units TEXT NOT NULL,
    created INTEGER NOT NULL, reviewed INTEGER, reviewer TEXT, completed INTEGER)`)
  // Only new Wallet purchases and merchant sandbox invoices enter this queue.
  // Manual admin quotes and orders from older releases retain manual review.
  db.exec(`CREATE TABLE IF NOT EXISTS qris_watch (
    id TEXT PRIMARY KEY REFERENCES qris_sandbox(id), source TEXT NOT NULL, created INTEGER NOT NULL,
    rate INTEGER, due INTEGER)`)
  db.exec('CREATE INDEX IF NOT EXISTS qris_due ON qris_watch(due)')
  db.exec('CREATE TABLE IF NOT EXISTS qris_notifications(id TEXT PRIMARY KEY REFERENCES qris_sandbox(id), status TEXT NOT NULL, verified INTEGER NOT NULL)')
  const signatureKey = env.MIDTRANS_SANDBOX_SIGNATURE_KEY?.trim()
  const watch = id => db.prepare('SELECT * FROM qris_watch WHERE id=?').get(id)
  const purchase = id => db.prepare('SELECT * FROM kas_purchase_tests WHERE id=?').get(id)
  const configured = {midtrans: !!env.MIDTRANS_SANDBOX_SERVER_KEY?.trim(), merchant: !!env.QRIS_SANDBOX_MERCHANT_EMAIL?.trim()}
  const enabled = configured.midtrans && configured.merchant
  const allowed = email => enabled && email === env.QRIS_SANDBOX_MERCHANT_EMAIL.trim().toLowerCase()
  const read = id => db.prepare('SELECT * FROM qris_sandbox WHERE id=?').get(id)
  const nextCheck = (created, now) => {
    const age = now - created
    if (age >= 86400000) return null
    return now + (age < 600000 ? 30000 : age < 3600000 ? 120000 : 900000)
  }
  function save(id, result) {
    atomic(db, () => {
      const now = Date.now(), job = watch(id), row = read(id)
      check(result && (!row.providerId || row.providerId === result.providerId), 503, 'Payment not found')
      // A delayed pending response must not reopen a closed checkout or roll back a refund.
      check(result.status !== 'pending' || ['creating','pending'].includes(row.status),503,'Inconsistent pending status')
      if (row.status === 'refunded' || row.status === 'partially_refunded')
        check(result.status === row.status || result.status === 'refunded',409,'Payment already refunded')
      db.prepare('UPDATE qris_sandbox SET providerId=?,status=?,updated=? WHERE id=?')
        .run(result.providerId, result.status, now, id)
      if (!job) return
      const due = result.status === 'pending' ? nextCheck(job.created, now) : null
      db.prepare('UPDATE qris_watch SET due=? WHERE id=?').run(due, id)
      // This only records a sandbox receipt. It never credits a wallet or invokes an on-chain transfer.
      if (job.source === 'wallet' && result.status === 'paid') {
        db.prepare(`UPDATE kas_purchase_tests SET reviewed=?, reviewer='midtrans-sandbox', completed=?
          WHERE id=? AND completed IS NULL`).run(now, now, id)
      }
    })
  }
  const view = row => {
    const item = purchase(row.id)
    const result = {id: row.id, amount: row.amount, status: row.status, sandbox: true}
    if (item) result.purchase = {address:item.address, units:item.units,
      step:row.status !== 'paid' ? 'unsettled' : item.completed ? 'simulated' : item.reviewed ? 'reviewed' : 'review'}
    return result
  }
  db.exec(`CREATE TABLE IF NOT EXISTS kas_purchase_settings (
    id INTEGER PRIMARY KEY CHECK(id=1), rate INTEGER, codeDigest TEXT, codeExpires INTEGER)`)
  const settings = () => db.prepare('SELECT rate,codeDigest,codeExpires FROM kas_purchase_settings WHERE id=1').get() ?? {}
  const walletEnabled = config => enabled && config.rate > 0 && config.codeDigest && config.codeExpires > Date.now()
  const digest = value => createHash('sha256').update(value).digest()
  const provider = () => providerFactory(env.MIDTRANS_SANDBOX_SERVER_KEY)
  const inFlight = new Map()
  function once(id, operation) {
    if (!inFlight.has(id)) inFlight.set(id, operation().finally(() => inFlight.delete(id)))
    return inFlight.get(id)
  }

  const refresh = row => once(row.id, async () => save(row.id, await provider().status(row)))
  function track(id, source, rate = null) {
    db.prepare('INSERT INTO qris_watch(id,source,created,rate) VALUES(?,?,?,?)')
      .run(id, source, Date.now(), rate)
  }
  async function quote(id, amount, address, units, walletRate = null) {
    check(Number.isSafeInteger(amount) && amount>=1500 && amount<=10000000 &&
      typeof address==='string' && validKaspa(address) && typeof units==='string' &&
      /^[1-9][0-9]{0,11}$/.test(units),400,'Invalid quote')
    const row=atomic(db,()=>{
      const fresh = crypto.randomUUID()
      db.prepare("INSERT OR IGNORE INTO qris_sandbox(id,merchant,request,amount) VALUES(?,'kas-test',?,?)")
        .run(fresh,id,amount)
      const r=db.prepare("SELECT * FROM qris_sandbox WHERE merchant='kas-test' AND request=?").get(id)
      if (walletRate !== null && r.id === fresh) track(r.id,'wallet',walletRate)
      const job = watch(r.id)
      if (job) check(job.source === 'wallet' && job.rate === walletRate,409,'Idempotency conflict')
      db.prepare('INSERT OR IGNORE INTO kas_purchase_tests(id,address,units,created) VALUES(?,?,?,?)')
        .run(r.id,address,units,Date.now())
      const item=purchase(r.id)
      check(r.amount===amount && item.address===address && item.units===units,409,'Idempotency conflict')
      return r
    })
    if(!row.providerId)await once(row.id,async()=>save(row.id,await provider().charge(row)))
    return json(view(read(row.id)))
  }

  return {
    allowed,
    async notify(data) {
      check(enabled && signatureKey,503,'Sandbox notifications disabled')
      const {order_id, transaction_id, gross_amount, status_code, signature_key} = data
      check(typeof order_id === 'string' && order_id.startsWith('drack-qris-') &&
        typeof transaction_id === 'string' && uuid.test(transaction_id) &&
        typeof gross_amount === 'string' && /^\d{1,8}(?:\.00)?$/.test(gross_amount) &&
        typeof status_code === 'string' && /^\d{3}$/.test(status_code) &&
        data.payment_type === 'qris' && data.currency === 'IDR',400,'Invalid QRIS notification')
      const id = order_id.slice('drack-qris-'.length)
      check(uuid.test(id),400,'Invalid order ID')
      // Sign the original strings, including the decimal places in gross_amount.
      const expected = createHash('sha512').update(order_id + status_code + gross_amount + signatureKey).digest()
      check(typeof signature_key === 'string' && /^[a-f0-9]{128}$/i.test(signature_key) &&
        timingSafeEqual(expected, Buffer.from(signature_key,'hex')),403,'Invalid signature')
      // A status request that began before the notification may still see the previous state.
      if (inFlight.has(id)) await inFlight.get(id)
      const row = read(id)
      check(row && row.amount === Number(gross_amount),404,'Sandbox invoice not found')
      check(row.providerId,503,'Charge not ready')
      check(row.providerId === transaction_id,409,'Transaction mismatch')
      // Only a fresh, verified GET Status can change the order. Never trust transaction_status here.
      await refresh(row)
      const current = read(id)
      db.prepare('INSERT INTO qris_notifications(id,status,verified) VALUES(?,?,?) ' +
        'ON CONFLICT(id) DO UPDATE SET status=excluded.status,verified=excluded.verified ' +
        'WHERE status<>excluded.status').run(id,current.status,Date.now())
      return json({sandbox:true,received:true})
    },
    next() {
      if (!enabled) return null
      return db.prepare('SELECT due FROM qris_watch WHERE due IS NOT NULL ORDER BY due LIMIT 1').get()?.due ?? null
    },
    async sweep() {
      if (!enabled) return
      const now = Date.now()
      const jobs = db.prepare('SELECT * FROM qris_watch WHERE due<=? ORDER BY due LIMIT 4').all(now)
      await Promise.all(jobs.map(async job => {
        const row = read(job.id)
        const pending = row?.providerId && row.status === 'pending'
        // Set the next attempt before waiting on the provider, including on timeouts.
        db.prepare('UPDATE qris_watch SET due=? WHERE id=?').run(pending ? nextCheck(job.created, now) : null, job.id)
        if (pending) {
          try { await refresh(row) } catch { /* No settlement without a verified response. */ }
        }
      }))
    },
    simulator(merchant,email,id) {
      check(allowed(email) && uuid.test(id),404,'Sandbox invoice not found')
      const row = read(id)
      check(row && row.merchant === merchant && !purchase(id) && uuid.test(row.providerId),404,'Sandbox invoice not found')
      check(row.status === 'pending',409,'QRIS checkout is closed')
      // Only the signed-in pilot merchant needs the provider URL for the official simulator.
      return json({sandbox:true, imageUrl:origin + '/v2/qris/' + row.providerId + '/qr-code'})
    },
    history(merchant, email) {
      check(allowed(email), 404, 'QRIS Sandbox has not been enabled for this account')
      const orders = db.prepare(`SELECT q.id,q.amount,q.status,q.updated,w.created
        FROM qris_sandbox q LEFT JOIN qris_watch w ON w.id=q.id
        WHERE q.merchant=? AND q.providerId IS NOT NULL AND NOT EXISTS
          (SELECT 1 FROM kas_purchase_tests k WHERE k.id=q.id)
        ORDER BY coalesce(w.created,q.updated) DESC LIMIT 50`).all(merchant)
      return json({sandbox:true, orders})
    },
    // Owner-only manual quotes. Sandbox receipts never authorize a blockchain transfer.
    async purchases(actor, data) {
      if (!data) return json({enabled, configured,
        notifications:{configured:!!signatureKey,lastVerified:db.prepare('SELECT MAX(verified) AS time FROM qris_notifications').get().time},
        walletReady:!!walletEnabled(settings()), walletRate:settings().rate ?? null, codeExpires:settings().codeExpires ?? null, orders:db.prepare(`SELECT q.id,q.status,q.amount,q.providerId,k.*,w.source,w.rate
        FROM kas_purchase_tests k JOIN qris_sandbox q ON q.id=k.id LEFT JOIN qris_watch w ON w.id=q.id ORDER BY k.created DESC LIMIT 100`).all()})
      const {action, id, amount, address, units, rate} = data
      if (action==='set-rate') {
        check(Number.isSafeInteger(rate) && rate>=1 && rate<=100_000_000,400,'Invalid sandbox rate')
        db.prepare('INSERT INTO kas_purchase_settings(id,rate) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET rate=excluded.rate').run(rate)
        return json({rate})
      }
      if (action==='issue-code') {
        check(enabled && settings().rate>0,409,'Configure Midtrans Sandbox and set a test rate first')
        const code=randomBytes(32).toString('hex'), expiresAt=Date.now()+7*24*60*60*1000
        db.prepare('UPDATE kas_purchase_settings SET codeDigest=?,codeExpires=? WHERE id=1')
          .run(digest(code).toString('hex'),expiresAt)
        return json({code,expiresAt})
      }
      check(enabled,409,'Sandbox unavailable')
      check(typeof id==='string' && uuid.test(id),400,'Invalid purchase ID')
      if (action==='quote') return quote(id,amount,address,units)
      const item=purchase(id),row=read(id)
      check(item && row?.providerId && ['refresh','review','simulate'].includes(action),400,'Invalid purchase')
      check(action === 'refresh' || watch(id)?.source !== 'wallet',409,'Wallet receipts are automatic')
      await refresh(row)
      if(action==='refresh')return json(view(read(id)))
      check(read(id).status==='paid',409,'Payment not settled')
      const changed=action==='review'
        ?db.prepare('UPDATE kas_purchase_tests SET reviewed=?,reviewer=? WHERE id=? AND reviewed IS NULL').run(Date.now(),actor,id)
        :db.prepare('UPDATE kas_purchase_tests SET completed=? WHERE id=? AND reviewed IS NOT NULL AND completed IS NULL').run(Date.now(),id)
      check((changed.changes??changed.rowsWritten)===1,409,'Purchase state changed')
      return json(view(read(id)))
    },
    async walletPurchase(req, data, peer) {
      const config=settings()
      const available=!!walletEnabled(config)
      if (req.method === 'GET') return json({sandbox:true,enabled:available,...(available && {rate:config.rate})})
      check(req.method==='POST',405,'Method not allowed')
      check(available,503,'Wallet QRIS Sandbox unavailable')
      const auth = req.headers.get('Authorization') || ''
      check(/^Bearer [a-f0-9]{64}$/.test(auth) &&
        timingSafeEqual(digest(auth.slice(7)),Buffer.from(config.codeDigest,'hex')),401,'Sandbox access required')
      limit('wallet-kas-qris:' + peer,4)
      limit('wallet-kas-qris:total',12)
      const {id,amount,rate,address} = data
      check(typeof id==='string' && uuid.test(id),400,'Invalid purchase ID')
      check(rate===config.rate,409,'Sandbox rate changed')
      check(Number.isSafeInteger(amount) && amount>=1500 && amount<=10000000,400,'Invalid amount')
      const units = String(BigInt(amount)*100_000_000n/BigInt(config.rate))
      return quote(id.toLowerCase(),amount,address,units,config.rate)
    },
    async create(merchant, email, requestId, data) {
      check(allowed(email), 404, 'QRIS Sandbox has not been enabled for this account')
      check(typeof requestId === 'string' && uuid.test(requestId), 400, 'Idempotency-Key must be a UUID')
      check(Object.keys(data).length === 1 && Number.isSafeInteger(data.amount) &&
        data.amount >= 1500 && data.amount <= 10_000_000, 400, 'Expected IDR amount from 1500 to 10000000')
      const key = requestId.toLowerCase()
      limit('qris-create:' + merchant, 6)
      const row = atomic(db, () => {
        const fresh = crypto.randomUUID()
        db.prepare('INSERT OR IGNORE INTO qris_sandbox(id,merchant,request,amount) VALUES(?,?,?,?)')
          .run(fresh, merchant, key, data.amount)
        const row = db.prepare('SELECT * FROM qris_sandbox WHERE merchant=? AND request=?').get(merchant, key)
        check(row.amount === data.amount && !purchase(row.id), 409, 'Idempotency conflict')
        if (fresh === row.id) track(row.id, 'merchant')
        return row
      })
      if (!row.providerId) await once(row.id, async () => save(row.id, await provider().charge(row)))
      return json(view(read(row.id)), 201)
    },
    async checkout(match, peer, req, active = () => {}) {
      const id = match[1]
      check(enabled && uuid.test(id), 404, 'QRIS checkout not found')
      const row = read(id)
      check(row?.providerId, 404, 'QRIS checkout not found')
      if(row.status==='pending'&&!purchase(id))active(row.merchant)
      limit('qris-read:' + peer, 40)
      if (match[2]) {
        check(row.status === 'pending', 409, 'QRIS checkout is closed')
        const image = await provider().image(row.providerId)
        check(image.ok && image.headers.get('Content-Type')?.split(';')[0] === 'image/png', 503, 'QR image unavailable')
        return new Response(req.method === 'HEAD' ? null : image.body, {
          headers: {'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'},
        })
      }
      if (req.method !== 'HEAD' && Date.now() - row.updated >= 10_000) {
        await refresh(row)
      }
      return json(view(read(id)))
    },
  }
}

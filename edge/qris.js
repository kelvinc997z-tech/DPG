import {createHash,randomBytes,timingSafeEqual} from 'node:crypto'
import {validKaspa} from '../kaspa.js'
import {atomic} from '../atomic.js'

// Midtrans Core API Sandbox. The origin is fixed so this integration cannot charge real funds.
const origin = 'https://api.sandbox.midtrans.com'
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
  const purchase = id => db.prepare('SELECT * FROM kas_purchase_tests WHERE id=?').get(id)
  const enabled = !!(env.MIDTRANS_SANDBOX_SERVER_KEY && env.QRIS_SANDBOX_MERCHANT_EMAIL)
  const allowed = email => enabled && email === env.QRIS_SANDBOX_MERCHANT_EMAIL.trim().toLowerCase()
  const read = id => db.prepare('SELECT * FROM qris_sandbox WHERE id=?').get(id)
  const save = (id, result) => db.prepare('UPDATE qris_sandbox SET providerId=?,status=?,updated=? WHERE id=?')
    .run(result.providerId, result.status, Date.now(), id)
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

  async function quote(id, amount, address, units) {
    check(Number.isSafeInteger(amount) && amount>=1500 && amount<=10000000 &&
      typeof address==='string' && validKaspa(address) && typeof units==='string' &&
      /^[1-9][0-9]{0,11}$/.test(units),400,'Invalid quote')
    const row=atomic(db,()=>{
      db.prepare("INSERT OR IGNORE INTO qris_sandbox(id,merchant,request,amount) VALUES(?,'kas-test',?,?)")
        .run(crypto.randomUUID(),id,amount)
      const r=db.prepare("SELECT * FROM qris_sandbox WHERE merchant='kas-test' AND request=?").get(id)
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
    // Owner-only manual quotes. Sandbox receipts never authorize a blockchain transfer.
    async purchases(actor, data) {
      if (!data) return json({enabled, walletRate:settings().rate ?? null, codeExpires:settings().codeExpires ?? null, orders:db.prepare(`SELECT q.id,q.status,q.amount,q.providerId,k.*
        FROM kas_purchase_tests k JOIN qris_sandbox q ON q.id=k.id ORDER BY k.created DESC LIMIT 100`).all()})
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
      await once(id,async()=>{
        const result=await provider().status(row)
        check(result && result.providerId===row.providerId,503,'Payment not found')
        save(id,result)
      })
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
      return quote(id.toLowerCase(),amount,address,units)
    },
    async create(merchant, email, requestId, data) {
      check(allowed(email), 404, 'QRIS Sandbox has not been enabled for this account')
      check(typeof requestId === 'string' && uuid.test(requestId), 400, 'Idempotency-Key must be a UUID')
      check(Object.keys(data).length === 1 && Number.isSafeInteger(data.amount) &&
        data.amount >= 1500 && data.amount <= 10_000_000, 400, 'Expected IDR amount from 1500 to 10000000')
      const key = requestId.toLowerCase()
      limit('qris-create:' + merchant, 6)
      db.prepare('INSERT OR IGNORE INTO qris_sandbox(id,merchant,request,amount) VALUES(?,?,?,?)')
        .run(crypto.randomUUID(), merchant, key, data.amount)
      const row = db.prepare('SELECT * FROM qris_sandbox WHERE merchant=? AND request=?').get(merchant, key)
      check(row.amount === data.amount, 409, 'Idempotency conflict')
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
        await once(id, async () => {
          const result = await provider().status(row)
          if (!result) throw new Error('Midtrans QRIS status not found')
          save(id, result)
        })
      }
      return json(view(read(id)))
    },
  }
}

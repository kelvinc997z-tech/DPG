import {createHash,timingSafeEqual} from 'node:crypto'
import {isIP} from 'node:net'
import {decodeBase58,getBytes,isAddress,toBeHex} from 'ethers'
import {validKaspa} from '../kaspa.js'
import {visitor} from './visitor.js'
import {stealthEx,swapAmount,swapSpace} from './swap-providers.js'

const names = {tron:'TRON',ethereum:'Ethereum',bsc:'BNB Smart Chain',arbitrum:'Arbitrum'}
const code = /^[a-z0-9_-]{1,32}$/i
const id = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
export const swapRoute = new RegExp('^/api/swap/(?:estimate|config|quotes|orders(?:/(' + id + '))?)$')
const terminal = new Set(['finished','failed','refunded','expired'])
const hash = value => createHash('sha256').update(value).digest()

function validTimezone(value) {
  if (typeof value !== 'string' || value.length > 80) return false
  try { new Intl.DateTimeFormat('en',{timeZone:value}); return true }
  catch { return false }
}

function readRoutes(raw) {
  try {
    const config = JSON.parse(raw ?? '{}')
    return Object.entries(names).flatMap(([id,label]) => {
      const value = config[id]
      if (!value) return []
      const stealth = typeof value.stealthex === 'string' && code.test(value.stealthex) ? value.stealthex : null
      const space = typeof value.swapspace === 'string' && code.test(value.swapspace) &&
        typeof value.swapspaceKas === 'string' && code.test(value.swapspaceKas) ? value.swapspace : null
      return stealth || space ? [{id,label,stealthex:stealth,swapspace:space,swapspaceKas:space ? value.swapspaceKas : null}] : []
    })
  } catch { return [] }
}

export function validDepositAddress(network, address) {
  if (typeof address !== 'string') return false
  if (network !== 'tron') return /^0x[0-9a-f]{40}$/i.test(address) && isAddress(address) && !/^0x0{40}$/i.test(address)
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) return false
  try {
    const bytes = getBytes(toBeHex(decodeBase58(address),25))
    return bytes[0] === 65 && timingSafeEqual(bytes.slice(21),hash(hash(bytes.slice(0,21))).subarray(0,4))
  } catch { return false }
}

export function swapPilot(db, env, check, json, limit) {
  const routes = readRoutes(env.DRACKPAY_SWAP_ROUTES)
  const countries = new Set((env.DRACKPAY_SWAP_COUNTRIES || '').split(',').map(item => item.trim().toUpperCase()).filter(item => /^[A-Z]{2}$/.test(item)))
  const partners = new Set((env.SWAPSPACE_ALLOWED_PARTNERS || '').split(',').map(item => item.trim()).filter(item => code.test(item)))
  const services = {}
  if (env.STEALTHEX_API_KEY) services.stealthex = stealthEx(env.STEALTHEX_API_KEY)
  if (env.SWAPSPACE_API_KEY && partners.size) services.swapspace = swapSpace(env.SWAPSPACE_API_KEY,partners)
  const token = env.DRACKPAY_SWAP_PILOT_TOKEN ?? ''
  const enabled = token.length >= 32 && countries.size > 0
  const activeRoutes = routes.filter(route => Object.keys(services).some(service => route[service]))

  db.exec(`CREATE TABLE IF NOT EXISTS swap_pilot_quotes (
    id TEXT PRIMARY KEY, provider TEXT NOT NULL, data TEXT NOT NULL, expiry INTEGER NOT NULL,
    claimed INTEGER NOT NULL DEFAULT 0, providerId TEXT, result TEXT, updated INTEGER NOT NULL DEFAULT 0)`)
  const select = id => db.prepare('SELECT * FROM swap_pilot_quotes WHERE id=?').get(id)
  const save = (id,order) => db.prepare('UPDATE swap_pilot_quotes SET providerId=?,result=?,updated=? WHERE id=?')
    .run(order.id,JSON.stringify(order),Date.now(),id)
  const describe = row => {
    const q = JSON.parse(row.data)
    const value = {id:row.id,provider:row.provider,network:q.route.id,
      networkLabel:q.route.label,amount:q.amount,receive:q.receive,refund:q.refund,recipient:q.recipient,expiresAt:q.expiresAt}
    if (row.result) {
      const order = JSON.parse(row.result)
      const status = order.status === 'waiting' && Date.now() >= order.expiresAt ? 'expired' : order.status
      return {...value,status,expiresAt:order.expiresAt,
        deposit:status === 'waiting' ? order.deposit : null,payoutTx:order.payoutTx,warning:order.warning}
    }
    return {...value,status:row.claimed ? 'review_required' : 'quoted'}
  }
  const checking = new Map()
  const once = (id,fn) => {
    if (!checking.has(id)) checking.set(id,fn().finally(() => checking.delete(id)))
    return checking.get(id)
  }

  return async function handle(req, path, match, data, peer, merchant=null) {
    const client = visitor(peer)
    // No wallet data, persisted quote, provider rate ID or order rights on this endpoint.
    if (path === '/api/swap/estimate') {
      check(req.method === 'POST',405,'Method not allowed')
      limit('estimate:'+client,10)
      check(Object.keys(data).length === 1 && typeof data.amount === 'string',400,'Expected amount only')
      let amount
      try { amount = swapAmount(data.amount) } catch { check(false,400,'Invalid amount') }
      check(String(Number(amount)) === amount,400,'Unsupported precision')
      check(services.stealthex,503,'Estimates unavailable')
      limit('estimate:global',120)
      let estimate
      try { estimate = await services.stealthex.quote({amount,route:{stealthex:'bsc'}}) }
      catch { check(false,503,'Estimate unavailable') }
      check(estimate.expiresAt > Date.now(),503,'Expired estimate')
      return json({from:'USDT',network:'bsc',to:'KAS',destination:'kaspa-mainnet',
        amount,receive:estimate.receive,expiresAt:estimate.expiresAt})
    }
    const authorization = merchant ? '' : req.headers.get('Authorization') || ''
    limit('pilot:'+client,45)
    const digest = /^Bearer [a-f0-9]{64}$/.test(authorization) ? hash(authorization.slice(7)).toString('hex') : ''
    const invite = digest && db.prepare('SELECT id,country,expires FROM swap_invites WHERE digest=?').get(digest)
    const scope = merchant ? 'merchant' : invite ? invite.id : 'legacy'
    if (invite) check(invite.expires > Date.now(),401,'Pilot code expired')
    if (!merchant && !invite) {
      check(enabled,401,'Swap pilot access required')
      check(authorization.length <= 512 && timingSafeEqual(hash(authorization),hash('Bearer ' + token)),401,'Swap pilot access required')
    }
    const country = req.headers.get('CF-IPCountry')
    const eligible = invite ? invite.country === country && invite.expires > Date.now() &&
      (!countries.size || countries.has(country)) : countries.has(country)
    const available = (merchant || invite) ? (services.stealthex ? [{id:'bsc',label:names.bsc,stealthex:'bsc'}] : []) : activeRoutes
    const owns = row => {
      if(!row)return false
      const q=JSON.parse(row.data)
      return (q.scope ?? 'legacy')===scope && (q.merchant ?? null)===merchant
    }
    if (path === '/api/swap/config' && req.method === 'GET') {
      const recent=merchant?db.prepare(`SELECT id FROM swap_pilot_quotes WHERE claimed=1 AND
        json_extract(data,'$.merchant')=? AND json_extract(data,'$.scope')=? ORDER BY rowid DESC LIMIT 10`)
        .all(merchant,scope).map(r=>describe(select(r.id))).map(({id,amount,receive,status,provider})=>({id,amount,receive,status,provider})):undefined
      return json({eligible,...(merchant?{recent}:{}),routes:eligible ? available.map(({id,label}) => ({id,label})) : []})
    }
    if (path === '/api/swap/quotes' && req.method === 'POST') {
      check(eligible,403,'Swap is not available in this region')
      limit('swap-quote:'+client,6)
      const route = available.find(route => route.id === data.network)
      check(route,400,'Choose a supported USDT network')
      let amount
      try { amount = swapAmount(data.amount) } catch { check(false,400,'Enter a valid USDT amount') }
      check(String(Number(amount))===amount,400,'Unsupported precision')
      check(validKaspa(data.recipient),400,'Enter a Kaspa Mainnet address')
      check(validDepositAddress(route.id,data.refund),400,'Enter a refund address on the selected USDT network')
      const q = {route,amount,recipient:data.recipient,refund:data.refund}
      // Quotes expire, but keep attempts for uncertain orders and customer status.
      db.prepare('DELETE FROM swap_pilot_quotes WHERE claimed=0 AND expiry<?').run(Date.now())
      const quoted = await Promise.allSettled(Object.entries(services)
        .filter(([provider]) => route[provider])
        .map(async ([provider,service]) => {
          const estimate = await service.quote(q)
          check(estimate.expiresAt > Date.now(),503,'Quote expired')
          const id = crypto.randomUUID()
          db.prepare('INSERT INTO swap_pilot_quotes(id,provider,data,expiry) VALUES(?,?,?,?)')
            .run(id,provider,JSON.stringify({...q,...estimate,country,scope,merchant}),estimate.expiresAt)
          return describe(select(id))
        }))
      const offers = quoted.filter(result => result.status === 'fulfilled')
        .map(result => result.value).sort((a,b) => Number(b.receive) - Number(a.receive))
      check(offers.length,503,'No fixed-rate quotes available')
      return json({offers})
    }
    if (path === '/api/swap/orders' && req.method === 'POST') {
      check(eligible && isIP(peer),403,'Swap is not available in this region')
      limit('swap-create:'+client,4)
      const row = select(typeof data.quoteId === 'string' ? data.quoteId : '')
      check(owns(row),404,'Quote not found')
      if (row.result || row.claimed) return json(describe(row))
      const q = JSON.parse(row.data)
      check(q.country === country && services[row.provider] && row.expiry > Date.now(),409,'Quote expired or unavailable')
      check(data.accepted === true && Number.isInteger(data.timezoneOffset) &&
        data.timezoneOffset >= -840 && data.timezoneOffset <= 720 && validTimezone(data.timezone),400,'Confirm the quote and provider terms')
      // Partners document no idempotency key. Never repeat a creation after an ambiguous response.
      db.prepare('UPDATE swap_pilot_quotes SET claimed=1 WHERE id=?').run(row.id)
      try {
        const order = await services[row.provider].create(q,{
          ip:peer,timezoneOffset:data.timezoneOffset,timezone:data.timezone,
          agent:(req.headers.get('User-Agent') || '').slice(0,250),
          language:(req.headers.get('Accept-Language') || '').slice(0,120),
        })
        check(validDepositAddress(q.route.id,order.deposit),503,'Unverified deposit address')
        save(row.id,order)
      } catch { return json(describe(select(row.id)),202) }
      return json(describe(select(row.id)),201)
    }
    if (match[1] && req.method === 'GET') {
      limit('swap-status:'+client,30)
      const row = select(match[1])
      check(owns(row) && row.claimed,404,'Order not found')
      if (row.result && !terminal.has(JSON.parse(row.result).status) &&
          services[row.provider] && Date.now() - row.updated > 15_000) {
        await once(row.id,async () => {
          const order = await services[row.provider].status({...JSON.parse(row.data),providerId:row.providerId})
          check(order.id === row.providerId && order.deposit === JSON.parse(row.result).deposit,
            503,'Provider returned a different order')
          save(row.id,order)
        })
      }
      const status = describe(select(row.id))
      if (!eligible) status.deposit = null
      return json(status)
    }
    return json({error:'Method not allowed'},405)
  }
}

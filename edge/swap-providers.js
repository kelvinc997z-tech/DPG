const decimal = /^(?:0|[1-9]\d{0,7})(?:\.\d{1,8})?$/
const providerId = /^[a-z0-9_-]{1,160}$/i
const rateId = value => typeof value === 'string' && /^[!-~]{1,512}$/.test(value)
const statuses = new Set(['waiting','confirming','exchanging','sending','verifying','finished','failed','refunded','expired'])

export function swapAmount(value) {
  const amount = String(value ?? '')
  if (!decimal.test(amount) || Number(amount) <= 0) throw new Error('Invalid swap amount')
  const [units, fraction] = amount.split('.')
  return fraction?.replace(/0+$/, '') ? units + '.' + fraction.replace(/0+$/, '') : units
}

function api(origin, authorization, fetcher) {
  return async (path, data, headers = {}) => {
    const response = await fetcher(origin + path, {
      ...(data && {method:'POST',body:JSON.stringify(data)}),
      headers:{Authorization:authorization,Accept:'application/json',
        ...(data && {'Content-Type':'application/json'}),...headers},
      redirect:'manual',signal:AbortSignal.timeout(8500),
    })
    if (!response.ok) throw new Error('Liquidity provider unavailable')
    return response.json()
  }
}

function expiry(value) {
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) throw new Error('Missing expiry from provider')
  return timestamp
}

function order(id, status, deposit, receive, hash, expiresAt, warning = '') {
  if (!providerId.test(id ?? '') || !statuses.has(status) || (hash && !/^[0-9a-f]{64}$/i.test(hash))) {
    throw new Error('Invalid provider status')
  }
  return {id,status,deposit,receive,payoutTx:hash || null,expiresAt:expiry(expiresAt),warning:String(warning).slice(0,300)}
}

export function stealthEx(key, fetcher = fetch) {
  const call = api('https://api.stealthex.io','Bearer ' + key,fetcher)
  const request = q => ({
    route:{from:{symbol:'usdt',network:q.route.stealthex},to:{symbol:'kas',network:'mainnet'}},
    amount:Number(q.amount),estimation:'direct',rate:'fixed',
  })
  function validate(row, q) {
    const {deposit,withdrawal} = row
    if (deposit?.symbol !== 'usdt' || deposit.network !== q.route.stealthex ||
        withdrawal?.symbol !== 'kas' || withdrawal.network !== 'mainnet' ||
        row.rate !== 'fixed' || deposit.extra_id || withdrawal.address !== q.recipient ||
        row.refund_address?.toLowerCase() !== q.refund.toLowerCase() ||
        swapAmount(deposit.expected_amount) !== q.amount ||
        swapAmount(withdrawal.expected_amount) !== q.receive) {
      throw new Error('Provider result differs from the confirmed swap')
    }
    return order(row.id,row.status,deposit.address,q.receive,withdrawal.tx_hash,row.expires_at)
  }
  return {
    async quote(q) {
      const estimate = await call('/v4/rates/estimated-amount',request(q))
      if (!rateId(estimate.rate?.id)) throw new Error('No fixed quote')
      return {receive:swapAmount(estimate.estimated_amount),rateId:estimate.rate.id,expiresAt:expiry(estimate.rate.valid_until)}
    },
    async create(q, client) {
      return validate(await call('/v4/exchanges',{
        ...request(q),rate_id:q.rateId,address:q.recipient,refund_address:q.refund,
      },{'x-forwarded-for':client.ip,'x-sx-user-timezone-offset':String(client.timezoneOffset),
        'user-agent':client.agent,'accept-language':client.language}),q)
    },
    async status(q) {
      return validate(await call('/v4/exchanges/' + encodeURIComponent(q.providerId)),q)
    },
  }
}

export function swapSpace(key, approvedPartners, fetcher = fetch) {
  const call = api('https://api.swapspace.co', key, fetcher)
  const route = q => ({
    fromCurrency:'usdt',fromNetwork:q.route.swapspace,toCurrency:'kas',toNetwork:q.route.swapspaceKas,
  })
  const matches = (offer, q) => Object.entries(route(q)).every(([name,value]) => offer[name] === value)
  function validate(row, q) {
    const {from,to} = row
    if (row.type !== 'swap' || row.routingType !== 'public' || row.fixed !== true ||
        row.partner !== q.partner || from?.code !== 'usdt' || from.network !== q.route.swapspace ||
        to?.code !== 'kas' || to.network !== q.route.swapspaceKas || to.address !== q.recipient ||
        from.extraId || swapAmount(from.preciseAmount || from.amount) !== q.amount ||
        swapAmount(to.preciseAmount || to.amount) !== q.receive) {
      throw new Error('Provider result differs from the confirmed swap')
    }
    return order(row.id,row.status,from.address,q.receive,to.transactionHash,row.timestamps?.expiresAt,
      [row.warnings?.from,row.warnings?.to].filter(Boolean).join(' '))
  }
  return {
    async quote(q) {
      const search = new URLSearchParams({...route(q),amount:q.amount,direction:'direct',
        routingType:'public',fixed:'true',float:'false'})
      const offers = await call('/api/v2/amounts?' + search)
      for (const offer of offers) {
        if (!approvedPartners.has(offer.partner) || !matches(offer,q) ||
            !rateId(offer.id) || offer.fixed !== true || offer.direction !== 'direct' ||
            offer.routingType !== 'public' || swapAmount(offer.fromAmount) !== q.amount) continue
        return {receive:swapAmount(offer.toAmount),rateId:offer.id,partner:offer.partner,expiresAt:Date.now() + 60_000}
      }
      throw new Error('No fixed quote from an approved partner')
    },
    async create(q, client) {
      return validate(await call('/api/v2/exchange',{
        ...route(q),partner:q.partner,amount:q.amount,address:q.recipient,fixed:true,
        direction:'direct',routingType:'public',rateId:q.rateId,refund:q.refund,userIp:client.ip,
        userAgent:client.agent,userTimezone:client.timezone,userAcceptLanguage:client.language,
      }),q)
    },
    async status(q) {
      return validate(await call('/api/v2/exchange/' + encodeURIComponent(q.providerId)),q)
    },
  }
}

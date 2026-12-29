// The page's list names each pair the way the price stream does, such as BTC/USDT.
// The ticker address wants XBT for Bitcoin and no slash.
export const tickerUrl = symbol =>
  'https://api.kraken.com/0/public/Ticker?pair=' + symbol.replace(/^BTC\//,'XBT/').replace('/','')

export function readQuote(entry) {
  const bid = Number(entry?.b?.[0])
  const ask = Number(entry?.a?.[0])
  return Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask >= bid ? {bid, ask} : null
}

export function calculateMarket({bid, ask}, amount, annualRate, days, trades) {
  const midpoint = (bid + ask) / 2
  const principal = amount * midpoint
  const rate = annualRate / 100 * days / 365
  return {
    spread: (ask - bid) / midpoint,
    perTrade: principal * rate,
    volume: principal * trades,
    monthly: principal * trades * rate,
  }
}

if (typeof document !== 'undefined') {
  const form = document.getElementById('market-form')
  if (form) connectCalculator(form)
}

function connectCalculator(form) {
  const el = name => document.getElementById('market-' + name)
  const status = el('status')
  const book = new Map()
  let active = false, visible = false, socket, retry, timer, controller, frame, followed
  let delay = 2000, lastPacket = 0, lastPoll = 0
  const selected = () => form.elements.pair.value
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = null; render() })
  }

  function render() {
    const english = document.documentElement.lang === 'en'
    const locale = english ? 'en-US' : 'id-ID'
    const money = value => new Intl.NumberFormat(locale, {maximumFractionDigits: 6, minimumFractionDigits: 2}).format(value) + ' ' + selected().split('/')[1]
    const set = (key, content) => { el(key).textContent = content ?? '—' }
    const tick = book.get(selected())
    const age = tick ? Date.now() - tick.time : Infinity
    const quote = age < 30000 ? tick.quote : null
    set('bid', quote && money(quote.bid))
    set('ask', quote && money(quote.ask))
    const inputs = ['amount', 'annualRate', 'days', 'trades'].map(name => form.elements[name])
    const valid = quote && inputs.every(input => input.validity.valid && Number.isFinite(input.valueAsNumber))
    const values = valid ? calculateMarket(quote, ...inputs.map(input => input.valueAsNumber)) : null
    const spread = quote ? calculateMarket(quote, 0, 0, 0, 0).spread : null
    set('spread', spread === null ? null : new Intl.NumberFormat(locale, {style: 'percent', maximumFractionDigits: 4}).format(spread))
    set('per-trade', values && money(values.perTrade))
    set('volume', values && money(values.volume))
    set('monthly', values && money(values.monthly))

    const state = !quote ? (lastPoll && !controller ? 'missing' : 'loading')
      : age >= 15000 ? 'stale' : tick.source === 'ws' && socket?.readyState === 1 ? 'live' : 'poll'
    const labels = {
      loading:['Memuat harga…','Loading prices…'],
      missing:['Harga belum tersedia. Mencoba lagi…','Prices unavailable. Retrying…'],
      stale:['Harga terakhir · menyambungkan ulang','Last price · reconnecting'],
      live:['Harga langsung','Live prices'],
      poll:['Pembaruan otomatis','Automatic updates']
    }
    const label = labels[state][english ? 1 : 0]
    if (status.textContent !== label) status.textContent = label
    status.dataset.feed = state
    el('updated').textContent = quote ? new Date(tick.time).toLocaleTimeString(locale,{timeZoneName:'short'}) : ''
  }

  async function snapshot() {
    if (!active || controller) return
    const pair = selected()
    const request = controller = new AbortController()
    const started = lastPoll = Date.now()
    const timeout = setTimeout(() => request.abort(),8000)
    try {
      const response = await fetch(tickerUrl(pair),{signal:request.signal,cache:'no-store'})
      if (!response.ok) return
      const payload = await response.json()
      if (controller !== request || payload.error?.length) return
      const previous = book.get(pair)
      if (previous?.source === 'ws' && previous.time >= started - 10000) return
      // One pair was asked for. Its key can differ from the request, such as XDGUSDT for Dogecoin.
      const quote = readQuote(Object.values(payload.result ?? {})[0])
      if (quote) book.set(pair,{quote,time:Date.now(),source:'rest'})
    } catch {
      // Retain only recent prices while the connection recovers.
    } finally {
      clearTimeout(timeout)
      if (controller === request) { controller = null; schedule() }
    }
  }

  function reconnect() {
    if (!active || retry) return
    retry = setTimeout(() => { retry = null; connect() },delay)
    delay = Math.min(delay * 2,30000)
  }

  // Only the chosen pair is streamed, so a longer list costs a phone no extra data.
  function follow() {
    if (socket?.readyState !== 1 || followed === selected()) return
    const send = (method,symbol) => socket.send(JSON.stringify({method,params:{
      channel:'ticker',symbol:[symbol],event_trigger:'bbo',...(method === 'subscribe' && {snapshot:true})
    }}))
    if (followed) send('unsubscribe',followed)
    followed = selected()
    send('subscribe',followed)
  }

  function connect() {
    if (!active || socket || !window.WebSocket) return
    try { socket = new WebSocket('wss://ws.kraken.com/v2') }
    catch { reconnect(); return }
    const stream = socket
    lastPacket = Date.now()
    stream.onopen = () => {
      if (socket !== stream) return
      followed = null
      follow()
    }
    stream.onmessage = event => {
      if (socket !== stream) return
      let message
      try { message = JSON.parse(event.data) } catch { return }
      lastPacket = Date.now()
      if (message.channel !== 'ticker' || !Array.isArray(message.data)) return
      for (const item of message.data) {
        const pair = item?.symbol
        if (pair !== selected()) continue
        const quote = readQuote({a:[item.ask],b:[item.bid]})
        if (!quote) continue
        delay = 2000
        book.set(pair,{quote,time:lastPacket,source:'ws'})
        schedule()
      }
    }
    stream.onerror = () => stream.close()
    stream.onclose = () => {
      if (socket !== stream) return
      socket = null
      reconnect()
      schedule()
    }
  }

  function check() {
    const now = Date.now()
    if (socket && now - lastPacket > 15000) {
      const old = socket
      socket = null
      old.close()
      reconnect()
    }
    const tick = book.get(selected())
    if ((!tick || tick.source !== 'ws' || now - tick.time >= 10000) && now - lastPoll >= 5000) snapshot()
    schedule()
  }
  function setActive(next) {
    if (next === active) return
    active = next
    if (active) {
      lastPoll = 0
      delay = 2000
      connect()
      check()
      timer = setInterval(check,1000)
    } else {
      clearInterval(timer)
      clearTimeout(retry)
      retry = null
      controller?.abort()
      controller = null
      const old = socket
      socket = null
      old?.close()
      book.clear()
    }
  }
  const sync = () => setActive(visible && !document.hidden)
  form.addEventListener('submit',event => event.preventDefault())
  form.addEventListener('input',render)
  // Each pair starts with an amount that makes sense for it, until the visitor enters one.
  let edited = false
  form.elements.amount.addEventListener('input',() => { edited = true })
  form.elements.pair.addEventListener('change',() => {
    if (!edited) form.elements.amount.value = form.elements.pair.selectedOptions[0].dataset.amount
    controller?.abort()
    controller = null
    lastPoll = 0
    follow()
    check()
  })
  new MutationObserver(render).observe(document.documentElement,{attributes:true,attributeFilter:['lang']})
  document.addEventListener('visibilitychange',sync)
  window.addEventListener('pagehide',() => setActive(false))
  window.addEventListener('pageshow',sync)
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      visible = entries[entries.length-1].isIntersecting
      sync()
    },{rootMargin:'150px'}).observe(form)
  } else { visible = true; sync() }
}

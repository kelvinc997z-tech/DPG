const pairs = ['XBTUSDT', 'ETHUSDT', 'SOLUSDT']
const ticker = 'https://api.kraken.com/0/public/Ticker?pair=' + pairs.join(',')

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
  const refresh = el('refresh')
  const status = el('status')
  let book, updatedAt, state = 'idle'

  function render() {
    const english = document.documentElement.lang === 'en'
    const locale = english ? 'en-US' : 'id-ID'
    const money = value => new Intl.NumberFormat(locale, {maximumFractionDigits: 6, minimumFractionDigits: 2}).format(value) + ' USDT'
    const set = (key, content) => { el(key).textContent = content ?? '—' }
    const quote = book?.[form.elements.pair.value]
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

    const stamp = updatedAt?.toLocaleTimeString(locale, {timeZoneName: 'short'})
    status.textContent = state === 'loading' ? (english ? 'Loading prices…' : 'Memuat harga…')
      : state === 'error' ? (english ? 'Prices unavailable. Refresh to try again.' : 'Harga belum tersedia. Coba perbarui.')
      : stamp ? (english ? 'Retrieved at ' : 'Diambil pukul ') + stamp : ''
  }

  async function load() {
    refresh.disabled = true
    state = 'loading'
    render()
    try {
      const response = await fetch(ticker, {signal: AbortSignal.timeout(8000)})
      if (!response.ok) throw new Error('Ticker unavailable')
      const payload = await response.json()
      if (payload.error?.length) throw new Error('Ticker unavailable')
      book = Object.fromEntries(pairs.map(pair => [pair, readQuote(payload.result?.[pair])]))
      if (!pairs.every(pair => book[pair])) throw new Error('Incomplete quotes')
      updatedAt = new Date()
      state = 'ready'
    } catch {
      book = null
      updatedAt = null
      state = 'error'
    } finally {
      refresh.disabled = false
      render()
    }
  }
  form.addEventListener('submit', event => event.preventDefault())
  form.addEventListener('input', render)
  refresh.addEventListener('click', load)
  new MutationObserver(render).observe(document.documentElement, {attributes: true, attributeFilter: ['lang']})
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        if (state === 'idle') load()
      }
    }, {rootMargin: '150px'})
    observer.observe(form)
  } else load()
}

const el = id => document.getElementById(id)
const names = {stealthex:'StealthEX',swapspace:'SwapSpace'}
const terms = {stealthex:'https://stealthex.io/terms/',swapspace:'https://swapspace.co/terms'}
const statuses = {
  waiting:'Menunggu deposit USDT',confirming:'Menunggu konfirmasi jaringan',
  exchanging:'Sedang ditukar',sending:'KAS sedang dikirim',finished:'Pengiriman KAS dilaporkan selesai oleh penyedia',
  failed:'Order gagal',refunded:'Pengembalian dana dilaporkan oleh penyedia',
  verifying:'Sedang diperiksa penyedia',expired:'Order kedaluwarsa',
  review_required:'Pembuatan order belum bisa dipastikan. Simpan ID order dan hubungi dukungan DrackPay.',
}
let token, selected, orderId, timer, pending
const api = async (path, body) => {
  const response = await fetch('/api/swap/' + path,{
    headers:{...(token && {Authorization:'Bearer '+token}),...(body && {'Content-Type':'application/json'})},
    ...(body && {method:'POST',body:JSON.stringify(body)}),
  })
  if (!response.ok) throw new Error('Swap is unavailable')
  return response.json()
}
function report(text) { el('status').textContent = text }
async function run(button, fn, failure) {
  if (pending) return
  pending = true
  button.disabled = true
  try { await fn() } catch { report(failure) }
  finally { button.disabled = false; pending = false }
}
function showOrder(order) {
  orderId = order.id
  history.replaceState(null,'','#'+order.id)
  el('quote').hidden = true
  el('offers').hidden = true
  el('review').hidden = true
  el('order').hidden = false
  report(statuses[order.status] || 'Status penyedia belum tersedia.')
  const fields = {Order:order.id,Penyedia:names[order.provider],'Jaringan asal':order.networkLabel,
    'Jumlah USDT':order.amount,'KAS yang dikutip':order.receive,'Alamat tujuan KAS':order.recipient}
  if (order.deposit) {
    fields['Alamat deposit USDT'] = order.deposit
    fields['Batas waktu deposit'] = new Date(order.expiresAt).toLocaleString('id-ID')
  }
  if (order.payoutTx) fields['ID transaksi Kaspa'] = order.payoutTx
  if (order.warning) fields['Ketentuan deposit penyedia'] = order.warning
  el('details').replaceChildren(...Object.entries(fields).map(([label,value]) => {
    const row = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd')
    dt.textContent = label
    dd.textContent = value
    row.append(dt,dd)
    return row
  }))
  clearTimeout(timer)
  if (['waiting','confirming','exchanging','sending','verifying'].includes(order.status)) timer = setTimeout(refresh,20_000)
}
async function refresh() {
  clearTimeout(timer)
  await run(el('refresh'),async () => showOrder(await api('orders/'+orderId)),
    'Status terbaru belum dapat dimuat. Perbarui untuk mencoba lagi.')
}
el('access').onsubmit = event => {
  event.preventDefault()
  const form = event.currentTarget
  token = form.elements.code.value.trim()
  run(form.querySelector('button'),async () => {
    const config = await api('config')
    const match = location.hash.slice(1)
    if (/^[a-f\d-]{36}$/.test(match)) showOrder(await api('orders/'+match))
    else {
      if (!config.eligible || !config.routes.length) {
        report('Rute swap belum tersedia di wilayah ini.')
        return
      }
      el('quote').elements.network.replaceChildren(...config.routes.map(network => new Option(network.label,network.id)))
      el('quote').hidden = false
    }
    form.elements.code.value = ''
    form.hidden = true
  },'Pilot belum tersedia atau kode akses salah.')
}
el('quote').addEventListener('input', () => {
  selected = null
  el('review').hidden = true
  el('offers').hidden = true
})
el('quote').onsubmit = event => {
  event.preventDefault()
  const form = event.currentTarget
  el('review').hidden = true
  el('offers').hidden = true
  selected = null
  run(form.querySelector('button'),async () => {
    const data = Object.fromEntries(new FormData(form))
    const {offers} = await api('quotes',data)
    el('offers').replaceChildren(...offers.map(quote => {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = names[quote.provider] + ' · ' + quote.receive + ' KAS'
      button.onclick = () => {
        selected = quote
        el('review-details').textContent = quote.amount + ' USDT di ' + quote.networkLabel + ' → ' +
          quote.receive + ' KAS ke ' + quote.recipient +
          '. Alamat pengembalian USDT ' + quote.refund + '. Kuotasi berlaku hingga ' + new Date(quote.expiresAt).toLocaleTimeString('id-ID') + '.'
        el('provider-terms').href = terms[quote.provider]
        el('review').hidden = false
      }
      return button
    }))
    el('offers').hidden = false
    report('Pilih kuotasi penyedia.')
  },'Kuotasi tetap belum tersedia. Periksa jumlah, jaringan, dan kedua alamat.')
}
el('confirm').onclick = () => {
  if (!selected || Date.now() >= selected.expiresAt) {
    report('Kuotasi sudah kedaluwarsa. Ambil kuotasi baru.')
    return
  }
  const quoteId = selected.id
  // Retain the order link even if the browser loses the creation response.
  orderId = quoteId
  history.replaceState(null,'','#'+quoteId)
  run(el('confirm'),async () => showOrder(await api('orders',{
    quoteId,accepted:true,timezoneOffset:new Date().getTimezoneOffset(),
    timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,
  })), 'Order belum dapat dimuat. Jika koneksi terputus, buka kembali tautan ini untuk mengecek status.')
}
el('refresh').onclick = refresh

function openPilot() {
  clearTimeout(timer)
  el('calculator').hidden = true
  el('access').hidden = false
  report('')
}
el('pilot').onclick = openPilot
if (/^#[a-f0-9-]{36}$/.test(location.hash)) openPilot()
const amountInput = el('estimate').elements.amount
function clearEstimate() {
  clearTimeout(timer)
  el('receive').textContent = '—'
  report('')
}
amountInput.oninput = clearEstimate
el('estimate').onsubmit = event => {
  event.preventDefault()
  if (pending) return
  clearEstimate()
  const amount = amountInput.value.trim().replace(',', '.')
  if (!/^(0|[1-9]\d{0,7})(\.\d{1,8})?$/.test(amount) || Number(amount) <= 0) {
    report('Masukkan jumlah USDT yang valid.')
    return
  }
  run(el('estimate').querySelector('button'), async () => {
    amountInput.readOnly = el('pilot').disabled = true
    try {
      const result = await api('estimate',{amount})
      if (result.expiresAt <= Date.now()) throw Error()
      el('receive').textContent = '≈ ' + result.receive.replace('.',',') + ' KAS'
      report('Berlaku hingga ' + new Date(result.expiresAt).toLocaleTimeString('id-ID'))
      timer = setTimeout(() => {
        clearEstimate()
        report('Estimasi kedaluwarsa. Cek kembali untuk kurs terbaru.')
      },result.expiresAt-Date.now())
    } finally { amountInput.readOnly = el('pilot').disabled = false }
  },'Estimasi belum tersedia. Periksa jumlah USDT atau coba lagi nanti.')
}

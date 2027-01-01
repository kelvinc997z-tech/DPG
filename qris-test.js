// The QR contains a read-only URL. It cannot be used in a banking app.
const el = id => document.getElementById(id)
const merchant = location.hostname === 'merchant.drackpay.online'
const path = '/api/qris/test'
const valid = /^qt_[0-9a-f]{32}$/
const checkout = id => 'https://pay.drackpay.online/qris/test#' + id
const money = new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0})
const date = ms => new Date(ms).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short'})
const states = {
  test_pending:'Menunggu simulasi', test_success:'Simulasi berhasil', test_failed:'Simulasi gagal',
  test_cancelled:'Simulasi dibatalkan', test_expired:'Simulasi kedaluwarsa'
}
const form = el('start'), message = el('message')
let attempt, timer, selection, version = 0, historyVersion = 0, busy = false
let historyRows, historyTimer

async function api(url, data, key) {
  const response = await fetch(url, {
    method:data ? 'POST' : 'GET', cache:'no-store',
    headers:{...(data && {'Content-Type':'application/json'}),...(key && {'Idempotency-Key':key})},
    body:data && JSON.stringify(data)
  })
  if (response.status === 401 && merchant) el('signin').hidden = false
  if (!response.ok) throw Object.assign(new Error('Test unavailable'),{status:response.status})
  const result = await response.json()
  if (result.sandbox !== true || result.mode !== 'internal') throw Error('Unknown mode')
  return result
}
function validate(row, id) {
  if (!valid.test(row.id) || row.id !== id || row.sandbox !== true || row.mode !== 'internal' ||
      !Object.hasOwn(states,row.status) || row.currency !== 'IDR' || !Number.isSafeInteger(row.amount) ||
      (row.orderRef !== undefined && (typeof row.orderRef !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(row.orderRef))) ||
      row.checkout !== checkout(row.id)) throw Error('Invalid test')
  return row
}
function report(error) {
  message.textContent = ({
    400:'Periksa nominal dan nomor pesanan.', 401:'Sesi berakhir.', 404:'Tautan uji tidak ditemukan atau sudah lewat 24 jam.',
    409:'Status sudah berubah. Perbarui status untuk melihat hasilnya.', 423:'Akses toko dibekukan.',
    429:'Batas uji tercapai. Tunggu sebelum mencoba kembali.'
  })[error.status] || 'Belum bisa terhubung. Coba lagi dengan nominal yang sama.'
}
function controls(disabled) {
  busy = disabled
  el('actions').disabled = disabled
  el('refresh').disabled = el('another').disabled = disabled
  form.elements.orderRef.disabled = form.elements.amount.disabled = form.querySelector('button').disabled = disabled
}
function paint(row) {
  selection = row.id
  const pending = row.status === 'test_pending'
  form.hidden = true
  el('detail').hidden = false
  el('amount').textContent = money.format(row.amount)
  el('reference').textContent = row.id
  el('order-ref').hidden = !merchant || !row.orderRef
  el('order-ref').textContent = merchant && row.orderRef ? 'Pesanan ' + row.orderRef : ''
  el('state').textContent = states[row.status]
  el('time').textContent = pending ? 'Berlaku sampai ' + date(row.expires) : 'Diperbarui ' + date(row.updated)
  el('actions').hidden = !merchant || !pending
  el('another').hidden = el('links').hidden = !merchant
  if (merchant) {
    el('open-test').href = checkout(row.id)
    el('copy-test').textContent = 'Salin tautan'
    if (el('qr').dataset.id !== row.id) {
      el('qr').replaceChildren()
      if (pending && typeof qrcode === 'function' && typeof drawPaymentQR === 'function') {
        const figure = drawPaymentQR(checkout(row.id),'Pindai dengan kamera untuk melihat status uji')
        if (figure) el('qr').append(figure)
      }
      el('qr').dataset.id = row.id
    }
    if (!pending) el('qr').replaceChildren()
  }
  clearTimeout(timer)
  if (pending && !document.hidden) timer = setTimeout(() => read(row.id), 10000)
}
async function read(id, outcome) {
  if (busy || !valid.test(id)) return
  clearTimeout(timer)
  const stamp = ++version
  selection = id
  message.textContent = ''
  controls(true)
  try {
    const row = await api(path + '/' + id, outcome ? {outcome} : undefined)
    if (stamp !== version) return
    validate(row,id)
    const changed = el('state').textContent !== states[row.status]
    paint(row)
    if (merchant && changed) historyList()
  } catch (error) {
    if (stamp !== version) return
    el('detail').hidden = false
    el('amount').textContent = el('time').textContent = el('reference').textContent = ''
    el('state').textContent = 'Status uji belum tersedia'
    el('actions').hidden = el('links').hidden = el('order-ref').hidden = form.hidden = true
    el('another').hidden = !merchant
    el('qr').replaceChildren()
    delete el('qr').dataset.id
    report(error)
    if (error.status === 409) timer = setTimeout(() => read(id), 500)
  } finally {
    if (stamp === version) controls(false)
  }
}
function filteredOrders() {
  const query = el('order-search').value.trim().toLowerCase(), status = el('order-filter').value
  return historyRows.filter(row => (!status || row.status === status) &&
    (row.id.includes(query) || row.orderRef?.toLowerCase().includes(query)))
}
function renderHistory() {
  if (!historyRows) return
  const rows = filteredOrders(), total = rows.reduce((sum,row) => sum + row.amount,0)
  el('export-orders').disabled = !rows.length
  el('history-state').textContent = !historyRows.length ? 'Belum ada tagihan uji.'
    : !rows.length ? 'Tidak ada hasil yang cocok.'
    : rows.length + ' dari ' + historyRows.length + ' uji · Total nominal uji ' + money.format(total)
  el('orders').replaceChildren(...rows.map(row => {
    const li = document.createElement('li'), select = document.createElement('button')
    const time = document.createElement('small'), state = document.createElement('span')
    select.textContent = money.format(row.amount)
    select.setAttribute('aria-label','Buka ' + (row.orderRef || row.id) + ' · ' + select.textContent)
    select.onclick = async () => {
      if (busy) return
      await read(row.id)
      if (selection === row.id) el('detail').scrollIntoView({block:'start'})
    }
    time.textContent = (row.orderRef || row.id.slice(0,11)) + ' · ' + date(row.created)
    state.textContent = states[row.status]
    state.className = row.status
    li.append(select,time,state)
    return li
  }))
}
function exportHistory() {
  if (!historyRows) return
  const rows = filteredOrders()
  if (!rows.length) return
  // Only validated identifiers, amounts, simulation states and UTC timestamps.
  const iso = ms => new Date(ms).toISOString()
  const csv = [['test_id','order_ref','amount_idr','test_status','created_utc','updated_utc','expires_utc'],
    ...rows.map(r => [r.id,r.orderRef || '',r.amount,r.status,iso(r.created),iso(r.updated),iso(r.expires)])]
    .map(row => row.map(v => '"' + String(v).replaceAll('"','""') + '"').join(',')).join('\r\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(['\uFEFF',csv,'\r\n'],{type:'text/csv;charset=utf-8'}))
  link.download = 'drackpay-simulasi-qris-' + iso(Date.now()).slice(0,10) + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href),30000)
}
async function historyList() {
  clearTimeout(historyTimer)
  const stamp = ++historyVersion
  el('reload-orders').disabled = true
  try {
    const {orders} = await api(path + '?limit=100')
    if (stamp !== historyVersion) return
    const rows = orders.map(row => validate(row,row.id))
    // Keep focus on an existing row across background refreshes.
    if (JSON.stringify(rows) !== JSON.stringify(historyRows)) {
      historyRows = rows
      renderHistory()
    }
    if (!document.hidden && rows.some(row => row.status === 'test_pending'))
      historyTimer = setTimeout(historyList,15000)
  } catch {
    if (stamp !== historyVersion) return
    historyRows = undefined
    el('orders').replaceChildren()
    el('export-orders').disabled = true
    el('history-state').textContent = 'Riwayat belum tersedia. Muat ulang untuk mencoba lagi.'
  } finally {
    if (stamp === historyVersion) el('reload-orders').disabled = false
  }
}
el('refresh').onclick = () => read(selection)
document.addEventListener('visibilitychange', () => {
  clearTimeout(timer)
  clearTimeout(historyTimer)
  if (!document.hidden && selection) read(selection)
  if (!document.hidden && merchant) historyList()
})
if (merchant) {
  form.hidden = el('home').hidden = el('provider').hidden = el('history').hidden = false
  message.textContent = ''
  el('order-search').oninput = el('order-filter').onchange = renderHistory
  el('export-orders').onclick = exportHistory
  el('reload-orders').onclick = historyList
  historyList()
  fetch('/api/methods',{cache:'no-store'}).then(async response => {
    if (!response.ok) throw Error('Unavailable')
    const enabled = (await response.json()).qrisSandbox === true
    el('midtrans').hidden = !enabled
    el('availability').textContent = enabled
      ? 'Toko ini bisa menguji respons penyedia dengan simulator resmi Midtrans.'
      : 'Akses Midtrans Sandbox belum aktif untuk toko ini. Simulasi internal tetap tersedia.'
  }).catch(() => { el('availability').textContent = 'Akses Midtrans belum dapat diperiksa.' })
  form.onsubmit = async event => {
    event.preventDefault()
    if (busy) return
    const amount = form.elements.amount.valueAsNumber
    const orderRef = form.elements.orderRef.value || undefined
    if (!attempt || amount !== attempt.amount || orderRef !== attempt.orderRef)
      attempt = {amount,orderRef,key:crypto.randomUUID()}
    controls(true)
    message.textContent = 'Membuat tagihan uji…'
    try {
      const row = await api(path,{amount,orderRef},attempt.key)
      validate(row,row.id)
      if (row.amount !== amount || row.orderRef !== orderRef) throw Error('Invalid order')
      message.textContent = ''
      attempt = null
      form.elements.orderRef.value = ''
      paint(row)
      historyList()
    } catch (error) {
      if (error.status === 409) message.textContent = 'Nomor pesanan sudah dipakai. Cari di riwayat atau gunakan nomor baru.'
      else report(error)
    }
    finally { controls(false) }
  }
  for (const button of el('actions').querySelectorAll('button')) {
    button.onclick = () => read(selection,button.dataset.outcome)
  }
  el('copy-test').onclick = async () => {
    try {
      await navigator.clipboard.writeText(checkout(selection))
      el('copy-test').textContent = 'Tersalin'
    } catch { message.textContent = 'Tekan lama tautan untuk menyalinnya.' }
  }
  el('another').onclick = () => {
    clearTimeout(timer)
    selection = null
    el('detail').hidden = true
    message.textContent = ''
    form.hidden = false
    form.elements.amount.focus()
  }
} else {
  addEventListener('hashchange', () => location.reload())
  const id = location.hash.slice(1)
  if (valid.test(id)) read(id)
  else message.textContent = 'Tautan uji tidak valid.'
}

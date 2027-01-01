const get = id => document.getElementById(id)
const output = get('result')
const form = get('create-qris')
const validId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
async function api(path, init) {
  const response = await fetch(path, init)
  if (!response.ok) throw new Error('QRIS API unavailable')
  return response.json()
}
const labels = {
  pending: 'Menunggu pembayaran',
  paid: 'Lunas di sandbox',
  failed: 'Pembayaran gagal',
  expired: 'Tagihan kedaluwarsa',
  cancelled: 'Tagihan dibatalkan',
  refunded: 'Pembayaran dikembalikan',
  partially_refunded: 'Sebagian pembayaran dikembalikan',
}
const rupiah = new Intl.NumberFormat('id-ID', {style:'currency',currency:'IDR',maximumFractionDigits:0})
if (form) {
  const orders = get('orders'), summary = get('history-state'), reload = get('reload-orders')
  let timer, sequence = 0
  async function history() {
    clearTimeout(timer)
    const current = ++sequence
    reload.disabled = true
    try {
      const result = await api('/api/qris')
      if (current !== sequence) return
      if (!result.sandbox || !Array.isArray(result.orders)) throw new Error('Invalid history')
      orders.replaceChildren(...result.orders.map(item => {
        if (!validId.test(item.id) || !Object.hasOwn(labels,item.status)) throw new Error('Invalid order')
        const li = document.createElement('li')
        const anchor = document.createElement('a')
        anchor.href = 'https://pay.drackpay.online/qris#' + item.id
        anchor.target = '_blank'
        anchor.rel = 'noopener noreferrer'
        anchor.textContent = rupiah.format(item.amount) + ' ↗'
        const info = document.createElement('small')
        info.textContent = '#' + item.id.slice(0,8) + ' · ' +
          new Date(item.created || item.updated).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short'})
        const badge = document.createElement('span')
        badge.className = item.status
        badge.textContent = labels[item.status]
        li.append(anchor, info, badge)
        if (item.status === 'pending') {
          const tools = document.createElement('div')
          tools.className = 'simulator-tools'
          const copy = document.createElement('button')
          copy.type = 'button'
          copy.textContent = 'Salin URL gambar QR'
          copy.onclick = async () => {
            copy.disabled = true
            try {
              const result = await api('/api/qris/' + item.id + '/simulator')
              if (result.sandbox !== true || !/^https:\/\/api\.sandbox\.midtrans\.com\/v2\/qris\/[a-f0-9-]{36}\/qr-code$/i.test(result.imageUrl))
                throw Error('Invalid sandbox URL')
              try {
                await navigator.clipboard.writeText(result.imageUrl)
                copy.textContent = 'URL tersalin'
              } catch {
                const field = document.createElement('input')
                field.readOnly = true
                field.setAttribute('aria-label','URL gambar untuk simulator')
                field.value = result.imageUrl
                copy.replaceWith(field)
                field.select()
              }
            } catch {
              copy.textContent = 'Muat ulang riwayat'
            } finally { copy.disabled = false }
          }
          const simulator = document.createElement('a')
          simulator.href = 'https://simulator.sandbox.midtrans.com/v2/qris/index'
          simulator.target = '_blank'
          simulator.rel = 'noopener noreferrer'
          simulator.textContent = 'Simulator Midtrans ↗'
          tools.append(copy,simulator)
          li.append(tools)
        }
        return li
      }))
      summary.textContent = result.orders.length ? 'Hingga 50 tagihan terakhir. Pilih nominal untuk membuka checkout.' : 'Belum ada tagihan.'
      if (result.orders.some(item => item.status === 'pending') && !document.hidden) timer = setTimeout(history, 30_000)
    } catch {
      if (current === sequence) summary.textContent = 'Riwayat belum dapat diperbarui. Coba muat ulang.'
    } finally {
      if (current === sequence) reload.disabled = false
    }
  }
  reload.addEventListener('click',history)
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(timer); else history() })
  history()
  const submit = form.querySelector('button')
  const link = get('checkout-link')
  let attempt
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const amount = form.elements.amount.valueAsNumber
    if (!attempt || amount !== attempt.amount) attempt = {amount, id: crypto.randomUUID()}
    submit.disabled = true
    link.hidden = true
    output.textContent = 'Membuat tagihan…'
    try {
      const invoice = await api('/api/qris', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'Idempotency-Key': attempt.id},
        body: JSON.stringify({amount}),
      })
      if (!invoice.sandbox || !validId.test(invoice.id)) throw new Error('Invalid checkout')
      link.href = 'https://pay.drackpay.online/qris#' + invoice.id
      link.hidden = false
      output.textContent = 'Tagihan siap.'
      attempt = null
      form.reset()
      history()
    } catch {
      output.textContent = 'Tagihan belum dapat dibuat. Coba lagi dengan nominal yang sama.'
    } finally {
      submit.disabled = false
    }
  })
} else {
  const id = location.hash.slice(1)
  const image = get('qr-image')
  const refresh = get('refresh')
  let timer
  async function load() {
    clearTimeout(timer)
    if (!validId.test(id)) {
      output.textContent = 'Tautan tagihan QRIS Sandbox tidak valid.'
      refresh.disabled = true
      return
    }
    refresh.disabled = true
    try {
      const invoice = await api('/api/qris/' + id)
      if (!invoice.sandbox || invoice.id !== id || !Object.hasOwn(labels, invoice.status)) throw new Error('Invalid invoice')
      get('amount').textContent = rupiah.format(invoice.amount)
      output.textContent = labels[invoice.status]
      if(invoice.purchase){
        const {units,address,step}=invoice.purchase
        const digits=units.padStart(9,'0')
        get('quote').hidden=false
        get('quantity').textContent=digits.slice(0,-8)+(','+digits.slice(-8)).replace(/,?0+$/,'')+' KAS'
        get('address').textContent=address
        if(invoice.status==='paid'){
          output.textContent={review:'Menunggu verifikasi admin',reviewed:'Pembayaran terverifikasi',simulated:'Simulasi selesai. Tidak ada KAS yang dikirim.'}[step]
          if(step!=='simulated')timer=setTimeout(load,15000)
        }
      }
      get('simulator').hidden = image.hidden = invoice.status !== 'pending'
      if (invoice.status === 'pending') {
        if (!image.hasAttribute('src')) image.src = '/api/qris/' + id + '/image'
        timer = setTimeout(load, 15_000)
      }
    } catch {
      get('simulator').hidden = image.hidden = true
      output.textContent = 'Status terbaru belum tersedia. Perbarui status untuk mencoba lagi.'
    } finally {
      refresh.disabled = false
    }
  }
  image.addEventListener('error', () => {
    image.removeAttribute('src')
    get('simulator').hidden = image.hidden = true
    output.textContent = 'Kode QR belum tersedia. Perbarui status untuk mencoba lagi.'
  })
  refresh.addEventListener('click', load)
  load()
}

const get = id => document.getElementById(id)
const output = get('result')
const form = get('create-qris')
const validId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
async function api(path, init) {
  const response = await fetch(path, init)
  if (!response.ok) throw new Error('QRIS API unavailable')
  return response.json()
}
if (form) {
  const submit = form.querySelector('button')
  const link = get('checkout-link')
  let attempt
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const amount = form.elements.amount.valueAsNumber
    if (!attempt || amount !== attempt.amount) attempt = {amount, id: crypto.randomUUID()}
    submit.disabled = true
    link.hidden = true
    output.textContent = 'Membuat tagihan uji…'
    try {
      const invoice = await api('/api/qris', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'Idempotency-Key': attempt.id},
        body: JSON.stringify({amount}),
      })
      if (!invoice.sandbox || !validId.test(invoice.id)) throw new Error('Invalid checkout')
      link.href = 'https://pay.drackpay.online/qris#' + invoice.id
      link.hidden = false
      output.textContent = 'Tagihan uji siap.'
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
  const labels = {
    pending: 'Menunggu pembayaran uji',
    paid: 'Lunas di sandbox',
    failed: 'Pembayaran uji gagal',
    expired: 'Tagihan uji kedaluwarsa',
    cancelled: 'Tagihan uji dibatalkan',
    refunded: 'Pembayaran uji dikembalikan',
    partially_refunded: 'Sebagian pembayaran uji dikembalikan',
  }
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
      get('amount').textContent = new Intl.NumberFormat('id-ID', {style: 'currency', currency: 'IDR', maximumFractionDigits: 0}).format(invoice.amount)
      output.textContent = labels[invoice.status]
      if(invoice.purchase){
        const {units,address,step}=invoice.purchase
        const digits=units.padStart(9,'0')
        get('quote').hidden=false
        get('quote').style.overflowWrap='anywhere'
        get('quote').textContent='Beli '+digits.slice(0,-8)+(','+digits.slice(-8)).replace(/,?0+$/,'')+' KAS · Dompet pembeli '+address
        if(invoice.status==='paid'){
          output.textContent={review:'Menunggu verifikasi admin',reviewed:'Pembayaran uji terverifikasi',simulated:'Simulasi selesai. Tidak ada KAS yang dikirim.'}[step]
          if(step!=='simulated')timer=setTimeout(load,15000)
        }
      }
      image.hidden = invoice.status !== 'pending'
      if (invoice.status === 'pending') {
        if (!image.hasAttribute('src')) image.src = '/api/qris/' + id + '/image'
        timer = setTimeout(load, 15_000)
      }
    } catch {
      image.hidden = true
      output.textContent = 'Status terbaru belum tersedia. Perbarui status untuk mencoba lagi.'
    } finally {
      refresh.disabled = false
    }
  }
  image.addEventListener('error', () => {
    image.removeAttribute('src')
    image.hidden = true
    output.textContent = 'Kode QR uji belum tersedia. Perbarui status untuk mencoba lagi.'
  })
  refresh.addEventListener('click', load)
  load()
}

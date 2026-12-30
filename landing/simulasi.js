// A browser-only walk through the real flow. It calls no server, and its address, QR code and
// transaction IDs can't receive money. The rules follow kaspa.js, bsc.js and the dashboard.
const assets = {
  KAS:{digits:8,whole:4,required:1200,columns:60,time:6000,network:'Kaspa · Mainnet',
    address:['kaspa:simulasi-bukan-alamat','kaspa:demo-not-an-address']},
  USDT:{digits:18,whole:6,required:15,columns:15,time:4500,network:'BNB Smart Chain · BEP-20',
    address:['0x-simulasi-bukan-alamat','0x-demo-not-an-address']},
}

// Returns the amount in the asset's smallest unit, or null. Same reading as the dashboard form.
export function readUnits(text, token, whole = assets[token].whole) {
  const {digits} = assets[token]
  const match = text.trim().match(/^(\d+)(?:[.,](\d+))?$/)
  if (!match) return null
  const units = match[1].replace(/^0+(?=\d)/,'')
  const fraction = match[2] ?? ''
  if (units.length > whole || fraction.length > digits) return null
  const value = BigInt(units + fraction.padEnd(digits,'0'))
  return value > 0n ? value : null
}

export function showUnits(value, token, english, grouped = true) {
  const {digits} = assets[token]
  const text = String(value).padStart(digits + 1,'0')
  const fraction = text.slice(-digits).replace(/0+$/,'')
  const units = BigInt(text.slice(0,-digits))
  return (grouped ? units.toLocaleString(english ? 'en-US' : 'id-ID') : String(units)) +
    (fraction ? (english ? '.' : ',') + fraction : '')
}

// The price plus 0.0001 to 0.0099, an amount no other order here has. See match.js.
export function markUnits(price, token, used) {
  const step = 10n ** BigInt(assets[token].digits - 4)
  const free = Array.from({length:99},(_,i) => price + BigInt(i + 1) * step).filter(units => !used.includes(units))
  return free[Math.floor(Math.random() * free.length)] ?? price + step
}

if (typeof document !== 'undefined' && document.getElementById('sim-create')) start()

function start() {
  const el = id => document.getElementById('sim-' + id)
  const english = () => document.documentElement.lang === 'en'
  const t = (id, en) => english() ? en : id
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const create = el('create'), pay = el('pay'), canvas = el('dots')
  const field = name => create.elements[name]
  const money = (units, token) => showUnits(units,token,english()) + ' ' + token
  const count = n => n.toLocaleString(english() ? 'en-US' : 'id-ID')
  const orders = []
  let order, frame, problem

  for (const part of [create,el('checkout'),el('board'),document.querySelector('.sim-note')]) part.hidden = false

  // Moves on to the next panel. Phones stack the panels, so bring it into view there.
  function reach(panel) {
    panel.focus({preventScroll:true})
    const box = panel.closest('article').getBoundingClientRect()
    if (box.bottom > innerHeight || box.top < 0) {
      panel.scrollIntoView({behavior:still.matches ? 'auto' : 'smooth',block:innerWidth > 1000 ? 'nearest' : 'center'})
    }
  }

  function dots() {
    if (!order || el('progress').hidden) return
    const {required,columns} = assets[order.token]
    const rows = required / columns
    const width = canvas.clientWidth, pitch = width / columns
    const height = rows === 1 ? 34 : pitch * rows
    const scale = Math.min(devicePixelRatio,2)
    canvas.style.height = height + 'px'
    canvas.width = width * scale
    canvas.height = height * scale
    const ctx = canvas.getContext('2d')
    ctx.scale(scale,scale)
    const style = getComputedStyle(canvas)
    for (let i = 0; i < required; i++) {
      const x = Math.floor(i / rows) * pitch, y = i % rows * pitch
      ctx.fillStyle = i < order.confirmations ? style.color : style.getPropertyValue('--off')
      if (rows === 1) ctx.fillRect(x + 2,0,pitch - 4,height)
      else {
        ctx.beginPath()
        ctx.arc(x + pitch / 2,y + pitch / 2,pitch * .32,0,Math.PI * 2)
        ctx.fill()
      }
    }
  }

  const label = item => item.state === 'paid' ? t('Lunas','Paid')
    : item.state === 'confirming' && item.token === 'KAS' ? t('Menunggu konfirmasi','Confirming')
    : t('Belum dibayar','Awaiting payment')

  function rows() {
    el('none').hidden = orders.length > 0
    el('rows').replaceChildren(...orders.slice(0,3).map(item => {
      const row = document.createElement('li')
      const add = (tag, text) => row.appendChild(document.createElement(tag)).textContent = text
      add('strong',item.ref)
      add('span',money(item.units,item.token))
      add('b',label(item))
      row.dataset.state = item.state
      return row
    }))
  }

  function progress() {
    const {required} = assets[order.token]
    canvas.setAttribute('aria-valuemax',required)
    canvas.setAttribute('aria-valuenow',order.confirmations)
    el('count').textContent = count(order.confirmations) + ' / ' + count(required) + t(' konfirmasi',' confirmations')
    dots()
  }

  function render() {
    const words = {
      ref:['Isi nomor pesanan dengan huruf, angka, titik, atau tanda hubung.','Use letters, numbers, dots or hyphens in the order number.'],
      used:['Nomor pesanan sudah dipakai. Isi nomor lain.','This order number is already used. Enter another one.'],
      KAS:['Isi nominal di atas 0 dan di bawah 10.000 KAS, hingga 8 desimal.','Enter more than 0 and less than 10,000 KAS, with up to 8 decimals.'],
      USDT:['Isi nominal di atas 0 dan di bawah 1.000.000 USDT.','Enter more than 0 and less than 1,000,000 USDT.'],
    }
    el('create-error').textContent = problem ? t(...words[problem]) : ''
    rows()
    el('wait').hidden = !!order
    pay.hidden = !order
    el('progress').hidden = !order || !['confirming','paid'].includes(order.state)
    el('after').hidden = order?.state !== 'paid'
    el('result').textContent = ''
    if (!order) return
    const {token,state} = order, asset = assets[token]
    const sent = pay.elements.sent, next = el('next')
    el('due').textContent = money(order.units,token)
    el('network').textContent = asset.network
    el('ref').textContent = order.ref
    el('address').textContent = t(...asset.address)
    sent.readOnly = state !== 'open'
    sent.setAttribute('aria-invalid',String(!!order.invalid))
    next.hidden = ['confirming','paid'].includes(state)
    next.textContent = state === 'open' ? t('Kirim dari dompet simulasi','Send from the simulated wallet')
      : t('Ulangi dengan jumlah tepat','Start over with the exact amount')
    el('hint').dataset.state = state
    el('hint').textContent = state === 'open'
      ? order.invalid ? t(...words[token]) : t('Harga ','Price ') + money(order.price,token) + t(' ditambah penanda pesanan ',' plus an order marker of ') + money(order.units - order.price,token) + t('. Ubah jumlahnya untuk melihat apa yang terjadi jika pelanggan salah kirim.','. Change the amount to see what happens when a customer sends the wrong sum.')
      : state === 'wrong'
        ? t('Nominal berbeda. Tagihan ','The amount differs. The invoice is ') + money(order.units,token) + t(', yang dikirim ',' and the customer sent ') + money(order.sent,token) + '.'
        : 'TX ID: ' + order.tx + (state === 'paid' ? t('. Tagihan lunas, jangan kirim ulang.','. Invoice paid, do not send again.') : '')
    const gap = state === 'wrong' ? order.units - order.sent : 0n, slip = 10n ** BigInt(asset.digits - 2)
    if (state === 'wrong') el('result').textContent = gap < slip && gap > -slip
      ? t('Pesanan tetap belum dibayar. Karena hanya angka penandanya yang berbeda, transfer ini muncul di dasbor untuk dicocokkan toko.','The order stays unpaid. Only the marker digits differ, so this transfer appears in the dashboard for the store to match.')
      : t('Pesanan tetap belum dibayar. Pada transfer sungguhan, dana tidak bisa ditarik kembali dan pelanggan perlu menghubungi toko.','The order stays unpaid. A real transfer cannot be reversed, so the customer would need to contact the store.')
    if (state === 'confirming') el('result').textContent = token === 'KAS'
      ? t('Terdeteksi otomatis. Simulasi ini dipercepat. Di jaringan Kaspa, konfirmasinya perlu sekitar dua menit.','Detected automatically. This simulation is sped up. On the Kaspa network, confirmation takes about two minutes.')
      : t('Terdeteksi otomatis. Simulasi ini dipercepat. Status berubah setelah 15 konfirmasi.','Detected automatically. This simulation is sped up. The status changes after 15 confirmations.')
    if (state === 'paid') el('result').textContent = t('Nominal dan alamat cocok. Pesanan ','Amount and address match. Order ') + order.ref + t(' lunas.',' is paid.')
    if (!el('progress').hidden) progress()
  }

  function confirm() {
    const running = order, {required,time} = assets[order.token]
    const begin = performance.now()
    const tick = now => {
      if (order !== running) return
      const share = Math.min(1,Math.max(0,(now - begin) / time))
      const reached = Math.floor((still.matches ? Math.floor(share * 4) / 4 : share) * required)
      if (reached !== order.confirmations) { order.confirmations = reached; progress() }
      if (reached < required) { frame = requestAnimationFrame(tick); return }
      order.state = 'paid'
      render()
    }
    frame = requestAnimationFrame(tick)
  }

  create.addEventListener('change',event => {
    if (event.target.name === 'token') field('amount').value = field('token').value === 'KAS' ? '250' : '25'
  })
  create.addEventListener('input',() => {
    if (!problem) return
    problem = null
    el('create-error').textContent = ''
    for (const name of ['ref','amount']) field(name).removeAttribute('aria-invalid')
  })
  create.addEventListener('submit',event => {
    event.preventDefault()
    const token = field('token').value, ref = field('ref').value.trim()
    const price = readUnits(field('amount').value,token)
    problem = !/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(ref) ? 'ref'
      : orders.some(item => item.ref === ref) ? 'used' : price === null ? token : null
    if (problem) {
      const input = field(problem === token ? 'amount' : 'ref')
      input.setAttribute('aria-invalid','true')
      input.focus()
      el('create-error').textContent = ''
      render()
      return
    }
    cancelAnimationFrame(frame)
    // An order left halfway stays unpaid in the list. One that matched only had confirmations to go.
    if (order) order.state = ['confirming','paid'].includes(order.state) ? 'paid' : 'open'
    const units = markUnits(price,token,orders.filter(item => item.token === token).map(item => item.units))
    order = {ref,token,price,units,state:'open',confirmations:0}
    orders.unshift(order)
    pay.elements.sent.value = showUnits(units,token,english(),false)
    field('ref').value = 'ORD-' + (2481 + orders.length)
    render()
    reach(el('checkout'))
  })

  pay.addEventListener('input',() => {
    if (order.invalid) { order.invalid = false; render() }
  })
  pay.addEventListener('submit',event => {
    event.preventDefault()
    if (order.state === 'open') {
      order.sent = readUnits(pay.elements.sent.value,order.token,assets[order.token].whole + 1)
      order.invalid = order.sent === null
      if (order.invalid) {
        render()
        pay.elements.sent.focus()
        return
      }
      const match = order.sent === order.units
      order.tx = 'simulasi-' + Math.random().toString(16).slice(2,10)
      order.state = match ? 'confirming' : 'wrong'
      render()
      if (match) { reach(el('board')); confirm() }
    } else if (order.state === 'wrong') {
      order.state = 'open'
      pay.elements.sent.value = showUnits(order.units,order.token,english(),false)
      render()
    }
  })
  el('again').addEventListener('click',() => {
    reach(create)
    field('amount').focus({preventScroll:true})
    field('amount').select()
  })
  new ResizeObserver(dots).observe(canvas)
  new MutationObserver(render).observe(document.documentElement,{attributes:true,attributeFilter:['lang']})
  render()
}

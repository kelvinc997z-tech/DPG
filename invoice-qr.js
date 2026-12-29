// Encode the canonical checkout link locally. Never send invoice IDs to QR services.
function invoiceQR(invoice, origin, english) {
  if (origin !== 'https://pay.drackpay.online' || invoice.status !== 'pending' ||
      !/^0x[a-f0-9]{64}$/.test(invoice.id) ||
      !((invoice.token === 'KAS' && invoice.chain === 'kaspa-mainnet') ||
        (invoice.token === 'USDT' && invoice.chain === '0x38')) ||
      typeof qrcode !== 'function') return null
  return drawQR(origin + '/checkout#' + invoice.id, english ? 'Scan with DRACK Wallet or your camera' : 'Pindai dengan DRACK Wallet atau kamera')
}
// What a payer's wallet scans. KAS carries the address and the exact amount. USDT carries the
// address alone: the standard link for a token starts with the token contract, and a wallet that
// does not know the format could send the money there.
function paymentQR(invoice, english) {
  if (typeof qrcode !== 'function' || invoice.status !== 'pending') return null
  if (invoice.token !== 'KAS') return drawQR(invoice.recipient, english ? 'Address only. Enter the exact amount yourself.' : 'Berisi alamat saja. Isi sendiri nominal yang persis.')
  const units = invoice.units.padStart(9, '0'), fraction = units.slice(-8).replace(/0+$/, '')
  return drawQR(invoice.recipient + '?amount=' + units.slice(0, -8) + (fraction ? '.' + fraction : ''),
    english ? 'Holds the address and the exact amount' : 'Berisi alamat dan nominal yang persis')
}
function drawQR(text, label) {
  const qr = qrcode(0, 'M')
  qr.addData(text, 'Byte')
  qr.make()
  const count = qr.getModuleCount(), unit = 6
  const figure = document.createElement('figure')
  figure.style.cssText = 'text-align:center;margin:16px auto;max-width:100%'
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = (count + 8) * unit
  canvas.style.cssText = 'display:block;width:216px;max-width:100%;height:auto;margin:0 auto 8px;border-radius:10px'
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = 'white'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle = 'black'
  for (let y=0;y<count;y++) for (let x=0;x<count;x++) {
    if (qr.isDark(y,x)) ctx.fillRect((x+4)*unit,(y+4)*unit,unit,unit)
  }
  const caption = document.createElement('figcaption')
  caption.textContent = label
  caption.style.fontSize = '13px'
  figure.append(canvas,caption)
  return figure
}

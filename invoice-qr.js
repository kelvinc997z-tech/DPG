// Encode the canonical checkout link locally. Never send invoice IDs to QR services.
function invoiceQR(invoice, origin, english) {
  if (origin !== 'https://pay.drackpay.online' || invoice.status !== 'pending' ||
      !/^0x[a-f0-9]{64}$/.test(invoice.id) ||
      !((invoice.token === 'KAS' && invoice.chain === 'kaspa-mainnet') ||
        (invoice.token === 'USDT' && invoice.chain === '0x38')) ||
      typeof qrcode !== 'function') return null
  const qr = qrcode(0, 'M')
  qr.addData(origin + '/checkout#' + invoice.id, 'Byte')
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
  caption.textContent = english ? 'Scan with DRACK Wallet or your camera' : 'Pindai dengan DRACK Wallet atau kamera'
  caption.style.fontSize = '13px'
  figure.append(canvas,caption)
  return figure
}

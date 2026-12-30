// Encode the canonical checkout link locally. Never send invoice IDs to QR services.
function invoiceQR(invoice, origin, english) {
  if (origin !== 'https://pay.drackpay.online' || invoice.status !== 'pending' ||
      !/^0x[a-f0-9]{64}$/.test(invoice.id) ||
      !((invoice.token === 'KAS' && invoice.chain === 'kaspa-mainnet') ||
        (invoice.token === 'USDT' && invoice.chain === '0x38')) ||
      typeof qrcode !== 'function') return null
  return drawPaymentQR(origin + (invoice.paymentTag?'/checkout/v2#':'/checkout#') + invoice.id, invoice.paymentTag?'DRACK Wallet':english ? 'Scan with DRACK Wallet or your camera' : 'Pindai dengan DRACK Wallet atau kamera')
}

function walletQR(r,english,addressOnly=false){
  if(r.paymentTag||r.status!=='pending'||typeof qrcode!=='function'||!/^([1-9][0-9]*)$/.test(r.units))return null
  if(r.token==='KAS'&&r.chain==='kaspa-mainnet'&&/^kaspa:[a-z0-9]{60,65}$/.test(r.recipient)){
    const units=r.units.padStart(9,'0')
    const value=(units.slice(0,-8)+'.'+units.slice(-8)).replace(/0+$/,'').replace(/\.$/,'')
    return drawPaymentQR(r.recipient+'?amount='+value,english?'Kaspa wallet':'Dompet Kaspa')
  }
  if(r.token!=='USDT'||r.chain!=='0x38'||!/^0x[0-9a-f]{40}$/i.test(r.recipient)||
    r.contract?.toLowerCase()!=='0x55d398326f99059ff775485246999027b3197955')return null
  if(addressOnly)return drawPaymentQR(r.recipient,english?'Address only. Select USDT BEP-20 and enter the exact amount.':'Alamat saja. Pilih USDT BEP-20 dan masukkan nominal persis.')
  return drawPaymentQR('ethereum:'+r.contract+'@56/transfer?address='+r.recipient+'&uint256='+r.units,
    english?'EIP-681 · Confirm the recipient address in your wallet.':'EIP-681 · Periksa alamat penerima di dompet Anda.')
}

function drawPaymentQR(payload,label){
  const qr = qrcode(0, 'M')
  qr.addData(payload, 'Byte')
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

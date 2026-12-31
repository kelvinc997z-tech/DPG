const reserved=new Set('www send rsend resend admin administrator api app assets auth beatrice billing blog cdn checkout dashboard dev docs email explorer faq ftp gateway help home id invoice invoices kaspa login mail merchant merchants mx news ns1 ns2 otp pay payment payments portal privacy register security shop smtp staging static status support swap team terminal test wallet webhook webhooks'.split(' '))
export function usable(name){
  return typeof name==='string'&&/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(name)&&
    !name.includes('--')&&!reserved.has(name)&&!name.includes('drack')
}
export function storeName(host,path){
  if(host==='pay.drackpay.online')return /^\/toko\/([^/]+)\/?$/.exec(path)?.[1]
  if(path==='/')return /^([^.]+)\.drackpay\.online$/.exec(host)?.[1]
}
export function storeSettings(db,shop,data,check){
  const read=()=>db.prepare('SELECT name,enabled FROM storefronts WHERE merchant=?').get(shop)
  const current=read()
  if(!data)return current||{}
  if(data.action==='claim'){
    const name=typeof data.name==='string'?data.name.trim().toLowerCase():''
    check(usable(name),400,'Invalid store address')
    check(!current||current.name===name,409,'Store address already set')
    db.prepare('INSERT OR IGNORE INTO storefronts VALUES(?,?,1)').run(name,shop)
    check(read()?.name===name,409,'Store address taken')
  }else{
    check(current&&data.action==='visibility'&&typeof data.enabled==='boolean',400,'Invalid store address')
    db.prepare('UPDATE storefronts SET enabled=? WHERE merchant=?').run(Number(data.enabled),shop)
  }
  return read()
}
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function price({units,token}){
  const precision=token==='KAS'?8:18
  const raw=String(units).padStart(precision+1,'0')
  const fraction=raw.slice(-precision).replace(/0+$/,'')
  return escape(raw.slice(0,-precision)+(fraction?'.'+fraction:'')+' '+token)
}
export function storefront(db,name,frozen,check){
  check(usable(name),404,'Not found')
  const shop=db.prepare('SELECT s.merchant,m.name FROM storefronts s JOIN merchants m ON m.id=s.merchant WHERE s.name=? AND s.enabled=1').get(name)
  check(shop&&!frozen(shop.merchant),404,'Not found')
  const items=db.prepare("SELECT id,data FROM business WHERE merchant=? AND kind='products' AND json_extract(data,'$.published')=1 ORDER BY created DESC,rowid DESC").all(shop.merchant)
  const assets=new Set()
  const html=items.map(({id,data})=>{
    const item=JSON.parse(data),kas=item.token==='KAS'
    assets.add(item.token)
    return `<li class="${kas?'kas':'usdt'}"><a href="https://pay.drackpay.online/product#${encodeURIComponent(id)}">
      <span class="coin" aria-hidden="true"></span>
      <span class="item"><b>${escape(item.name)}</b><small>${kas?'Kaspa':'BNB Smart Chain · BEP-20'}</small></span>
      <strong>${price(item)}</strong><span class="buy">Beli <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 14 14 4M5 4h9v9"/></svg></span>
    </a></li>`
  }).join('')
  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(shop.name)} · DRACK Pay</title>
<link rel="icon" href="https://drackpay.online/mark.svg">
<link rel="stylesheet" href="https://drackpay.online/store.css">
<script defer src="https://drackpay.online/globe.js"></script></head>
<body><header>
<nav><a class="brand" href="https://drackpay.online/">DRACK Pay</a>
<button popovertarget="guide">Cara bayar <span aria-hidden="true">?</span></button></nav>
<aside popover id="guide"><button popovertarget="guide" aria-label="Tutup">×</button>
<h2>Cara bayar</h2><p>Pilih produk, lalu periksa nama toko, jaringan, dan nominal di halaman pembayaran.</p>
<p>Pindai QR dengan dompet Anda. Kirim sesuai nominal yang tampil di checkout, termasuk angka terakhirnya.</p>
<p>Tunggu konfirmasi jaringan. Jika status belum berubah, simpan ID transaksi dan hubungi toko sebelum mengirim lagi.</p></aside>
<h1>${escape(shop.name)}</h1>
<canvas id="world" aria-hidden="true"></canvas></header>
<main><section aria-label="Katalog">
<div class="heading"><h2>Produk</h2>${assets.size>1?`<fieldset aria-label="Filter aset">
<label><input type="radio" name="asset" value="all" checked>Semua</label>
<label><input type="radio" name="asset" value="kas">KAS</label>
<label><input type="radio" name="asset" value="usdt">USDT</label></fieldset>`:''}</div>
${html?'<ul>'+html+'</ul>':'<p class="empty">Belum ada produk yang tersedia.</p>'}
</section></main>
<footer><span>PT Drack Things Indonesia</span><a href="https://drackpay.online/terms">Ketentuan</a><a href="https://drackpay.online/privacy">Privasi</a></footer></body></html>`
}

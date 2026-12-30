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
  const html=items.map(({id,data})=>{
    const item=JSON.parse(data)
    return `<a href="https://pay.drackpay.online/product#${encodeURIComponent(id)}"><div><b>${escape(item.name)}</b><small>${item.token==='KAS'?'Kaspa':'BNB Smart Chain'}</small></div><strong>${price(item)} &nbsp;↗</strong></a>`
  }).join('')
  return `<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(shop.name)} · DRACK Pay</title>
<style>*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 95% 0,#1b413a,transparent 42%),#101414;color:#f4faf8;font:16px system-ui;min-height:100vh}main{max-width:760px;margin:auto;padding:48px 22px;overflow-wrap:anywhere}header,strong{color:#98e5d0}header{font-weight:700}h1{font-size:clamp(32px,6vw,54px);letter-spacing:-.045em;margin:54px 0 30px}a{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:15px;background:#1d2625;border:1px solid #34403e;border-radius:18px;margin:12px 0;padding:22px;color:inherit;text-decoration:none}a:hover,a:focus-visible{border-color:#98e5d0}small,footer,p{display:block;color:#adc1bc;margin-top:6px}footer{margin-top:48px;font-size:13px}</style>
<main><header>DRACK Pay</header><h1>${escape(shop.name)}</h1>${html||'<p>Belum ada produk yang tersedia.</p>'}<footer>PT Drack Things Indonesia</footer></main></html>`
}

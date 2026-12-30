import {atomic} from '../atomic.js'

// Digital products: a one-time code from a list, or the same link or text for every buyer.
// The buyer sees it on the checkout page once the invoice is paid, and each code leaves the list once.
export const goodsRoute='/api/goods'
const day=86400000
// An unpaid invoice keeps one code aside for a day. After that the code can be sold to someone else.
const hold=day,stock=2000

export function digital(db,check,{business,lookup,limit},clock=Date.now){
  const get=(sql,...p)=>db.prepare(sql).get(...p),all=(sql,...p)=>db.prepare(sql).all(...p),run=(sql,...p)=>db.prepare(sql).run(...p)
  db.exec('CREATE TABLE IF NOT EXISTS goods(product TEXT PRIMARY KEY,merchant TEXT NOT NULL,kind TEXT NOT NULL,content TEXT)')
  db.exec('CREATE TABLE IF NOT EXISTS goods_codes(product TEXT NOT NULL,code TEXT NOT NULL,invoice TEXT,UNIQUE(product,code))')
  db.exec('CREATE INDEX IF NOT EXISTS free_codes ON goods_codes(product) WHERE invoice IS NULL')
  // content is a copy, so a delivered item stays readable when the product changes or is removed.
  db.exec(`CREATE TABLE IF NOT EXISTS goods_orders(invoice TEXT PRIMARY KEY,product TEXT NOT NULL,name TEXT NOT NULL,
    merchant TEXT NOT NULL,created INTEGER NOT NULL,content TEXT,delivered INTEGER,short INTEGER NOT NULL DEFAULT 0)`)
  db.exec('CREATE INDEX IF NOT EXISTS goods_open ON goods_orders(product,created) WHERE content IS NULL')
  db.exec('CREATE INDEX IF NOT EXISTS goods_waiting ON goods_orders(merchant) WHERE short=1 AND content IS NULL')
  db.exec('CREATE INDEX IF NOT EXISTS goods_sold ON goods_orders(product,delivered) WHERE content IS NOT NULL')

  const item=(merchant,id)=>get('SELECT * FROM goods WHERE product=? AND merchant=?',id,merchant)
  const free=id=>get('SELECT count(*) n FROM goods_codes WHERE product=? AND invoice IS NULL',id).n
  const held=id=>get(`SELECT count(*) n FROM goods_orders WHERE product=? AND content IS NULL AND created>?
    AND NOT EXISTS(SELECT 1 FROM kas_orders WHERE id=invoice AND revokedAt IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM bsc_invoices WHERE id=invoice AND revokedAt IS NOT NULL)`,id,clock()-hold).n
  const about=invoice=>{
    const order=get('SELECT name FROM goods_orders WHERE invoice=?',invoice)
    return order?{product:order.name}:{}
  }

  // Runs inside the transaction that creates the invoice, so two orders cannot share the last code.
  function reserve(merchant,id,{token,units}){
    const goods=typeof id==='string'&&item(merchant,id)
    const data=goods&&JSON.parse(get('SELECT data FROM business WHERE id=?',id)?.data||'null')
    check(data,404,'Product not found')
    check(data.token===token&&data.units===units,409,'Product price changed')
    check(goods.kind==='text'||free(id)>held(id),409,'Out of stock')
  }
  function attach(merchant,id,invoice){
    const old=get('SELECT product FROM goods_orders WHERE invoice=?',invoice)
    check(!old||old.product===id,409,'Idempotency conflict')
    if(old)return
    const data=JSON.parse(get('SELECT data FROM business WHERE id=? AND merchant=?',id,merchant)?.data||'null')
    check(data&&item(merchant,id),404,'Product not found')
    run('INSERT INTO goods_orders(invoice,product,name,merchant,created) VALUES(?,?,?,?,?)',invoice,id,data.name,merchant,clock())
  }
  function verifyProduct(invoice,product){
    const saved=get('SELECT product FROM goods_orders WHERE invoice=?',invoice)
    check(saved?.product===product,409,'Idempotency conflict')
  }

  // Hands the item over if the invoice is paid, and only then. Safe to call again.
  function deliver(invoice){
    return atomic(db,()=>{
      const order=get('SELECT * FROM goods_orders WHERE invoice=?',invoice)
      if(!order||order.content!==null)return order
      if(lookup(order.merchant,invoice)?.status!=='paid')return order
      const goods=item(order.merchant,order.product)
      let content=goods?.kind==='text'?goods.content:null
      if(goods?.kind==='codes'){
        const next=get('SELECT rowid id,code FROM goods_codes WHERE product=? AND invoice IS NULL ORDER BY rowid LIMIT 1',order.product)
        if(next){
          run('UPDATE goods_codes SET invoice=? WHERE rowid=?',invoice,next.id)
          content=next.code
        }
      }
      if(content===null)run('UPDATE goods_orders SET short=1 WHERE invoice=?',invoice)
      else run('UPDATE goods_orders SET content=?,delivered=?,short=0 WHERE invoice=?',content,clock(),invoice)
      return get('SELECT * FROM goods_orders WHERE invoice=?',invoice)
    })
  }
  // The buyer's side. Whoever holds the checkout link can read the item, as with a gift card by mail.
  function open({id}){
    const order=typeof id==='string'&&/^0x[a-f0-9]{64}$/.test(id)&&deliver(id)
    check(order,404,'Not found')
    return {name:order.name,state:order.content!==null?'ready':order.short?'short':'locked',content:order.content}
  }

  const clean=(value,max)=>{
    check(typeof value==='string'&&value.trim()&&value.trim().length<=max&&!/[\u0000-\u0009\u000b-\u001f\u007f]/.test(value.trim()),400,'Invalid content')
    return value.trim()
  }
  async function route(merchant,d,actor){
    const base=()=>business(merchant,'products',d,actor)
    if(!d)return (await base()).map(product=>{
      const goods=item(merchant,product.id)
      if(!goods)return product
      return {...product,digital:goods.kind,content:goods.content??undefined,free:goods.kind==='codes'?free(product.id):null,held:held(product.id),
        sold:get('SELECT count(*) n FROM goods_orders WHERE product=? AND content IS NOT NULL',product.id).n,
        short:get('SELECT count(*) n FROM goods_orders WHERE product=? AND content IS NULL AND short=1',product.id).n}
    })
    if(d.action==='codes'){
      check(item(merchant,d.id)?.kind==='codes',404,'Product not found')
      check(Array.isArray(d.codes)&&d.codes.length&&d.codes.length<=100,400,'Invalid content')
      // Every shop shares one daily allowance of database writes.
      limit('codes:'+merchant,60,day)
      const codes=d.codes.map(code=>clean(code,200))
      check(codes.every(code=>!code.includes('\n')),400,'Invalid content')
      const before=free(d.id)
      check(before+codes.length<=stock,409,'Record limit reached')
      for(const code of codes)run('INSERT OR IGNORE INTO goods_codes(product,code) VALUES(?,?)',d.id,code)
      const added=free(d.id)-before
      for(const {invoice} of all('SELECT invoice FROM goods_orders WHERE product=? AND content IS NULL AND short=1 ORDER BY created LIMIT 100',d.id))deliver(invoice)
      return {added,skipped:codes.length-added}
    }
    if(d.action==='text'){
      check(item(merchant,d.id)?.kind==='text',404,'Product not found')
      run('UPDATE goods SET content=? WHERE product=?',clean(d.content,1000),d.id)
      return {}
    }
    // Takes unsold codes out, for a wrong list.
    if(d.action==='clear'){
      check(item(merchant,d.id)?.kind==='codes',404,'Product not found')
      check(!held(d.id),409,'Open orders for this product')
      run('DELETE FROM goods_codes WHERE product=? AND invoice IS NULL',d.id)
      return {}
    }
    if(d.action==='orders'){
      check(item(merchant,d.id),404,'Product not found')
      return all('SELECT invoice,created,content,delivered,short FROM goods_orders WHERE product=? ORDER BY created DESC LIMIT 100',d.id)
        .map(order=>{const row=lookup(merchant,order.invoice);return {...order,orderRef:row?.orderRef,status:row?.status}})
    }
    if(d.action==='remove'&&item(merchant,d.id)){
      check(!held(d.id)&&!get('SELECT 1 FROM goods_orders WHERE product=? AND content IS NULL AND short=1',d.id),409,'Open orders for this product')
      const done=await base()
      run('DELETE FROM goods WHERE product=?',d.id)
      run('DELETE FROM goods_codes WHERE product=? AND invoice IS NULL',d.id)
      return done
    }
    if(!d.action&&d.digital){
      check(['codes','text'].includes(d.digital),400,'Invalid content')
      const content=d.digital==='text'?clean(d.content,1000):null
      const made=await base()
      run('INSERT INTO goods VALUES(?,?,?,?)',made.id,merchant,d.digital,content)
      return made
    }
    return base()
  }
  return {route,reserve,attach,deliver,open,about,verifyProduct,isDigital:(merchant,id)=>!!item(merchant,id)}
}

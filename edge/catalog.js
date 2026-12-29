import {createHash,randomBytes} from 'node:crypto'

// A public request never reserves a payment amount. Only the merchant can issue an invoice.
export function catalog(db,check){
  const get=(sql,...args)=>db.prepare(sql).get(...args)
  db.exec(`CREATE TABLE IF NOT EXISTS product_orders(
    ref TEXT PRIMARY KEY,proof TEXT UNIQUE,product TEXT,merchant TEXT,created INTEGER,
    state TEXT,invoice TEXT,details TEXT)`)
  db.exec('CREATE INDEX IF NOT EXISTS shop_orders ON product_orders(merchant,created)')
  db.exec('CREATE INDEX IF NOT EXISTS expired_orders ON product_orders(created)')
  const day=86400000
  const listing=id=>get("SELECT merchant,data FROM business WHERE kind='products' AND id=?",id)
  const details=o=>({ref:o.ref,state:o.state,created:o.created,invoice:o.invoice,...JSON.parse(o.details)})
  function customer(d,shop,limit){
    check(typeof d.product==='string'&&/^[a-f0-9]{48}$/.test(d.product),404,'Not found')
    const item=listing(d.product),product=item&&JSON.parse(item.data)
    if(d.action==='preview'){
      check(product?.published,404,'Not found')
      const {name,units,token}=product
      return {shop:shop(item.merchant),name,units,token}
    }
    check(['request','status'].includes(d.action)&&typeof d.key==='string'&&/^[a-f0-9]{64}$/.test(d.key),400,'Invalid request')
    const proof=createHash('sha256').update(d.product+':'+d.key).digest('hex')
    const now=Date.now(),prior=get('SELECT * FROM product_orders WHERE proof=?',proof)
    if(prior){
      check(prior.created>now-7*day,404,'Not found')
      const order=details(prior)
      if(order.state==='pending'&&prior.created<=now-day)order.state='expired'
      return {...order,shop:shop(prior.merchant)}
    }
    check(product?.published&&d.action==='request',404,'Not found')
    limit()
    db.exec('DELETE FROM product_orders WHERE created<=?',now-7*day)
    const count=get("SELECT count(*) n FROM product_orders WHERE merchant=? AND created>? AND state='pending'",item.merchant,now-day)
    check(count.n<100,429,'Queue full')
    const ref='DPG-'+randomBytes(10).toString('hex')
    const {name,units,token}=product
    db.exec("INSERT INTO product_orders VALUES(?,?,?,?,?,'pending',NULL,?)",ref,proof,d.product,item.merchant,now,JSON.stringify({name,units,token}))
    return {name,units,token,shop:shop(item.merchant),ref,state:'pending',created:now}
  }
  function manage(m,d){
    if(!d)return db.prepare(`SELECT * FROM product_orders WHERE merchant=? AND created>?
      AND (state!='pending' OR created>?) ORDER BY (state='pending') DESC,created DESC LIMIT 150`)
      .all(m,Date.now()-7*day,Date.now()-day).map(details)
    if(d.action==='decline'){
      check(get("SELECT 1 FROM product_orders WHERE merchant=? AND ref=? AND state='pending'",m,d.ref),409,'Order changed')
      db.exec("UPDATE product_orders SET state='declined' WHERE merchant=? AND ref=?",m,d.ref)
      return {}
    }
    const item=listing(d.id)
    check(item?.merchant===m&&typeof d.published==='boolean',400,'Invalid product')
    db.exec("UPDATE business SET data=? WHERE merchant=? AND id=?",JSON.stringify({...JSON.parse(item.data),published:d.published}),m,d.id)
    return {}
  }
  // Called synchronously inside the same SQLite transaction as the chain-specific insert.
  function attach(m,r){
    const o=get("SELECT * FROM product_orders WHERE merchant=? AND ref=?",m,r.orderRef)
    check(o?.state==='pending'&&o.created>Date.now()-day,409,'Order changed')
    const item=details(o)
    check(item.units===r.units&&item.token===r.token,409,'Invoice mismatch')
    db.exec("UPDATE product_orders SET state='issued', invoice=? WHERE merchant=? AND ref=?",r.id,m,r.orderRef)
  }
  return {manage,customer,attach}
}

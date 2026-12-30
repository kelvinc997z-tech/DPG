import {validKaspa} from '../kaspa.js'
import {validBscAddress} from '../bsc.js'
import {createHash,randomBytes} from 'node:crypto'

// The buyer key grants access to a single checkout. Pricing comes from the published catalog.
export function catalog(db,check,frozen=()=>false){
  const get=(sql,...args)=>db.prepare(sql).get(...args)
  db.exec(`CREATE TABLE IF NOT EXISTS product_orders(
    ref TEXT PRIMARY KEY,proof TEXT UNIQUE,product TEXT,merchant TEXT,created INTEGER,
    state TEXT,invoice TEXT,details TEXT)`)
  db.exec('CREATE INDEX IF NOT EXISTS shop_orders ON product_orders(merchant,created)')
  db.exec('CREATE INDEX IF NOT EXISTS expired_orders ON product_orders(created)')
  const day=86400000
  const listing=id=>get("SELECT merchant,data FROM business WHERE kind='products' AND id=?",id)
  const details=o=>({ref:o.ref,state:o.state,created:o.created,invoice:o.invoice,...JSON.parse(o.details)})
  async function checkout(d,accounts,limit,issue){
    check(typeof d.product==='string'&&/^[a-f0-9]{48}$/.test(d.product),404,'Not found')
    const item=listing(d.product),product=item&&JSON.parse(item.data)
    if(item)check(!frozen(item.merchant),423,'Merchant frozen')
    if(d.action==='preview'){
      check(product?.published,404,'Not found')
      const {name,units,token}=product
      return {shop:accounts.name(item.merchant),name,units,token}
    }
    check(['checkout','status'].includes(d.action)&&typeof d.key==='string'&&/^[a-f0-9]{64}$/.test(d.key),400,'Invalid request')
    const proof=createHash('sha256').update(d.product+':'+d.key).digest('hex')
    const now=Date.now(),prior=get('SELECT * FROM product_orders WHERE proof=?',proof)
    if(prior){
      check(prior.created>now-7*day,404,'Not found')
      const order=details(prior)
      if(order.state==='pending'&&prior.created<=now-day)order.state='expired'
      if(d.action==='status'||order.state!=='pending')return {...order,shop:accounts.name(prior.merchant)}
    }
    check(product?.published&&d.action==='checkout',404,'Not found')
    const m=item.merchant
    const {name,units,token}=product
    const kas=token==='KAS'
    const eligible=address=>kas?validKaspa(address):validBscAddress(address)
    // Never route money to a client-supplied address. Newest registered wallet first.
    const pool=accounts.addresses(m).filter(eligible).reverse()
    check(pool.length,409,'Wallet unavailable')
    // Payments here are matched by amount alone, so an address rests for a day after a link for the
    // same amount was revoked. Its transfer may still be on the way.
    const available=address=>kas
      ?!get('SELECT 1 FROM kas_invoices WHERE recipient=? AND paidAt IS NULL',address)&&
       !get('SELECT 1 FROM kas_orders WHERE recipient=? AND units=? AND paidAt IS NULL AND (revokedAt IS NULL OR revokedAt>?)',address,units,Date.now()-day)
      :!get('SELECT 1 FROM bsc_invoices WHERE recipient=? AND units=? AND paidAt IS NULL AND (revokedAt IS NULL OR revokedAt>?)',address,units,Date.now()-day)
    const ref=prior?.ref||'DPG-'+proof.slice(0,24)
    const order={ref,name,units,token,shop:accounts.name(m),created:prior?.created||now}
    const guard=(expected,tag)=>()=>{
      check(!frozen(m),423,'Merchant frozen')
      const live=listing(d.product)
      check(live?.data===item.data&&live.merchant===m&&accounts.addresses(m).includes(expected),409,'Product changed')
      check(tag||available(expected),409,'Wallet occupied')
      check(!get('SELECT 1 FROM bsc_invoices WHERE merchant=? AND orderRef=?',m,ref)&&
        !get('SELECT 1 FROM kas_orders WHERE recipient IN (SELECT recipient FROM wallets WHERE owner=?) AND orderRef=?',m,ref),409,'Duplicate reference')
    }
    // Do not leave a pending request if RPC or validation fails. Commit in the invoice transaction.
    const attach=r=>{
      check(r.units===units&&r.token===token&&r.orderRef===ref&&!r.senderBound,409,'Invoice mismatch')
      if(prior){
        check(get("SELECT 1 FROM product_orders WHERE proof=? AND state='pending'",proof),409,'Order changed')
        db.exec("UPDATE product_orders SET state='issued',invoice=? WHERE proof=?",r.id,proof)
      }else{
        db.exec('DELETE FROM product_orders WHERE created<=?',now-7*day)
        db.exec("INSERT INTO product_orders VALUES(?,?,?,?,?,'issued',?,?)",ref,proof,d.product,m,now,r.id,JSON.stringify({name,units,token}))
      }
    }
    let started=false
    // Keep standard wallet QR support on free addresses. When all are occupied,
    // require a signed marker instead of changing the price or waiting for settlement.
    const shared=pool.find(address=>!kas||!get('SELECT 1 FROM kas_invoices WHERE recipient=? AND paidAt IS NULL',address))
    for(const [i,expected] of [...pool,shared].entries()){
      if(!expected)break
      const tag=i===pool.length?'44504701'+randomBytes(16).toString('hex'):null
      if(!tag&&!available(expected))continue
      if(!started){limit();started=true}
      try{
        const row=await issue(m,order,expected,guard(expected,tag),attach,tag)
        return {...order,state:'issued',invoice:row.id}
      }catch(error){
        // Another request can win the address during the chain height lookup.
        const saved=get("SELECT * FROM product_orders WHERE proof=? AND state='issued'",proof)
        if(saved)return {...details(saved),shop:accounts.name(m)}
        if(tag||error.status!==409||available(expected))throw error
      }
    }
    return {state:'busy',shop:accounts.name(m),name,units,token}
  }
  function manage(m,d){
    if(!d)return db.prepare("SELECT * FROM product_orders WHERE merchant=? AND created>? AND state='issued' ORDER BY created DESC LIMIT 150")
      .all(m,Date.now()-7*day).map(details)
    const item=listing(d.id)
    check(item?.merchant===m&&typeof d.published==='boolean',400,'Invalid product')
    db.exec("UPDATE business SET data=? WHERE merchant=? AND id=?",JSON.stringify({...JSON.parse(item.data),published:d.published}),m,d.id)
    return {}
  }
  return {manage,checkout}
}

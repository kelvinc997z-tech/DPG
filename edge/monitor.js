// Track product invoices and tagged dashboard invoices. Older sender-bound orders keep
// their original verification requirements. The TX ID fallback remains available.
export function paymentMonitor(db,kas,bsc){
  db.exec('CREATE TABLE IF NOT EXISTS product_watch(id TEXT PRIMARY KEY,token TEXT,active INTEGER,due INTEGER,cursor INTEGER)')
  db.exec('CREATE INDEX IF NOT EXISTS product_due ON product_watch(due)')
  const get=(query,...args)=>db.prepare(query).get(...args)
  const next=()=>get('SELECT due FROM product_watch WHERE due IS NOT NULL ORDER BY due LIMIT 1')?.due??null
  const active=id=>!!get('SELECT 1 FROM product_watch WHERE id=?',id)
  function track(r){
    const now=Date.now()
    db.exec('INSERT OR IGNORE INTO product_watch VALUES(?,?,?,?,NULL)',r.id,r.token,now,now+20000)
  }
  function touch(id){
    const now=Date.now()
    db.exec('UPDATE product_watch SET active=?,due=min(coalesce(due,?),?) WHERE id=? AND active<?',now,now+20000,now+20000,id,now-60000)
  }
  async function sweep(notify){
    const now=Date.now()
    const jobs=db.prepare('SELECT * FROM product_watch WHERE due<=? ORDER BY due LIMIT 2').all(now)
    for(const job of jobs){
      let due=now+Math.max(20000,Math.min(3600000,Math.floor((now-job.active)/20)))
      if(now-job.active>86400000)due=null
      db.exec('UPDATE product_watch SET due=? WHERE id=?',due,job.id)
      try{
        const {row,cursor}=job.token==='KAS'?{row:await kas.detect(job.id)}:await bsc.detect(job.id,job.cursor)
        if(cursor!=null)db.exec('UPDATE product_watch SET cursor=? WHERE id=?',cursor,job.id)
        if(row?.paidAt||row?.tx){
          // Claimed Kaspa transactions continue through the regular confirmation sweep.
          db.exec('UPDATE product_watch SET due=NULL WHERE id=?',job.id)
          notify(row)
        }
      }catch{
        // Network failures cannot settle orders. Retry at the scheduled time.
      }
    }
  }
  return {active,track,touch,next,sweep}
}

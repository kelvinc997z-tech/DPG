// Finds the payment of every open checkout order on chain, so nobody has to paste a TX ID.
// Sender-bound orders keep their original requirements. The TX ID fallback stays available.
const minute=60000,hour=60*minute
// An order is watched for three days after its checkout was last opened. Opening it starts again.
export const WATCH=72*hour
// PublicNode answers for about the last 75 minutes only, so an unpaid USDT order never waits longer.
const longest={KAS:hour,USDT:hour/2}
export function paymentMonitor(db,kas,bsc){
  db.exec('CREATE TABLE IF NOT EXISTS product_watch(id TEXT PRIMARY KEY,token TEXT,active INTEGER,due INTEGER,cursor INTEGER)')
  db.exec('CREATE INDEX IF NOT EXISTS product_due ON product_watch(due)')
  const get=(query,...args)=>db.prepare(query).get(...args)
  // A network that refuses is left alone for one minute, then longer, up to five.
  // The orders stay due, so nothing is skipped.
  const paused={KAS:0,USDT:0},failures={KAS:0,USDT:0}
  const next=()=>{
    const row=get('SELECT token,due FROM product_watch WHERE due IS NOT NULL ORDER BY due LIMIT 1')
    return row?Math.max(row.due,paused[row.token]||0):null
  }
  const active=id=>!!get('SELECT 1 FROM product_watch WHERE id=?',id)
  function track(r){
    const now=Date.now()
    db.exec('INSERT OR IGNORE INTO product_watch VALUES(?,?,?,?,NULL)',r.id,r.token||'KAS',now,now+20000)
  }
  function touch(id){
    const now=Date.now()
    db.exec('UPDATE product_watch SET active=?,due=min(coalesce(due,?),?) WHERE id=? AND active<?',now,now+20000,now+20000,id,now-minute)
  }
  async function sweep(notify){
    for(const [token,find] of [['KAS',kas.find],['USDT',bsc.find]]){
      const now=Date.now()
      if(paused[token]>now)continue
      const jobs=db.prepare('SELECT * FROM product_watch WHERE due<=? AND token=? ORDER BY due LIMIT 60').all(now,token)
      if(!jobs.length)continue
      const {found,failed}=await find(jobs)
      failures[token]=failed?failures[token]+1:0
      if(failed)paused[token]=Date.now()+Math.min(5,failures[token])*minute
      for(const job of jobs){
        const result=found.get(job.id),age=now-job.active
        // Not reached this round, so still due. An outage does not keep an old order going.
        if(!result&&age<=WATCH)continue
        const {row,cursor,soon}=result||{row:{}},done=!row||row.paidAt||row.tx
        // Claimed Kaspa transactions continue through the regular confirmation sweep.
        const due=done||age>WATCH?null:now+(soon?20000:Math.max(20000,Math.min(longest[token],Math.floor(age/20))))
        db.exec('UPDATE product_watch SET due=?,cursor=coalesce(?,cursor) WHERE id=?',due,cursor??null,job.id)
        if(done&&row)notify(row)
      }
    }
  }
  return {active,track,touch,next,sweep}
}

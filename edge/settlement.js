import {atomic} from '../atomic.js'

// The merchant address in kas_orders remains the immutable ownership key.
// A separate snapshot tells the indexer where the customer actually paid.
// Paid, non-revoked orders are the ledger: there is no second credit to replay.
export function settlements(db,check,valid,payoutProof){
  const run=(s,...a)=>db.prepare(s).run(...a)
  const get=(s,...a)=>db.prepare(s).get(...a)
  const all=(s,...a)=>db.prepare(s).all(...a)
  db.exec(`CREATE TABLE IF NOT EXISTS kas_policy(version INTEGER PRIMARY KEY,address TEXT NOT NULL,fee INTEGER NOT NULL,enabled INTEGER NOT NULL,actor TEXT NOT NULL,at INTEGER NOT NULL)`)
  db.exec(`CREATE TABLE IF NOT EXISTS kas_settlements(invoice TEXT PRIMARY KEY,merchant TEXT NOT NULL,
    treasury TEXT NOT NULL,destination TEXT NOT NULL,gross INTEGER NOT NULL,fee INTEGER NOT NULL,net INTEGER NOT NULL,
    started INTEGER,actor TEXT,tx TEXT UNIQUE,blockHash TEXT,completed INTEGER,
    UNIQUE(treasury,gross),CHECK(net>0 AND gross=fee+net))`)
  db.exec('CREATE INDEX IF NOT EXISTS kas_due ON kas_settlements(merchant,completed)')
  const policy=()=>get('SELECT version,address,fee,enabled FROM kas_policy ORDER BY version DESC LIMIT 1')||{version:0,address:'',fee:200000000,enabled:0}
  const snapshot=id=>get('SELECT * FROM kas_settlements WHERE invoice=?',id)
  function lock(row,m,p){
    if(!p.enabled)return
    check(m&&p.address!==row.recipient,409,'Invalid treasury')
    check(BigInt(row.price||row.units)>BigInt(p.fee),409,'Price must exceed KAS fee')
    run('INSERT INTO kas_settlements(invoice,merchant,treasury,destination,gross,fee,net) VALUES(?,?,?,?,?,?,?)',
      row.id,m,p.address,row.recipient,Number(row.units),p.fee,Number(row.units)-p.fee)
  }
  const taken=(address,units)=>get('SELECT 1 FROM kas_settlements WHERE treasury=? AND gross=?',address,Number(units))
  const joined=` FROM kas_settlements s JOIN kas_orders o ON s.invoice=o.id
    LEFT JOIN merchant_freezes f ON f.merchant=s.merchant WHERE o.paidAt IS NOT NULL AND o.revokedAt IS NULL`
  function list(merchant,before){
    const args=merchant?[merchant]:[]
    const where=joined+(merchant?' AND s.merchant=?':'')
    const totals=get(`SELECT coalesce(sum(fee),0) fees,coalesce(sum(CASE WHEN completed IS NULL THEN net ELSE 0 END),0) due,
      coalesce(sum(CASE WHEN completed IS NOT NULL THEN net ELSE 0 END),0) sent`+where,...args)
    const cursor=Number(before)||Number.MAX_SAFE_INTEGER
    const rows=all(`SELECT s.rowid cursor,s.*,o.orderRef,o.paidAt,o.tx incoming,f.at frozen,
      (SELECT name FROM merchants WHERE id=s.merchant) shop`+where+
      ' AND s.rowid<? ORDER BY s.rowid DESC LIMIT 51',...args,cursor)
    const next=rows.length>50?rows[49].cursor:null
    if(merchant)for(const row of rows)delete row.actor
    return {policy:policy(),totals,rows:rows.slice(0,50),next}
  }
  async function admin(actor,data,before){
    if(!data)return list(null,before)
    if(data.action==='configure'){
      const {address,fee,enabled,version}=data
      check(policy().version===version,409,'Stale fee policy')
      check(typeof enabled==='boolean'&&Number.isSafeInteger(fee)&&fee>=0&&fee<=100000000000,400,'Invalid fee')
      check((!enabled&&address==='')||(typeof address==='string'&&valid(address)&&!get('SELECT 1 FROM wallets WHERE recipient=?',address)&&
        !get('SELECT 1 FROM kas_invoices WHERE recipient=?',address)),400,'Invalid treasury')
      run('INSERT INTO kas_policy(address,fee,enabled,actor,at) VALUES(?,?,?,?,?)',address,fee,+enabled,actor,Date.now())
      return policy()
    }
    const {invoice,tx}=data
    check(typeof invoice==='string',400,'Invalid invoice')
    function read(){
      const row=get('SELECT s.*,f.at frozen'+joined+' AND s.invoice=?',invoice)
      check(row,404,'No confirmed payment')
      check(!row.frozen,423,'Merchant frozen')
      check(!row.completed,409,'Already settled')
      return row
    }
    const row=read()
    if(data.action==='start'){
      check(!row.started,409,'Settlement already started')
      run('UPDATE kas_settlements SET started=?,actor=? WHERE invoice=?',Date.now(),actor,invoice)
      return {ok:true}
    }
    check(data.action==='verify'&&row.started&&row.actor===actor,409,'Start settlement first')
    const proof=await payoutProof({recipient:row.destination,units:String(row.net),created:row.started,treasury:row.treasury},tx)
    return atomic(db,()=>{
      const fresh=read()
      check(!fresh.tx||fresh.tx===tx,409,'Settlement already submitted')
      check(!get('SELECT 1 FROM kas_settlements WHERE tx=? AND invoice<>?',tx,invoice)&&!get('SELECT 1 FROM kas_payments WHERE tx=?',tx),409,'Transfer already claimed')
      run('UPDATE kas_settlements SET completed=?,tx=?,blockHash=? WHERE invoice=?',proof.pending?null:Date.now(),tx,proof.blockHash,invoice)
      return {ok:true,pending:!!proof.pending}
    })
  }
  return {policy,snapshot,lock,taken,list,admin}
}

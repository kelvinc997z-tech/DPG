// Cloudflare SQLite runs synchronous callbacks in a storage transaction.
export function atomic(db,fn){
  if(db.transactionSync)return db.transactionSync(fn)
  db.exec('BEGIN IMMEDIATE')
  try{
    const result=fn()
    db.exec('COMMIT')
    return result
  }catch(error){db.exec('ROLLBACK');throw error}
}

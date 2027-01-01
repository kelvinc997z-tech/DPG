import {validBscAddress} from './bsc.js'
import {atomic} from './atomic.js'
import {PublicKey,verifyMessage} from 'kaspa-wasm'
import {createHash,randomBytes,createHmac} from 'node:crypto'
import {validKaspa} from './kaspa.js'

const digest=key=>createHash('sha256').update(key).digest('hex')

export function merchants(db,legacy,check,secret=randomBytes(32)){
  db.exec(`CREATE TABLE IF NOT EXISTS merchants(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, credential TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS wallets(
    recipient TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES merchants(id));
    CREATE INDEX IF NOT EXISTS wallet_owner ON wallets(owner)`)
  const owner=address=>db.prepare('SELECT owner FROM wallets WHERE recipient=?').get(address)?.owner
  check(!legacy.some(owner),500,'Merchant wallet conflicts with KASPA_ADDRESSES')
  const addresses=id=>id==='legacy'?legacy:db.prepare('SELECT recipient FROM wallets WHERE owner=? ORDER BY rowid').all(id).map(r=>r.recipient)
  function validateName(name){
    check(typeof name==='string'&&/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&'_-]{1,59}$/u.test(name),400,'Invalid shop name')
  }
  function message(id,{address,name},expires){
    if(!id)validateName(name)
    check(typeof address==='string'&&validKaspa(address),400,'Invalid Kaspa mainnet address')
    const purpose=id?'Add receiving address to merchant '+id:'Register shop '+name
    const text='DRACK Pay | '+purpose+' | '+address+' | expires '+expires
    return text+' | '+createHmac('sha256',secret).update(text).digest('hex')
  }
  function challenge(id,data){
    const expires=Date.now()+600000
    return {expires,message:message(id,data,expires)}
  }
  function prove(id,data){
    const {publicKey,signature,expires,address}=data
    check(Number.isSafeInteger(expires)&&expires>Date.now(),400,'Request a new message')
    const text=message(id,data,expires)
    let ok=false
    if(typeof publicKey==='string'&&/^(?:0[23])?[a-f0-9]{64}$/i.test(publicKey)&&
      typeof signature==='string'&&/^[a-f0-9]{128}$/i.test(signature)){
      try{
        const key=new PublicKey(publicKey.length===64?'02'+publicKey:publicKey)
        try{
          const target=key.toAddress(0)
          try{ok=target.toString()===address&&verifyMessage({message:text,signature,publicKey:key})}
          finally{target.free()}
        }finally{key.free()}
      }catch{}
    }
    check(ok,400,'Wallet proof failed')
  }
  function add(id,address){
    if(validBscAddress(address))address=address.toLowerCase()
    else check(typeof address==='string'&&validKaspa(address),400,'Invalid Kaspa mainnet address')
    check(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='kas_policy'").get()||
      !db.prepare('SELECT 1 FROM kas_policy WHERE address=?').get(address),409,'Address unavailable')
    check(!legacy.includes(address)&&!owner(address)&&!db.prepare('SELECT 1 FROM kas_invoices WHERE recipient=?').get(address),409,'Address unavailable')
    db.prepare('INSERT INTO wallets VALUES(?,?)').run(address,id)
    return {ok:true}
  }
  function register(data){
    prove(null,data)
    const {name,address}=data
    const id=randomBytes(16).toString('hex'),key='dp_'+randomBytes(32).toString('hex')
    return atomic(db,()=>{
      db.prepare('INSERT INTO merchants VALUES(?,?,?)').run(id,name,digest(key))
      add(id,address)
      return {key}
    })
  }
  return {addresses,challenge,register,owner,
    enroll(name,address){
      validateName(name)
      const id=randomBytes(16).toString('hex')
      db.prepare('INSERT INTO merchants VALUES(?,?,?)').run(id,name,digest(randomBytes(32)))
      add(id,address)
      return id
    },
    addAfterOtp:add,
    add(id,data){prove(id,data);return add(id,data.address)},
    name:id=>db.prepare('SELECT name FROM merchants WHERE id=?').get(id)?.name,
    identify:key=>typeof key==='string'&&db.prepare('SELECT id FROM merchants WHERE credential=?').get(digest(key))?.id}
}

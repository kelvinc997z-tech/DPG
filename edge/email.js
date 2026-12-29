import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto'
import {validBscAddress} from '../bsc.js'
import {validKaspa} from '../kaspa.js'

function check(ok,status,message){
  if(!ok)throw Object.assign(Error(message),{status})
}
function pin(){
  // Rejection sampling avoids modulo bias.
  let n
  do{n=randomBytes(3).readUIntBE(0,3)}while(n>=16000000)
  return String(n%1000000).padStart(6,'0')
}
export function emailAuth(db,secret,env,send=fetch,now=Date.now){
  const mac=s=>createHmac('sha256',secret).update('email-v1:'+s).digest('hex')
  const get=(sql,...args)=>db.prepare(sql).get(...args)
  const run=(sql,...args)=>db.prepare(sql).run(...args)
  db.exec('CREATE TABLE IF NOT EXISTS identities (email TEXT PRIMARY KEY, merchant TEXT UNIQUE NOT NULL REFERENCES merchants(id))')
  db.exec('CREATE TABLE IF NOT EXISTS challenges (id TEXT PRIMARY KEY,email TEXT,scope TEXT,proof TEXT,expires INTEGER,tries INTEGER,UNIQUE(email,scope))')
  db.exec('CREATE TABLE IF NOT EXISTS enrollments (proof TEXT PRIMARY KEY,email TEXT UNIQUE,expires INTEGER)')
  const emailFor=id=>get('SELECT email FROM identities WHERE merchant=?',id)?.email
  function target(id,address){
    if(!id)return 'access'
    if(typeof address==='string'&&address.startsWith('0x'))check(validBscAddress(address),400,'Invalid BSC address')
    else check(typeof address==='string'&&validKaspa(address),400,'Invalid Kaspa mainnet address')
    return 'wallet:'+id+':'+address
  }
  async function request(data,id,limit,admin=false){
    check(env.RESEND_API_KEY,503,'Email unavailable')
    const email=id?emailFor(id):typeof data.email==='string'&&data.email.trim().toLowerCase()
    check(email&&email.length<=254&&/^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}$/.test(email),400,'Invalid email')
    const scope=admin?'admin':target(id,data.address)
    limit('otp:'+email,1,60000)
    limit('mail:'+email,8,3600000)
    // The mail provider allows a limited number per day. New addresses get a share of it,
    // so sign-ups can never use up the codes of accounts that already exist.
    if(!admin&&!id&&!get('SELECT 1 FROM identities WHERE email=?',email)){
      limit('new-mail',10,60000)
      limit('new-mail-day',40,86400000)
    }
    limit('global-mail',50,60000)
    const challenge=randomBytes(24).toString('hex'),code=pin()
    run('DELETE FROM challenges WHERE expires<=?',now())
    run('DELETE FROM enrollments WHERE expires<=?',now())
    run('INSERT OR REPLACE INTO challenges VALUES(?,?,?,?,?,5)',challenge,email,scope,mac(challenge+code),now()+300000)
    const purpose=admin?'masuk ke panel admin DRACK Pay':id?'menambahkan alamat dompet berikut ke akun Anda\n'+data.address:'masuk atau mendaftar di DRACK Pay'
    try{
      const result=await send('https://api.resend.com/emails',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),
        headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':challenge},
        body:JSON.stringify({from:'DRACK Pay <noreply@drackpay.online>',to:[email],subject:'Kode verifikasi DRACK Pay',
          text:'Kode Anda '+code+' berlaku 5 menit untuk '+purpose+'.\n\nJangan bagikan kode ini kepada siapa pun. Abaikan email ini jika Anda tidak meminta kode.\n\nYour code expires in 5 minutes. Never share it. Ignore this email if you did not request it.'})})
      if(!result.ok||!(await result.json()).id)throw Error()
    }catch{
      run('DELETE FROM challenges WHERE id=?',challenge)
      check(false,503,'Email unavailable')
    }
    return {challenge}
  }
  function verify({challenge,code,address},id,admin=false){
    const scope=admin?'admin':target(id,address)
    const row=typeof challenge==='string'&&get('SELECT * FROM challenges WHERE id=? AND scope=? AND tries>0 AND expires>?',challenge,scope,now())
    check(row,400,'Invalid or expired code')
    run('UPDATE challenges SET tries=tries-1 WHERE id=?',challenge)
    check(typeof code==='string'&&/^\d{6}$/.test(code)&&timingSafeEqual(Buffer.from(row.proof),Buffer.from(mac(challenge+code))),400,'Invalid or expired code')
    run('DELETE FROM challenges WHERE id=?',challenge)
    if(admin)return row.email
    if(id)return {merchant:id}
    const account=get('SELECT merchant FROM identities WHERE email=?',row.email)
    if(account)return account
    const grant=randomBytes(32).toString('hex')
    run('INSERT OR REPLACE INTO enrollments VALUES(?,?,?)',mac(grant),row.email,now()+600000)
    return {grant}
  }
  function enroll({grant,name,address},accounts){
    const proof=typeof grant==='string'&&mac(grant)
    return db.transactionSync(()=>{
      const row=proof&&get('SELECT email FROM enrollments WHERE proof=? AND expires>?',proof,now())
      check(row,400,'Verify email again')
      const id=accounts.enroll(name,address)
      run('INSERT INTO identities VALUES(?,?)',row.email,id)
      run('DELETE FROM enrollments WHERE proof=?',proof)
      return id
    })
  }
  return {request,verify,enroll,emailFor}
}

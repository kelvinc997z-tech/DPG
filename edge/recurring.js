import {createHmac,timingSafeEqual} from 'node:crypto'
import {atomic} from '../atomic.js'

// Issues the invoice of each billing period and mails its link to the customer.
// The customer still approves every transfer in their own wallet. Nothing is ever charged here.
export const billingRoute='/api/subscription'
const day=86400000,hour=3600000
const reference=(id,at)=>'SUB-'+id.slice(0,16)+'-'+at

export function billing(db,env,check,{secret,business,lookup,issue,shop,frozen=()=>false},send=(...args)=>fetch(...args),clock=Date.now){
  const get=(sql,...p)=>db.prepare(sql).get(...p),all=(sql,...p)=>db.prepare(sql).all(...p),run=(sql,...p)=>db.prepare(sql).run(...p)
  // due is the time of the next step: a new period, a mail to retry, or a look at an open invoice.
  db.exec(`CREATE TABLE IF NOT EXISTS schedules(id TEXT PRIMARY KEY REFERENCES business(id) ON DELETE CASCADE,
    merchant TEXT NOT NULL,due INTEGER,note TEXT,tries INTEGER NOT NULL DEFAULT 0)`)
  db.exec('CREATE INDEX IF NOT EXISTS schedule_due ON schedules(due)')
  db.exec(`CREATE TABLE IF NOT EXISTS bills(invoice TEXT PRIMARY KEY,schedule TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
    period INTEGER NOT NULL,mailed INTEGER,mails INTEGER NOT NULL DEFAULT 0)`)
  db.exec('CREATE INDEX IF NOT EXISTS bill_period ON bills(schedule,period)')
  db.exec('CREATE TABLE IF NOT EXISTS bill_mails(at INTEGER,merchant TEXT)')
  db.exec('CREATE TABLE IF NOT EXISTS mail_stops(merchant TEXT,email TEXT,at INTEGER,PRIMARY KEY(merchant,email))')

  // Resend's free plan sends 100 mails per UTC day, and login codes come from the same 100.
  // Sign-ups may take 40 (see email.js). Bills take at most 30, so codes always have room.
  const daily=Math.min(Math.max(Number(env.BILL_MAILS_PER_DAY)||30,1),10000),perShop=Math.ceil(daily/3)
  const record=(id,kind)=>{
    const row=get('SELECT id,merchant,data FROM business WHERE id=? AND kind=?',id,kind)
    return row&&{...JSON.parse(row.data),id:row.id,merchant:row.merchant}
  }
  const latest=id=>get('SELECT * FROM bills WHERE schedule=? ORDER BY period DESC LIMIT 1',id)
  const stopped=(merchant,email)=>!!get('SELECT 1 FROM mail_stops WHERE merchant=? AND email=?',merchant,email)
  const set=(id,due,note=null,tries=0)=>run('UPDATE schedules SET due=?,note=?,tries=? WHERE id=?',due,note,tries,id)
  const mac=id=>createHmac('sha256',secret).update('billing-v1:'+id).digest('hex').slice(0,32)
  const link=id=>'https://pay.drackpay.online/langganan#'+id+'.'+mac(id)

  async function step({id,merchant,tries}){
    const plan=record(id,'subscriptions'),customer=plan&&record(plan.customer,'customers'),now=clock()
    if(!customer)return run('DELETE FROM schedules WHERE id=?',id)
    if(stopped(merchant,customer.email))return set(id,null,'stopped')
    if(plan.paused)return set(id,null)
    if(frozen(merchant))return set(id,now+hour,'frozen')
    if(!env.RESEND_API_KEY)return set(id,now+6*hour,'mail')
    // Holds the place while the network is asked, so a crash cannot repeat this step at once.
    set(id,now+hour,null,tries)
    let bill=latest(id),invoice=bill&&lookup(merchant,bill.invoice)
    // A revoked invoice closes its period unpaid, and the next period is billed as usual.
    if(invoice&&!['paid','revoked'].includes(invoice.status)){
      if(!bill.mailed)return deliver(id,plan,customer,bill,invoice,tries)
      // One open invoice per customer. The next one waits until this one is paid.
      return plan.next>now?set(id,plan.next):set(id,now+day,'unpaid')
    }
    if(plan.next>now)return set(id,plan.next)
    // After a long wait only the current period is billed, not every one that was missed.
    const length=plan.days*day,period=plan.next+Math.floor((now-plan.next)/length)*length
    const stillScheduled=()=>{
      const current=record(id,'subscriptions')
      return current?.next===plan.next&&!current.paused&&!stopped(merchant,customer.email)&&
        !!get('SELECT 1 FROM schedules WHERE id=? AND due IS NOT NULL',id)
    }
    try{invoice=await issue(merchant,{token:plan.token,units:plan.units,orderRef:reference(id,period)},
      ()=>check(stillScheduled(),409,'Schedule changed'))}
    catch(error){
      if(!stillScheduled())return
      if(['An invoice for this amount is still open','Legacy invoice still open'].includes(error.message))return set(id,now+hour,'amount')
      if(error.status===409)return set(id,now+6*hour,'address')
      return set(id,now+600000*2**Math.min(tries,5),'network',tries+1)
    }
    const next=period+length
    const current=atomic(db,()=>{
      // The merchant may have removed or switched off the schedule during the call.
      if(!stillScheduled())return false
      run('INSERT OR IGNORE INTO bills VALUES(?,?,?,NULL,0)',invoice.id,id,period)
      run("UPDATE business SET data=json_set(data,'$.next',?,'$.last',?) WHERE id=?",next,invoice.id,id)
      return true
    })
    if(!current)return
    // The merchant can still open the invoice if this customer's own list is full.
    try{await business(merchant,'customers',{action:'link',id:plan.customer,invoice:invoice.id})}catch{}
    return deliver(id,{...plan,next},customer,latest(id),invoice,0)
  }

  async function deliver(id,plan,customer,bill,invoice,tries){
    if(stopped(plan.merchant,customer.email))return set(id,null,'stopped')
    if(!record(id,'subscriptions')||record(id,'subscriptions').paused||!get('SELECT 1 FROM schedules WHERE id=? AND due IS NOT NULL',id))return
    const now=clock(),today=now-now%day
    if(frozen(plan.merchant))return set(id,now+hour,'frozen')
    run('DELETE FROM bill_mails WHERE at<?',today)
    if(!env.RESEND_API_KEY)return set(id,now+6*hour,'mail')
    if(get('SELECT count(*) n FROM bill_mails').n>=daily||get('SELECT count(*) n FROM bill_mails WHERE merchant=?',plan.merchant).n>=perShop)
      return set(id,today+day,'quota')
    run('INSERT INTO bill_mails VALUES(?,?)',now,plan.merchant)
    let sent=false
    try{
      const result=await send('https://api.resend.com/emails',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),
        // The same key on a retry, so a mail that did leave is not sent twice.
        headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'bill-'+bill.invoice.slice(2,42)+'-'+bill.mails},
        body:JSON.stringify(letter({shop:shop(plan.merchant),to:customer.email,plan,period:bill.period,invoice,manage:link(id)}))})
      sent=result.ok&&!!(await result.json()).id
    }catch{}
    if(sent){
      run('UPDATE bills SET mailed=?,mails=mails+1 WHERE invoice=?',clock(),bill.invoice)
      // Not over a stop that arrived while the mail was on its way.
      return run("UPDATE schedules SET due=?,note=NULL,tries=0 WHERE id=? AND note IS NOT 'stopped'",Math.max(plan.next,now+hour),id)
    }
    return run("UPDATE schedules SET due=?,note='mail',tries=? WHERE id=? AND note IS NOT 'stopped'",now+900000*4**Math.min(tries,4),tries+1,id)
  }

  // Three per round keeps one alarm well below the 50 outside calls a free Worker may make.
  async function flush(){
    for(const row of all("SELECT * FROM schedules WHERE due<=? ORDER BY note='quota' DESC,due LIMIT 3",clock()))
      try{await step(row)}catch{set(row.id,clock()+hour,'network',row.tries+1)}
  }
  const next=()=>get('SELECT due FROM schedules WHERE due IS NOT NULL ORDER BY due LIMIT 1')?.due??null

  // The merchant's side. Everything not about automatic billing stays with commerce.js.
  async function route(merchant,d,actor){
    const base=()=>business(merchant,'subscriptions',d,actor)
    if(!d){
      const auto=new Map(all('SELECT id,due,note FROM schedules WHERE merchant=?',merchant).map(r=>[r.id,r]))
      return (await base()).map(plan=>{
        const schedule=auto.get(plan.id)
        if(!schedule)return plan
        const bill=latest(plan.id)
        return {...plan,auto:true,note:schedule.note,bill:bill&&{period:bill.period,mailed:bill.mailed,invoice:bill.invoice,
          status:lookup(merchant,bill.invoice)?.status??null}}
      })
    }
    if(d.action==='history'){
      const plan=typeof d.id==='string'&&record(d.id,'subscriptions')
      check(plan?.merchant===merchant,404,'Not found')
      const before=d.before??Number.MAX_SAFE_INTEGER
      check(Number.isSafeInteger(before)&&before>0,400,'Invalid period')
      const rows=all(`SELECT period,invoice,mailed,mails FROM bills WHERE schedule=? AND period<?
        ORDER BY period DESC LIMIT 21`,d.id,before)
      const items=rows.slice(0,20).map(row=>{
        const invoice=lookup(merchant,row.invoice)
        check(invoice,404,'Invoice not found')
        return {...row,status:invoice.status,units:invoice.units,token:invoice.token,orderRef:invoice.orderRef}
      })
      return {items,before:rows.length>20?items.at(-1).period:null}
    }
    const enable=id=>{
      const plan=record(id,'subscriptions'),customer=plan&&record(plan.customer,'customers')
      check(plan?.merchant===merchant&&customer,404,'Not found')
      check(env.RESEND_API_KEY,503,'Email unavailable')
      check(!stopped(merchant,customer.email),409,'Customer stopped automatic invoices')
      run('INSERT OR IGNORE INTO schedules(id,merchant,due) VALUES(?,?,?)',id,merchant,clock())
      return {}
    }
    if(d.action==='auto')return enable(d.id)
    if(d.action==='pause'){
      const result=await base()
      const plan=record(d.id,'subscriptions'),customer=record(plan.customer,'customers')
      if(d.paused)set(d.id,null)
      else if(customer&&!stopped(merchant,customer.email))set(d.id,clock())
      return result
    }
    if(d.action==='manual'){run('DELETE FROM schedules WHERE id=? AND merchant=?',d.id,merchant);return {}}
    if(d.action==='resend'){
      const schedule=get('SELECT * FROM schedules WHERE id=? AND merchant=? AND due IS NOT NULL',d.id,merchant),bill=schedule&&latest(d.id)
      check(bill&&!['paid','revoked'].includes(lookup(merchant,bill.invoice)?.status),409,'No open invoice')
      check(!bill.mailed||bill.mails<3&&clock()-bill.mailed>=hour,429,'Mail already sent')
      run('UPDATE bills SET mailed=NULL WHERE invoice=?',bill.invoice)
      set(d.id,clock())
      return {}
    }
    if(d.action==='advance')check(!get('SELECT 1 FROM schedules WHERE id=?',d.id),409,'Schedule changed')
    if(!d.action&&d.auto===true){
      check(env.RESEND_API_KEY,503,'Email unavailable')
      const customer=typeof d.customer==='string'&&record(d.customer,'customers')
      check(!customer||!stopped(merchant,customer.email),409,'Customer stopped automatic invoices')
      const made=await base()
      enable(made.id)
      return made
    }
    return base()
  }

  // The customer's side, opened from the mail. The token names one subscription and nothing else.
  function customer({token,action}){
    const [id,proof]=typeof token==='string'&&/^[a-f0-9]{48}\.[a-f0-9]{32}$/.test(token)?token.split('.'):[]
    check(id&&timingSafeEqual(Buffer.from(proof),Buffer.from(mac(id))),404,'Not found')
    const plan=record(id,'subscriptions'),person=plan&&record(plan.customer,'customers')
    check(person,404,'Not found')
    const theirs="id IN (SELECT id FROM business WHERE merchant=? AND kind='subscriptions' AND json_extract(data,'$.customer')=?)"
    if(action==='stop'){
      run('INSERT OR IGNORE INTO mail_stops VALUES(?,?,?)',plan.merchant,person.email,clock())
      run("UPDATE schedules SET due=NULL,note='stopped' WHERE "+theirs,plan.merchant,person.id)
    }
    if(action==='resume'){
      run('DELETE FROM mail_stops WHERE merchant=? AND email=?',plan.merchant,person.email)
      run("UPDATE schedules SET due=?,note=NULL WHERE note='stopped' AND "+theirs,clock(),plan.merchant,person.id)
    }
    const bill=latest(id),invoice=bill&&lookup(plan.merchant,bill.invoice)
    return {shop:shop(plan.merchant),token:plan.token,units:plan.units,days:plan.days,next:plan.next,
      active:!!get('SELECT 1 FROM schedules WHERE id=?',id),stopped:stopped(plan.merchant,person.email),
      bill:invoice?{id:invoice.id,period:bill.period,status:invoice.status,units:invoice.units}:null}
  }
  return {route,customer,flush,next,link}
}

const escape=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt()+';')
const dated=(at,locale)=>new Date(at).toLocaleDateString(locale,{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})
function money(units,token,comma){
  const digits=token==='KAS'?8:18,text=units.padStart(digits+1,'0')
  return text.slice(0,-digits)+comma+text.slice(-digits).replace(/0+$/,'').padEnd(2,'0')+' '+token
}
// Fixed wording: a merchant's own text never goes out under this address, except the shop name.
export function letter({shop,to,plan,period,invoice,manage}){
  const pay='https://pay.drackpay.online/checkout#'+invoice.id
  const network=invoice.token==='KAS'?'Kaspa Mainnet':'BNB Smart Chain (BEP-20)'
  const parts=(date,sum)=>[['Toko','Shop',shop],['Periode','Period',date],['Nominal','Amount',sum],['Jaringan','Network',network]]
  const id=parts(dated(period,'id-ID'),money(invoice.units,invoice.token,',')),en=parts(dated(period,'en-GB'),money(invoice.units,invoice.token,'.'))
  const intro=`Tagihan langganan Anda di ${shop} sudah terbit. Buka tagihan, lalu setujui pembayarannya dari dompet Anda sendiri.`
  const introEn=`Your subscription invoice from ${shop} is ready. Open it and approve the payment from your own wallet.`
  const safe='Tidak ada dana yang ditarik otomatis. DRACK Pay tidak pernah meminta seed phrase atau kunci privat. Nama toko diisi oleh penjual. Abaikan email ini jika Anda tidak mengenal toko ini.'
  const safeEn='Nothing is charged automatically. DRACK Pay never asks for a seed phrase or private key. The shop name is entered by the seller. Ignore this email if you do not know this shop.'
  // The last digits are the invoice's own, so the payment is recognised without a transaction ID.
  const own=invoice.price&&invoice.price!==invoice.units,exact=own?'Kirim nominal persis. Angka terakhirnya menandai tagihan ini.':'',exactEn=own?'Send the exact amount. Its last digits mark this invoice.':''
  const rows=(list,i)=>list.map(r=>`<tr><td style="padding:6px 16px 6px 0;color:#5c5b57">${r[i]}</td><td style="padding:6px 0;font-weight:600">${escape(r[2])}</td></tr>`).join('')
  return {from:'DRACK Pay <noreply@drackpay.online>',to:[to],subject:`Tagihan ${shop} · ${dated(period,'id-ID')}`,
    text:[intro,'',...id.map(r=>r[0]+': '+r[2]),...(own?[exact]:[]),'','Buka tagihan: '+pay,'',safe,'Hentikan tagihan otomatis dari toko ini: '+manage,'','---','',
      introEn,'',...en.map(r=>r[1]+': '+r[2]),...(own?[exactEn]:[]),'','Open the invoice: '+pay,'',safeEn,'Stop automatic invoices from this shop: '+manage].join('\n'),
    html:`<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="margin:0;background:#f4f2ee;color:#151515;font:15px/1.55 Arial,sans-serif"><div style="max-width:520px;margin:auto;padding:24px 16px"><p style="font-weight:700;font-size:17px">DRACK Pay</p><div style="background:#fff;border:1px solid #e2dfd9;border-radius:12px;padding:24px"><p style="margin-top:0">${escape(intro)}</p><table style="border-collapse:collapse;font-size:14px">${rows(id,0)}</table>${own?'<p style="margin:10px 0 0;font-size:13px;color:#5c5b57">'+exact+'</p>':''}<p style="margin:22px 0"><a href="${pay}" style="display:inline-block;background:#151515;color:#fff;text-decoration:none;font-weight:600;border-radius:8px;padding:12px 20px">Buka tagihan</a></p><p style="color:#5c5b57;font-size:13px;margin-bottom:0">${safe}</p></div><div lang="en" style="padding:20px 24px;font-size:14px;color:#5c5b57"><p>${escape(introEn)} <a href="${pay}" style="color:#151515">Open the invoice</a>.</p><table style="border-collapse:collapse;font-size:13px">${rows(en,1)}</table>${own?'<p style="font-size:13px">'+exactEn+'</p>':''}<p style="font-size:13px">${safeEn}</p></div><p style="padding:0 24px;font-size:13px"><a href="${manage}" style="color:#5c5b57">Hentikan tagihan otomatis dari toko ini / Stop automatic invoices</a></p></div></body></html>`}
}

import {randomBytes} from 'node:crypto'
import {consentVersion,declines,fields,isIdentity,steps} from '../verification-spec.js'
import {partner} from './services.js'

const terminal=status=>['rejected','cancelled'].includes(status)
const table="kind='services' AND json_extract(data,'$.service') IN ('KYC','KYB')"
const sqlForMerchant=table+' AND merchant=?'

// Identity dossiers live next to legacy KYB applications but are never serialized
// by the general services API. Only the applicant and platform owner have access.
export function verification(db,check,env,frozen){
  const sql=s=>db.prepare(s)
  function profile(service,input,at){
    const spec=fields(service)
    const allowed=['service','id','action','revision','consent','declaration',...spec.map(([key])=>key)]
    check(Object.keys(input).every(k=>allowed.includes(k))&&input.service===service,400,'Invalid verification data')
    check(input.consent===consentVersion&&input.declaration===true,400,'Consent required')
    const result={consent:consentVersion,declaredAt:at}
    for(const [key,,choices] of spec){
      const value=input[key]
      check(typeof value==='string',400,'Invalid verification data')
      if(key==='name'){
        const clean=value.normalize('NFKC').trim()
        const allowedName=service==='KYC'?/^[\p{L}\p{M}\p{Zs}.'’·,ʼ‐-]+$/u:/^[\p{L}\p{M}\p{Zs}\p{Nd}.'’·,&()/‐-]+$/u
        check(clean.length<=80&&/\p{L}/u.test(clean)&&allowedName.test(clean)&&
          !/(?:\p{Nd}[^\p{Nd}]*){6}/u.test(clean)&&!/(?:www\.|\.[a-z]{2,}$)/i.test(clean),400,'Invalid legal name')
        result.name=clean
      }else{
        check(Array.isArray(choices)?choices.includes(value):Object.hasOwn(choices,value),400,'Invalid verification data')
        result[key]=value
      }
    }
    return result
  }
  function read(row){
    const d=JSON.parse(row.data)
    // Preserve the chronology of older KYB records. Require the new declaration
    // before these can move to review or link out to a provider.
    const legacy=!d.profile&&!terminal(d.status)
    return {service:d.service,revision:d.revision??0,status:legacy?'needs_info':d.status,
      ...(legacy?{legacy:true,profile:{name:d.name,country:d.country}}:d.profile&&{profile:d.profile}),
      history:(d.history??[{at:row.created,status:'pending'}]).map(({at,status,reason,reasons,changed})=>
        ({at,status,...(reason&&{reason}),...(reasons&&{reasons}),...(changed&&{changed})})),
      ...(d.unread===true&&{unread:true}),
      ...(d.destination&&{destination:d.destination})}
  }
  function list(shop,owner,id){
    if(owner&&id!==null){
      check(/^[a-f0-9]{48}$/.test(id),400,'Invalid verification data')
    }
    const rows=shop===null
      ? sql(`SELECT b.*,m.name,f.at frozenAt FROM (SELECT * FROM business WHERE ${table}) b
          JOIN merchants m ON b.merchant=m.id LEFT JOIN merchant_freezes f ON f.merchant=m.id WHERE (? IS NULL OR b.id=?) ORDER BY b.created DESC`).all(id,id)
      : sql(`SELECT * FROM business WHERE ${sqlForMerchant} ORDER BY created DESC,rowid DESC`).all(shop)
    if(owner&&id!==null)check(rows.length===1,404,'Not found')
    const result=rows.map(row=>{
      const data=read(row),{service,status,profile,destination}=data
      if(owner&&id===null)return {id:row.id,merchant:row.merchant,shop:row.name,created:row.created,service,status}
      const channel=profile&&partner(env.SERVICE_PARTNERS,{service,country:profile.country})
      delete data.destination
      if(owner)delete data.unread
      if(status==='referral'&&channel&&channel.url===destination)data.partner=channel
      if(shop===null)Object.assign(data,{merchant:row.merchant,shop:row.name,frozen:row.frozenAt!=null,provider:channel?.host||null})
      return {id:row.id,created:row.created,...data}
    })
    if(owner&&id!==null){
      sql('INSERT INTO admin_events VALUES(?,?,?,?,?)').run(owner,id,'identity-view',rows[0].merchant,Date.now())
      return result[0]
    }
    return result
  }
  function modify(shop,input,owner){
    const now=Date.now()
    if(!owner&&input.action==='submit'){
      const {service}=input
      check(isIdentity(service)&&input.id===undefined&&input.revision===undefined,400,'Invalid verification data')
      const count=sql(`SELECT count(*) n FROM business WHERE ${sqlForMerchant} AND created>?`).get(shop,now-86400000).n
      check(count<10,429,'Application limit reached')
      check(!sql(`SELECT 1 FROM business WHERE ${sqlForMerchant} AND json_extract(data,'$.service')=?
        AND json_extract(data,'$.status') NOT IN ('cancelled','rejected')`).get(shop,service),409,'Application changed')
      const data={service,profile:profile(service,input,now),revision:0,status:'pending',history:[{at:now,status:'pending'}]}
      const id=randomBytes(24).toString('hex')
      sql("INSERT INTO business VALUES(?,?,'services',?,?)").run(id,shop,now,JSON.stringify(data))
      return {id,status:'pending'}
    }
    check(typeof input.id==='string',400,'Invalid verification data')
    const row=sql(`SELECT * FROM business WHERE ${table} AND id=? AND (? IS NULL OR merchant=?)`).get(input.id,shop,shop)
    check(row,404,'Not found')
    check(!frozen(row.merchant),423,'Merchant frozen')
    const data=read(row)
    check(data.revision===input.revision,409,'Application changed')
    // A read receipt cannot dismiss a correction request or a more recent decision.
    if(!owner&&input.action==='acknowledge'){
      check(data.status!=='needs_info',409,'Application changed')
      if(data.unread)sql("UPDATE business SET data=json_remove(data,'$.unread') WHERE id=? AND merchant=?").run(row.id,shop)
      return {status:data.status}
    }
    check(!terminal(data.status),409,'Application changed')
    let status,reason,reasons,changed
    delete data.unread
    delete data.destination
    if(owner){
      status=input.status
      check(steps[data.status]?.includes(status),409,'Application changed')
      if(status==='needs_info'){
        const keys=fields(data.service).map(([key])=>key)
        reasons=input.reasons??[input.reason]
        check(Array.isArray(reasons)&&reasons.length>0&&reasons.length<=keys.length&&
          new Set(reasons).size===reasons.length&&reasons.every(key=>keys.includes(key)),400,'Review reason required')
        reason=reasons[0] // Clients that still show only one field.
      }
      if(status==='rejected'){
        check(typeof input.reason==='string'&&Object.hasOwn(declines,input.reason),400,'Review reason required')
        reason=input.reason
      }
      if(status==='ready')check(input.checked===true&&data.profile?.consent===consentVersion,400,'Review required')
      if(status==='referral'){
        const p=partner(env.SERVICE_PARTNERS,{service:data.service,country:data.profile.country})
        check(p&&p.host===input.provider,409,'Partner unavailable')
        data.destination=p.url
      }
    }else if(input.action==='cancel'){
      status='cancelled'
    }else{
      check(input.action==='resubmit'&&data.status==='needs_info',409,'Application changed')
      const updated=profile(data.service,input,now)
      // Keep only field names in the history, never previous personal data.
      changed=fields(data.service).map(([key])=>key).filter(key=>data.profile[key]!==updated[key])
      data.profile=updated
      status='pending'
    }
    delete data.legacy
    if(terminal(status))delete data.profile
    check(data.revision<100||terminal(status),409,'Record limit reached')
    data.status=status
    data.revision++
    if(owner&&status!=='needs_info')data.unread=true
    data.history.push({at:now,status,...(reason&&{reason}),...(reasons&&{reasons}),...(changed&&{changed})})
    sql('UPDATE business SET data=? WHERE id=?').run(JSON.stringify(data),row.id)
    if(owner)sql('INSERT INTO admin_events VALUES(?,?,?,?,?)').run(owner,row.id,data.service+'-'+status,row.merchant,now)
    return {status}
  }
  return (shop,input,owner=null,id=null)=>{
    check(owner?shop===null:typeof shop==='string'&&shop.length>0,403,'Access denied')
    if(!owner)check(!frozen(shop),423,'Merchant frozen')
    return input?db.transactionSync(()=>modify(shop,input,owner)):list(shop,owner,id)
  }
}

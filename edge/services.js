import {randomBytes} from 'node:crypto'

const services=['Card','Bank','Advance','CrossBorder','Automatic','Batch','FiatSell']
const closed=['cancelled','rejected']
const reviewSteps={
  pending:['review','needs_info','waiting','rejected'],
  review:['needs_info','waiting','rejected','referral'],
  waiting:['review','needs_info','rejected','referral'],
  referral:['review']
}

// An operator-configured, public onboarding page only. Never forward merchant
// data, persist a user-provided URL, or treat a referral as partner approval.
export function partner(config,{service,country}){
  try{
    const source=typeof config==='string'?JSON.parse(config):config
    const url=new URL(source[service][country])
    if(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&!url.search&&!url.hash)
      return {url:url.href,host:url.hostname}
  }catch{}
  return null
}

export function applications(db,check,env,frozen){
  const sql=s=>db.prepare(s)
  function read(row){
    const data=JSON.parse(row.data)
    // Old applications only stored the current status. Never backdate an admin decision.
    return {...data,revision:data.revision??0,history:data.history??[{status:'pending',at:row.created}]}
  }
  function list(shop){
    const rows=sql(`SELECT b.*,m.name,f.at frozenAt FROM business b JOIN merchants m ON b.merchant=m.id
      LEFT JOIN merchant_freezes f ON b.merchant=f.merchant
      WHERE b.kind='services' AND coalesce(json_extract(b.data,'$.service'),'') NOT IN ('KYC','KYB') AND (? IS NULL OR b.merchant=?) ORDER BY b.created DESC,b.rowid DESC`).all(shop,shop)
    return rows.map(row=>{
      const {id,name,created}=row,data=read(row)
      const channel=partner(env.SERVICE_PARTNERS,data)
      if(data.status==='referral'&&channel?.url===data.destination)data.partner=channel
      delete data.destination
      if(shop!==null)return {id,created,...data}
      return {id,name,created,data,frozen:row.frozenAt!=null,provider:channel?.host||null}
    })
  }
  const clean=(value,limit,min=1)=>{
    check(typeof value==='string'&&value.trim().length>=min&&value.length<=limit&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value),400,'Invalid application details')
    return value.trim()
  }
  function details(input){
    const name=clean(input.name,80),country=input.country
    check(typeof country==='string'&&/^[A-Z]{2}$/.test(country)&&!['XX','ZZ'].includes(country),400,'Check service and country')
    return {name,country}
  }
  function create(shop,input){
    const {service}=input
    check(services.includes(service),400,'Check service and country')
    const current=sql("SELECT data FROM business WHERE kind='services' AND coalesce(json_extract(data,'$.service'),'') NOT IN ('KYC','KYB') AND merchant=?").all(shop)
    check(current.length<1000,409,'Record limit reached')
    check(!current.some(row=>{
      const old=JSON.parse(row.data)
      return old.service===service&&!closed.includes(old.status)
    }),409,'Check service and country')
    const id=randomBytes(24).toString('hex'),at=Date.now()
    const data={...details(input),service,status:'pending',revision:0,history:[{status:'pending',at,name:input.name.trim(),country:input.country}]}
    sql("INSERT INTO business VALUES(?,?,'services',?,?)").run(id,shop,at,JSON.stringify(data))
    return {id}
  }
  function change(shop,input,owner){
    check(typeof input.id==='string',400,'Invalid application details')
    const row=sql("SELECT * FROM business WHERE kind='services' AND coalesce(json_extract(data,'$.service'),'') NOT IN ('KYC','KYB') AND id=? AND (? IS NULL OR merchant=?)").get(input.id,shop,shop)
    check(row,404,'Not found')
    check(!frozen(row.merchant),423,'Merchant frozen')
    const data=read(row),at=Date.now()
    check(!closed.includes(data.status)&&input.revision===data.revision,409,'Application changed')
    let status,note=''
    if(owner){
      status=input.status
      check(reviewSteps[data.status]?.includes(status),409,'Application changed')
      if(['needs_info','rejected'].includes(status)||input.note)note=clean(input.note,240,3)
      if(status==='referral'){
        const p=partner(env.SERVICE_PARTNERS,data)
        check(p&&input.provider===p.host,409,'Partner unavailable')
        data.destination=p.url
      }else delete data.destination
    }else if(input.action==='cancel'){
      status='cancelled'
    }else{
      check(input.action==='resubmit'&&data.status==='needs_info',409,'Application changed')
      Object.assign(data,details(input))
      note=clean(input.note,240,3)
      status='pending'
    }
    check(data.revision<100||status==='cancelled',409,'Record limit reached')
    data.revision++
    data.history.push({status,at,note,...(status==='pending'?{name:data.name,country:data.country}:{})})
    data.status=status
    sql('UPDATE business SET data=? WHERE id=?').run(JSON.stringify(data),row.id)
    if(owner)sql('INSERT INTO admin_events VALUES(?,?,?,?,?)').run(owner,row.id,status,row.merchant,at)
    return {ok:true}
  }
  return (shop,input,owner=null)=>{
    check(owner?shop===null:typeof shop==='string'&&shop.length>0,403,'Access denied')
    if(!input)return list(shop)
    return db.transactionSync(()=>{
      if(!owner&&input.id===undefined&&input.action===undefined)return create(shop,input)
      return change(shop,input,owner)
    })
  }
}

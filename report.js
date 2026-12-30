// Read-only figures for the merchant dashboard.
// Amounts stay in the token's smallest unit, as strings. Different tokens are never added
// together. Cloudflare uses BSC for USDT. Local test tokens stay separate.

const DAY=86400000
const states=['pending','underpaid','confirming','paid','overpaid','revoked']
const PERIODS=[7,30,90]

function reject(message){
  throw Object.assign(new Error(message),{status:400})
}
const sum=values=>values.reduce((total,value)=>total+BigInt(value),0n)

// Money that has actually arrived and is confirmed, dated by when it was seen.
// A partial payment counts here even though its invoice is not paid yet.
export function receipts(row){
  if(row.payments)return row.payments.filter(p=>p.status==='confirmed').map(p=>({at:p.seen,units:p.amount,tx:p.tx}))
  return row.status==='paid'||row.status==='revoked'&&row.paidAt?[{at:row.paidAt,units:row.units,tx:row.tx}]:[]
}
const missing=row=>row.missing??(row.status==='pending'?row.units:'0')
const excess=row=>row.excess??'0'
const unconfirmed=row=>row.payments
  ?sum(row.payments.filter(p=>p.status!=='confirmed').map(p=>p.amount))
  :row.status==='confirming'?BigInt(row.units):0n

function calendar(zone){
  let format
  try{format=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'})}
  catch{reject('Invalid time zone')}
  return at=>format.format(at)
}
// The last n calendar days, oldest first. Date-only arithmetic, so a clock change cannot skip a day.
function lastDays(count,dayOf,now){
  const today=Date.parse(dayOf(now)+'T00:00:00Z')
  return Array.from({length:count},(_,i)=>new Date(today-(count-1-i)*DAY).toISOString().slice(0,10))
}
function period(value){
  const days=Number(value)
  return PERIODS.includes(days)?days:reject('Invalid period')
}

export function summarize(rows,assets,{days,zone,now=Date.now()}){
  const dayOf=calendar(zone),dates=lastDays(days,dayOf,now),index=new Map(dates.map((d,i)=>[d,i]))
  return {
    dates,
    assets:assets.map(asset=>{
      const own=rows.filter(r=>r.token===asset.token)
      const daily=dates.map(()=>0n)
      let payments=0
      for(const r of own)for(const {at,units} of receipts(r)){
        const i=index.get(dayOf(at))
        if(i===undefined)continue
        daily[i]+=BigInt(units)
        payments++
      }
      const open=own.filter(r=>BigInt(missing(r))>0n),waiting=own.filter(r=>unconfirmed(r)>0n)
      return {...asset,payments,received:String(sum(daily)),daily:daily.map(String),
        open:{count:open.length,units:String(sum(open.map(missing)))},
        confirming:{count:waiting.length,units:String(sum(waiting.map(unconfirmed)))}}
    }),
    review:rows.filter(r=>r.status==='underpaid'||excess(r)!=='0'||r.status==='revoked'&&receipts(r).length)
  }
}

export function search(rows,params,now=Date.now(),cursor=r=>r.id){
  const token=params.get('token')||'',status=params.get('status')||'',q=(params.get('q')||'').trim().toLowerCase()
  const before=params.get('before')||'',limit=Number(params.get('limit')||50)
  if(status&&!states.includes(status))reject('Invalid status')
  if(!Number.isInteger(limit)||limit<1||limit>1000)reject('Invalid limit')
  if(q.length>120)reject('Search is too long')
  let since
  const from=params.get('from'),to=params.get('to')
  if(from!==null||to!==null){
    const valid=value=>{
      if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false
      const date=new Date(value+'T00:00:00Z')
      return Number.isFinite(+date)&&date.toISOString().slice(0,10)===value
    }
    if(!valid(from)||!valid(to)||from>to||params.get('days'))reject('Invalid date range')
    const dayOf=calendar(params.get('zone')||'UTC')
    since=at=>{
      const day=dayOf(at)
      return day>=from&&day<=to
    }
  }else if(params.get('days')){
    const dayOf=calendar(params.get('zone')||'UTC'),first=lastDays(period(params.get('days')),dayOf,now)[0]
    since=at=>dayOf(at)>=first
  }
  const found=rows.filter(r=>(!token||r.token===token)&&
    (!status||(status==='overpaid'?excess(r)!=='0':r.status===status))&&
    (!since||since(r.created))&&
    (!q||[r.id,r.orderRef,r.tx,r.recipient,...(r.payments||[]).map(p=>p.tx)].some(v=>v?.toLowerCase().includes(q))))
  // The cursor is the last invoice shown, so invoices created meanwhile do not shift the pages.
  const start=before?found.findIndex(r=>cursor(r)===before)+1:0
  if(before&&!start)reject('Invalid cursor')
  const items=found.slice(start,start+limit)
  const page={total:found.length,items,next:start+limit<found.length?cursor(items.at(-1)):null}
  if(params.get('totals')==='1'){
    const groups=new Map()
    for(const row of found){
      const key=JSON.stringify([row.chain,row.token])
      if(!groups.has(key))groups.set(key,{token:row.token,chain:row.chain,units:0n})
      groups.get(key).units+=BigInt(row.units)
    }
    page.totals=Array.from(groups.values(),g=>({...g,units:String(g.units)}))
  }
  return page
}

// A KAS transaction can pay multiple invoices, and one invoice can receive several transfers.
// The cursor therefore identifies a transaction and its invoice together.
export function payments(rows,params,now=Date.now()){
  if(params.get('status'))reject('Invalid status')
  const entries=rows.flatMap(row=>receipts(row).map(({at,units,tx})=>({
    id:row.id,orderRef:row.orderRef,tx,token:row.token,chain:row.chain,recipient:row.recipient,units,created:at
  })))
  entries.sort((a,b)=>b.created-a.created||a.id.localeCompare(b.id)||a.tx.localeCompare(b.tx))
  return search(entries,params,now,r=>r.id+':'+r.tx)
}

export function merchantReport({db,chain,address,contract,kas,kaspa,owner=()=>null,merchant=false,bscRows=null}){
  const assets=[
    ...(kaspa.length||bscRows?[{token:'KAS',chain:'kaspa-mainnet',real:true}]:[]),
    ...(bscRows?[{token:'USDT',chain:'0x38',real:true}]:[]),
    ...(contract?['USDT','USDC'].map(token=>({token,chain,real:false})):[])
  ]
  function invoices(){
    const rows=merchant?[]:db.prepare(`SELECT *,EXISTS(SELECT 1 FROM stable_candidates WHERE invoice=id) AS submitted
      FROM stable_invoices WHERE chain=? AND recipient=? AND contract=?`).all(chain,address,contract)
      .map(({requestId,submitted,...row})=>({...row,status:row.paidAt?'paid':submitted?'confirming':'pending'}))
    // -1 is SQLite's "no limit": totals must cover every invoice, not the latest 100.
    return rows.concat(kaspa.length?kas.list(-1,kaspa):[],bscRows?bscRows():[]).sort((a,b)=>b.created-a.created||(a.id<b.id?1:-1))
  }
  function kaspaAddresses(){
    const used=db.prepare('SELECT recipient FROM kas_invoices').all().map(r=>r.recipient)
    return {total:kaspa.length,free:kaspa.filter(a=>!used.includes(a)).length,
      // Invoices on addresses no longer in KASPA_ADDRESSES are left out of every figure; say how many.
      retired:merchant?0:used.filter(a=>!owner(a)&&!kaspa.includes(a)).length}
  }
  return path=>{
    const {pathname,searchParams:params}=new URL(path,'http://localhost')
    if(pathname==='/api/report/payments')return payments(invoices(),params)
    if(pathname==='/api/report/invoices')return search(invoices(),params)
    if(pathname!=='/api/report')throw Object.assign(new Error('Not found'),{status:404})
    const rows=invoices(),days=period(params.get('days')||30)
    const {review,...figures}=summarize(rows,assets,{days,zone:params.get('zone')||'UTC'})
    return {...figures,days,invoices:rows.length,latest:rows.slice(0,8),
      review:{count:review.length,items:review.slice(0,8)},
      kaspa:kaspa.length||bscRows?kaspaAddresses():null}
  }
}

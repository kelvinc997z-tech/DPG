import {randomBytes} from 'node:crypto'
import {getAddress} from 'ethers/address'
import {atomic} from './atomic.js'
import {payable,pace,watchable,isDust,transferStore} from './match.js'

// Binance-Peg BSC-USD, 18 decimals. Never accept token metadata from a client.
export const BSC_USDT='0x55d398326f99059fF775485246999027B3197955'
const chain='0x38',required=15
const transfer='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const nodes=['https://bsc-rpc.publicnode.com','https://bsc-dataseed.bnbchain.org']
// Transfers are found in the event log of the first node: BNB Chain turned eth_getLogs off on its
// own. A find is only a hint. Both nodes must then confirm it, so one node cannot invent a payment.
// PublicNode refuses blocks more than about 10,000 (75 minutes) behind the newest one.
const DEPTH=9000,OVERLAP=400,LONGEST=30*60000
const hashPattern=/^0x[0-9a-f]{64}$/i
function check(ok,status,message){
  if(!ok)throw Object.assign(Error(message),{status})
}
export function validBscAddress(address){
  if(typeof address!=='string'||!/^0x[0-9a-fA-F]{40}$/.test(address))return false
  try{
    const normalized=getAddress(address)
    return normalized!==BSC_USDT&&BigInt(normalized)>0xffffn&&BigInt(normalized)!==0xdeadn
  }catch{return false}
}

async function rpc(node,method,...params){
  try{
    const response=await fetch(node,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})})
    if(response.ok){
      const payload=await response.json()
      if(payload?.jsonrpc==='2.0'&&payload.id===1&&!payload.error&&'result' in payload)return payload.result
    }
  }catch{}
  check(false,503,'BNB Smart Chain RPC unavailable')
}
function number(value){
  check(typeof value==='string'&&/^0x[0-9a-f]+$/i.test(value)&&Number.isSafeInteger(Number(value)),503,'Invalid block data')
  return Number(value)
}
async function head(node){
  const [network,height]=await Promise.all([rpc(node,'eth_chainId'),rpc(node,'eth_blockNumber')])
  check(network===chain&&number(height)>0,503,'Invalid BNB Smart Chain network')
  return number(height)
}

const topic=address=>'0x'+address.slice(2).padStart(64,'0')
// What one node says a transaction paid to an address, once it is deep enough.
async function evidence(node,recipient,tx){
  const [height,r]=await Promise.all([head(node),rpc(node,'eth_getTransactionReceipt',tx)])
  check(r,425,'Waiting for BNB Smart Chain transaction')
  check(r.transactionHash===tx&&r.status==='0x1'&&Array.isArray(r.logs),409,'Expected a successful direct USDT transfer')
  const block=number(r.blockNumber)
  check(height-block+1>=required,425,'Waiting for BNB Smart Chain confirmations')
  const canonical=await rpc(node,'eth_getBlockByNumber',r.blockNumber,false)
  check(canonical&&hashPattern.test(canonical.hash)&&canonical.hash===r.blockHash&&
    number(canonical.number)===block&&canonical.transactions?.[number(r.transactionIndex)]===tx,503,'Block not canonical')
  const events=r.logs.filter(log=>log.address?.toLowerCase()===BSC_USDT.toLowerCase()&&log.topics?.[0]===transfer)
  check(events.every(log=>log.removed===false&&log.transactionHash===tx&&log.blockHash===r.blockHash&&
    log.blockNumber===r.blockNumber&&log.transactionIndex===r.transactionIndex&&log.topics.length===3&&
    hashPattern.test(log.data)),409,'USDT transfer does not match invoice')
  const to=topic(recipient)
  const amount=events.filter(log=>log.topics[2]===to&&log.topics[1]!==to).reduce((n,log)=>n+BigInt(log.data),0n)
  check(amount>0n,409,'USDT transfer does not match invoice')
  // A plain transfer from a wallet. Anything routed through another contract is left to the merchant.
  const direct=r.to?.toLowerCase()===BSC_USDT.toLowerCase()&&validBscAddress(r.from)&&
    events.length===1&&events[0].topics[1]===topic(r.from.toLowerCase())
  return {block,blockHash:canonical.hash,at:number(canonical.timestamp)*1000,amount:String(amount),direct}
}
async function agreed(recipient,tx){
  const [a,b]=await Promise.all(nodes.map(node=>evidence(node,recipient,tx)))
  check(JSON.stringify(a)===JSON.stringify(b),503,'BNB Smart Chain nodes disagree')
  return a
}

export function bscStore(db,transfers=transferStore(db)){
  db.exec(`CREATE TABLE IF NOT EXISTS bsc_invoices(
    id TEXT PRIMARY KEY, merchant TEXT NOT NULL, requestId TEXT NOT NULL, recipient TEXT NOT NULL,
    units TEXT NOT NULL, orderRef TEXT, created INTEGER NOT NULL, startBlock INTEGER NOT NULL,
    tx TEXT UNIQUE, blockHash TEXT, paidAt INTEGER, UNIQUE(merchant,requestId))`)
  const columns=table=>db.prepare('PRAGMA table_info('+table+')').all().map(c=>c.name)
  // price is what the merchant asked for and units what the payer sends, as for KAS orders.
  if(!columns('bsc_invoices').includes('price')){
    db.exec('ALTER TABLE bsc_invoices ADD COLUMN price TEXT')
    db.exec('ALTER TABLE bsc_invoices ADD COLUMN accepted INTEGER')
  }
  db.exec('CREATE INDEX IF NOT EXISTS bsc_amount ON bsc_invoices(recipient,units)')
  if(!columns('bsc_payments').length){
    db.exec(`CREATE TABLE bsc_payments(invoice TEXT NOT NULL,tx TEXT NOT NULL,amount TEXT NOT NULL,blockHash TEXT,
      seen INTEGER NOT NULL,PRIMARY KEY(invoice,tx))`)
    db.exec('INSERT INTO bsc_payments SELECT id,tx,units,blockHash,paidAt FROM bsc_invoices WHERE tx IS NOT NULL')
    db.exec('CREATE INDEX bsc_payment_tx ON bsc_payments(tx)')
  }
  // Shop addresses with recent orders. One log request covers them all, so there is one position.
  // Transfers up to start are not ours to record.
  if(!columns('bsc_watch').length){
    db.exec('CREATE TABLE bsc_watch(recipient TEXT PRIMARY KEY,start INTEGER NOT NULL,active INTEGER NOT NULL)')
    db.prepare('INSERT INTO bsc_watch SELECT recipient,MAX(startBlock),? FROM bsc_invoices WHERE paidAt IS NULL GROUP BY recipient').run(Date.now())
  }
  db.exec('CREATE TABLE IF NOT EXISTS bsc_scan(id INTEGER PRIMARY KEY,block INTEGER NOT NULL,at INTEGER NOT NULL)')
  const raw=id=>db.prepare('SELECT * FROM bsc_invoices WHERE id=?').get(id)
  const paid=id=>db.prepare('SELECT * FROM bsc_payments WHERE invoice=? ORDER BY seen,rowid').all(id)
  const sum=rows=>rows.reduce((n,p)=>n+BigInt(p.amount),0n)
  function view(row){
    if(!row)return
    const {requestId,startBlock,accepted,...invoice}=row
    const payments=paid(row.id),units=BigInt(row.units),received=sum(payments)
    return {...invoice,price:row.price??row.units,auto:!!row.price,accepted:!!accepted,token:'USDT',chain,contract:BSC_USDT,required,
      tx:payments[0]?.tx??null,blockHash:payments[0]?.blockHash??null,
      status:row.paidAt?'paid':received?'underpaid':'pending',received:String(received),
      missing:String(received<units&&!accepted?units-received:0n),excess:String(received>units?received-units:0n),
      payments:payments.map(p=>({tx:p.tx,amount:p.amount,seen:p.seen,status:'confirmed',confirmations:required}))}
  }
  const get=id=>view(raw(id))
  const list=merchant=>db.prepare('SELECT * FROM bsc_invoices WHERE merchant=? ORDER BY created DESC,rowid DESC').all(merchant).map(view)
  async function create(merchant,rid,price,orderRef=null,recipient,guard=()=>{}){
    check(typeof price==='string'&&/^[1-9][0-9]{0,76}$/.test(price),400,'Invalid USDT units')
    check(validBscAddress(recipient),400,'Invalid BNB Smart Chain recipient')
    recipient=recipient.toLowerCase()
    function existing(){
      const saved=db.prepare('SELECT * FROM bsc_invoices WHERE merchant=? AND requestId=?').get(merchant,rid)
      if(saved)check((saved.price??saved.units)===price&&saved.recipient===recipient&&saved.orderRef===orderRef,409,'Idempotency key already used')
      return view(saved)
    }
    const previous=existing()
    if(previous)return previous
    const floor=Math.max(...await Promise.all(nodes.map(head)))
    return atomic(db,()=>{
      const prev=existing()
      if(prev)return prev
      guard()
      const units=payable(price,18,n=>db.prepare('SELECT 1 FROM bsc_invoices WHERE recipient=? AND units=?').get(recipient,n))
      const id='0x'+randomBytes(32).toString('hex'),now=Date.now()
      db.prepare('INSERT INTO bsc_invoices(id,merchant,requestId,recipient,units,price,orderRef,created,startBlock) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(id,merchant,rid,recipient,units,price,orderRef,now,floor)
      attend(recipient,floor)
      return get(id)
    })
  }
  const orders=(where,...args)=>db.prepare('SELECT * FROM bsc_invoices WHERE '+where).all(...args)
  // The one order that asked for exactly this amount, or whose remainder it is. See kaspa.js.
  function match(recipient,{amount,block,at,direct},claim){
    if(!direct)return
    const same=orders('recipient=? AND units=?',recipient,amount)
    const rest=orders('recipient=? AND paidAt IS NULL AND EXISTS(SELECT 1 FROM bsc_payments WHERE invoice=bsc_invoices.id)',recipient)
      .filter(o=>view(o).missing===amount)
    const found=same.length+rest.length===1?same[0]??rest[0]:same.find(o=>o.id===claim)
    if(!found||found.paidAt||block<=found.startBlock||at<Math.floor(found.created/1000)*1000||(!found.price&&found.id!==claim))return
    return rest.includes(found)||!paid(found.id).length?found.id:undefined
  }
  function pay(id,{tx,amount,blockHash},accept=false){
    const now=Date.now()
    db.prepare('INSERT INTO bsc_payments VALUES(?,?,?,?,?)').run(id,tx,amount,blockHash,now)
    db.prepare('UPDATE bsc_invoices SET tx=?,blockHash=? WHERE id=? AND tx IS NULL AND NOT EXISTS(SELECT 1 FROM bsc_invoices WHERE tx=?)').run(tx,blockHash,id,tx)
    const full=sum(paid(id))>=BigInt(raw(id).units)
    if(full||accept)db.prepare('UPDATE bsc_invoices SET paidAt=?,accepted=? WHERE id=?').run(now,full?null:1,id)
  }
  const usedBy=(recipient,tx)=>db.prepare(`SELECT p.invoice FROM bsc_payments p JOIN bsc_invoices i ON i.id=p.invoice
    WHERE p.tx=? AND i.recipient=?`).get(tx,recipient)?.invoice
  // Books a transfer both nodes confirmed: to its order, or to the list the merchant settles.
  function book(recipient,tx,proof,claim){
    return atomic(db,()=>{
      const used=usedBy(recipient,tx)
      if(used)return used
      const known=transfers.get(recipient,tx)
      if(known?.invoice||known?.ignored)return
      const id=match(recipient,proof,claim)
      const start=db.prepare('SELECT start FROM bsc_watch WHERE recipient=?').get(recipient)?.start??Infinity
      if(known||id||(proof.block>start&&!isDust(proof.amount,18)))transfers.add({recipient,tx,token:'USDT',...proof})
      if(!id)return
      pay(id,{tx,...proof})
      transfers.settle(recipient,tx,id)
      return id
    })
  }
  async function verify(invoice,hash,notify){
    check(typeof hash==='string'&&hashPattern.test(hash),400,'Invalid BNB Smart Chain transaction hash')
    const tx=hash.toLowerCase(),row=raw(invoice.id)
    check(row,404,'Invoice not found')
    const mine=()=>paid(row.id).some(p=>p.tx===tx)
    if(!mine()){
      check(!row.paidAt,409,'Invoice already paid')
      const proof=await agreed(row.recipient,tx)
      check(proof.block>row.startBlock&&proof.at>=Math.floor(row.created/1000)*1000,409,'Transfer predates invoice')
      const id=book(row.recipient,tx,proof,row.id)
      if(id&&id!==row.id)notify?.(get(id))
      check(mine(),409,id?'Transfer already claimed':proof.direct?'USDT transfer does not match invoice':'Expected a successful direct USDT transfer')
    }
    return get(row.id)
  }

  const viewed=new Map()
  function attend(recipient,start){
    const now=Date.now(),w=db.prepare('SELECT * FROM bsc_watch WHERE recipient=?').get(recipient)
    // An address that was at rest starts afresh, so older transfers are not brought up.
    if(!w||!watchable(w.active,now))db.prepare('INSERT OR REPLACE INTO bsc_watch VALUES(?,?,?)').run(recipient,start,now)
    else if(now-w.active>400000)db.prepare('UPDATE bsc_watch SET active=? WHERE recipient=?').run(now,recipient)
  }
  function watch(row){
    if(row.paidAt)return
    viewed.set(row.recipient,Date.now())
    attend(row.recipient,raw(row.id).startBlock)
  }
  const shops=now=>db.prepare('SELECT * FROM bsc_watch').all().filter(w=>watchable(w.active,now))
  // When the next round is due, or null while there is nothing to wait for.
  function next(){
    const now=Date.now(),active=shops(now).map(w=>Math.max(w.active,viewed.get(w.recipient)||0))
    const last=db.prepare('SELECT at FROM bsc_scan WHERE id=1').get()?.at||0
    const times=[transfers.nextUnverified(),active.length?last+pace(now-Math.max(...active),LONGEST):null].filter(at=>at!==null)
    return times.length?Math.min(...times):null
  }
  let span=DEPTH
  async function find(tip){
    const now=Date.now(),list=shops(now).sort((a,b)=>b.active-a.active).slice(0,500)
    if(!list.length)return
    const starts=new Map(list.map(w=>[topic(w.recipient),w.start]))
    const last=db.prepare('SELECT block FROM bsc_scan WHERE id=1').get()?.block??0,safe=tip-required+1
    // Read the last blocks twice: a node that answers a little behind the others leaves them out.
    // After a pause longer than DEPTH the blocks in between are out of reach. The TX ID still works.
    let from=Math.max(last-OVERLAP,Math.min(...starts.values())+1,tip-DEPTH)
    for(let i=0;i<2&&from<=safe;i++){
      const to=Math.min(from+span-1,safe)
      let logs
      try{logs=await rpc(nodes[0],'eth_getLogs',{address:BSC_USDT,fromBlock:'0x'+from.toString(16),toBlock:'0x'+to.toString(16),
        topics:[transfer,null,[...starts.keys()]]})}
      catch(e){span=Math.max(500,Math.floor(span/2));throw e}
      check(Array.isArray(logs),503,'Invalid log data')
      atomic(db,()=>{
        for(const log of logs){
          const start=starts.get(log.topics?.[2]),tx=log.transactionHash
          if(start===undefined||log.address?.toLowerCase()!==BSC_USDT.toLowerCase()||log.removed||!hashPattern.test(tx)||
            !hashPattern.test(log.data)||log.topics[1]===log.topics[2]||number(log.blockNumber)<=start)continue
          const recipient='0x'+log.topics[2].slice(26),amount=String(BigInt(log.data))
          if(usedBy(recipient,tx)||(isDust(amount,18)&&!orders('recipient=? AND units=?',recipient,amount).length))continue
          transfers.found({recipient,tx,token:'USDT',amount,block:number(log.blockNumber)})
        }
        db.prepare('INSERT OR REPLACE INTO bsc_scan VALUES(1,?,?)').run(to,Date.now())
      })
      from=to+1
    }
    span=DEPTH
  }
  let sweeping=false
  // Called by a server timer. At most 24 calls: two for the height, two for logs, and eight for
  // each transfer that the nodes have to confirm.
  async function sweep(notify,limit=2){
    const at=next()
    if(sweeping||at===null||at>Date.now())return
    sweeping=true
    try{
      let failed
      try{await find(await head(nodes[0]))}
      catch(e){
        failed=e
        db.prepare('INSERT INTO bsc_scan VALUES(1,0,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at').run(Date.now())
      }
      for(const t of transfers.unverified(Date.now(),limit)){
        try{
          const id=book(t.recipient,t.tx,await agreed(t.recipient,t.tx))
          if(id)notify?.(get(id))
        }catch(e){
          // Refused by the nodes, or unconfirmed for a day: it was not a payment.
          if(e.status===409||Date.now()-t.seen>86400000)transfers.remove(t)
          else transfers.retry(t)
        }
      }
      if(failed)throw failed
    }finally{sweeping=false}
  }
  // The merchant's own decision about a transfer that fits no order.
  function accept(id){
    const row=raw(id)
    check(row&&!row.paidAt&&paid(id).length,409,'Order cannot be settled')
    db.prepare('UPDATE bsc_invoices SET paidAt=?,accepted=1 WHERE id=?').run(Date.now(),id)
    return get(id)
  }
  function assign(transfer,id,short){
    return atomic(db,()=>{
      const row=typeof id==='string'&&raw(id)
      check(row&&row.recipient===transfer.recipient,404,'Invoice not found')
      check(!row.paidAt,409,'Invoice already paid')
      pay(id,transfer,short)
      transfers.settle(transfer.recipient,transfer.tx,id)
      return get(id)
    })
  }
  const openAt=recipient=>orders('recipient=? AND paidAt IS NULL ORDER BY created DESC LIMIT 100',recipient).map(view)
  const paidWith=(recipient,units)=>orders('recipient=? AND units=? AND paidAt IS NOT NULL LIMIT 1',recipient,units)[0]?.orderRef??null
  return {create,get,list,verify,watch,sweep,next,assign,accept,openAt,paidWith}
}

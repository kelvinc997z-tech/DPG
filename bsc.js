import {createHash,randomBytes} from 'node:crypto'
import {getAddress} from 'ethers/address'
import {atomic} from './atomic.js'
import {revocation} from './revoke.js'
import {payable,near} from './match.js'

// Binance-Peg BSC-USD, 18 decimals. Never accept token metadata from a client.
export const BSC_USDT='0x55d398326f99059fF775485246999027B3197955'
const chain='0x38',required=15
// PublicNode refuses log searches that start much more than 9,800 blocks back, about 75 minutes.
// Each search repeats the last 400 blocks, in case a node answered before it had read them.
const REACH=9000,OVERLAP=400
const transfer='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const nodes=['https://bsc-rpc.publicnode.com','https://bsc-dataseed.bnbchain.org']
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
  const send=()=>fetch(node,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),
    headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})})
  try{
    let response=await send()
    // The public nodes count requests per address, which Workers share. One more try after a pause.
    if(response.status===429){
      await new Promise(resolve=>setTimeout(resolve,Math.min(Math.max(Number(response.headers.get('retry-after'))||1,1),3)*1000))
      response=await send()
    }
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
async function proof(node,row,tx){
  const [height,r]=await Promise.all([head(node),rpc(node,'eth_getTransactionReceipt',tx)])
  check(r,425,'Waiting for BNB Smart Chain transaction')
  check(r.transactionHash===tx&&r.status==='0x1'&&r.to?.toLowerCase()===BSC_USDT.toLowerCase()&&
    validBscAddress(r.from)&&r.from.toLowerCase()!==row.recipient,409,'Expected a successful direct USDT transfer')
  const block=number(r.blockNumber)
  check(block>row.startBlock,409,'Transfer predates invoice')
  check(height-block+1>=required,425,'Waiting for BNB Smart Chain confirmations')
  const [canonical,signed]=await Promise.all([rpc(node,'eth_getBlockByNumber',r.blockNumber,false),rpc(node,'eth_getTransactionByHash',tx)])
  const tag=row.senderKey?.startsWith('tag:')?row.senderKey.slice(4):''
  const input='0xa9059cbb'+topic(row.recipient).slice(2)+BigInt(row.units).toString(16).padStart(64,'0')+tag
  check(signed?.hash===tx&&signed.blockHash===r.blockHash&&signed.from?.toLowerCase()===r.from.toLowerCase()&&
    signed.to?.toLowerCase()===BSC_USDT.toLowerCase()&&signed.input?.toLowerCase()===input,409,'USDT order mismatch')
  check(canonical&&hashPattern.test(canonical.hash)&&canonical.hash===r.blockHash&&
    number(canonical.number)===block&&canonical.transactions?.[number(r.transactionIndex)]===tx,503,'Block not canonical')
  check(number(canonical.timestamp)>=Math.floor(row.created/1000),409,'Transfer predates invoice')
  const events=r.logs?.filter(log=>log.address?.toLowerCase()===BSC_USDT.toLowerCase()&&log.topics?.[0]===transfer)
  const log=events?.[0]
  check(events?.length===1&&log.removed===false&&log.transactionHash===tx&&log.blockHash===r.blockHash&&
    log.blockNumber===r.blockNumber&&log.transactionIndex===r.transactionIndex&&log.topics.length===3&&
    log.topics[1]===topic(r.from.toLowerCase())&&log.topics[2]===topic(row.recipient)&&
    hashPattern.test(log.data)&&BigInt(log.data)===BigInt(row.units),409,'USDT transfer does not match invoice')
  return {blockHash:canonical.hash,from:r.from.toLowerCase()}
}

// The same two independent RPC nodes must agree for both money in and money out.
async function confirmed(row,tx){
  const [a,b]=await Promise.all(nodes.map(node=>proof(node,row,tx)))
  check(a.blockHash===b.blockHash&&a.from===b.from,503,'BNB Smart Chain nodes disagree')
  return a
}

export async function bscPayoutProof({recipient,units,created},tx){
  check(typeof tx==='string'&&hashPattern.test(tx)&&validBscAddress(recipient),400,'Invalid TX ID')
  return confirmed({recipient:recipient.toLowerCase(),units,created,startBlock:0},tx.toLowerCase())
}

// ---- Money out, signed in the merchant's own browser wallet. One transaction can pay many
// people, so each payout is proven by its own transfer log instead of the whole transaction.

// What the nodes know of a wallet right before it is asked to sign.
export async function bscSender(from){
  const seen=await Promise.all(nodes.map(async node=>{
    const [height,count]=await Promise.all([head(node),rpc(node,'eth_getTransactionCount',from,'latest')])
    return {height,count:number(count)}
  }))
  return {block:Math.max(...seen.map(s=>s.height)),nonce:Math.max(...seen.map(s=>s.count))}
}
async function mined(node,height,tx,from){
  const r=await rpc(node,'eth_getTransactionReceipt',tx)
  if(!r)return null
  const block=number(r.blockNumber)
  if(height-block+1<required)return null
  const canonical=await rpc(node,'eth_getBlockByNumber',r.blockNumber,false)
  check(r.transactionHash===tx&&canonical&&hashPattern.test(canonical.hash)&&canonical.hash===r.blockHash&&
    number(canonical.number)===block&&canonical.transactions?.[number(r.transactionIndex)]===tx,503,'Block not canonical')
  const transfers=(r.logs||[]).filter(l=>l.address?.toLowerCase()===BSC_USDT.toLowerCase()&&l.topics?.length===3&&
    l.topics[0]===transfer&&l.topics[1]===topic(from)&&l.removed===false&&l.transactionHash===tx&&l.blockHash===r.blockHash&&hashPattern.test(l.data))
    .map(l=>({index:number(l.logIndex),to:'0x'+l.topics[2].slice(26),units:String(BigInt(l.data))}))
  return {tx,block,blockHash:canonical.hash,ok:r.status==='0x1',direct:r.from?.toLowerCase()===from,transfers}
}
// Final transactions of one wallet: the known hashes, and any transfer after `since` that is
// wanted. `searched` is the stretch of blocks in which nothing wanted can still be hidden.
export async function bscSent({from,since,known,wanted,budget}){
  const heights=await Promise.all(nodes.map(head)),safe=Math.min(...heights)-required+1
  const hashes=new Set(known),first=Math.max(since+1,safe-REACH),receipts=[]
  let searched=null
  if(safe>=first)try{
    const logs=await rpc(nodes[0],'eth_getLogs',{address:BSC_USDT,fromBlock:'0x'+first.toString(16),
      toBlock:'0x'+safe.toString(16),topics:[transfer,topic(from)]})
    check(Array.isArray(logs),503,'Invalid log data')
    for(const l of logs)if(l.topics?.length===3&&hashPattern.test(l.data)&&hashPattern.test(l.transactionHash)&&
      wanted('0x'+l.topics[2].slice(26),String(BigInt(l.data)),l.transactionHash.toLowerCase(),number(l.logIndex)))hashes.add(l.transactionHash.toLowerCase())
    searched={from:first,to:safe}
  }catch{}
  for(const tx of hashes){
    if(!budget--){searched=null;break}
    try{
      const [a,b]=await Promise.all(nodes.map((node,i)=>mined(node,heights[i],tx,from)))
      if(a&&b){
        check(JSON.stringify(a)===JSON.stringify(b),503,'BNB Smart Chain nodes disagree')
        receipts.push(a)
      }else if(!known.includes(tx))searched=null
    }catch{searched=null}
  }
  return {receipts:receipts.sort((a,b)=>a.block-b.block),searched}
}

export function bscStore(db,missed=()=>{}){
  db.exec(`CREATE TABLE IF NOT EXISTS bsc_invoices(
    id TEXT PRIMARY KEY, merchant TEXT NOT NULL, requestId TEXT NOT NULL, recipient TEXT NOT NULL,
    units TEXT NOT NULL, orderRef TEXT, created INTEGER NOT NULL, startBlock INTEGER NOT NULL,
    tx TEXT UNIQUE, blockHash TEXT, paidAt INTEGER, UNIQUE(merchant,requestId))`)
  // A legacy invoice has no sender constraint and must remain exclusive.
  if(!db.prepare('PRAGMA table_info(bsc_invoices)').all().some(c=>c.name==='senderKey'))
    db.exec('ALTER TABLE bsc_invoices ADD COLUMN senderKey TEXT')
  // price is what the merchant asked for, units what the customer sends. See kaspa.js.
  if(!db.prepare('PRAGMA table_info(bsc_invoices)').all().some(c=>c.name==='price'))
    db.exec('ALTER TABLE bsc_invoices ADD COLUMN price TEXT')
  db.exec('CREATE INDEX IF NOT EXISTS bsc_amount ON bsc_invoices(recipient,units)')
  const fingerprint=address=>createHash('sha256').update(address).digest('hex')
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS bsc_invoices_by_sender ON bsc_invoices(recipient,units,senderKey) WHERE paidAt IS NULL')
  const raw=id=>db.prepare('SELECT * FROM bsc_invoices WHERE id=?').get(id)
  function view(row){
    if(!row)return
    const {requestId,startBlock,senderKey,...invoice}=row
    return {...invoice,price:row.price??row.units,...(senderKey?.startsWith("tag:")?{paymentTag:senderKey.slice(4)}:senderKey?{senderBound:true}:{}),token:'USDT',chain,contract:BSC_USDT,required,status:row.revokedAt?'revoked':row.tx?'paid':'pending'}
  }
  const {revoke,accept,outranked,contested,shadowed}=revocation(db,'bsc_invoices',view)
  const get=id=>view(raw(id))
  const list=merchant=>db.prepare('SELECT * FROM bsc_invoices WHERE merchant=? ORDER BY created DESC,rowid DESC').all(merchant).map(view)
  async function create(merchant,rid,price,orderRef=null,recipient,guard=()=>{},issued,sender=null,paymentTag=null,unique=false){
    check(paymentTag===null||(!sender&&/^44504701[a-f0-9]{32}$/.test(paymentTag)),400,'Invalid payment tag')
    const senderKey=paymentTag?'tag:'+paymentTag:sender?fingerprint(sender):null
    check(typeof price==='string'&&/^[1-9][0-9]{0,76}$/.test(price),400,'Invalid USDT units')
    check(validBscAddress(recipient),400,'Invalid BNB Smart Chain recipient')
    recipient=recipient.toLowerCase()
    function existing(){
      const saved=db.prepare('SELECT * FROM bsc_invoices WHERE merchant=? AND requestId=?').get(merchant,rid)
      if(saved)check((saved.price??saved.units)===price&&saved.recipient===recipient&&saved.orderRef===orderRef&&saved.senderKey===senderKey,409,'Idempotency key already used')
      return view(saved)
    }
    const previous=existing()
    if(previous)return previous
    const floor=Math.max(...await Promise.all(nodes.map(head)))
    return atomic(db,()=>{
      const prev=existing()
      if(prev)return prev
      guard()
      const units=unique?payable(price,18,n=>db.prepare('SELECT 1 FROM bsc_invoices WHERE recipient=? AND units=?').get(recipient,n)):price
      check(paymentTag||!db.prepare('SELECT 1 FROM bsc_invoices WHERE recipient=? AND units=? AND paidAt IS NULL AND revokedAt IS NULL AND (senderKey IS NULL OR ? IS NULL OR senderKey=?)').get(recipient,units,senderKey,senderKey),409,'An invoice for this amount is still open')
      const id='0x'+randomBytes(32).toString('hex')
      db.prepare('INSERT INTO bsc_invoices(id,merchant,requestId,recipient,units,orderRef,created,startBlock,senderKey,price) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(id,merchant,rid,recipient,units,orderRef,Date.now(),floor,senderKey,unique?price:null)
      const created=get(id)
      issued?.(created)
      return created
    })
  }
  // merchant means that the shop itself names the order, see kaspa.js. False is a customer, for whom
  // a transfer without the extra digits is only put on the shop's list.
  async function verify(invoice,hash,merchant){
    check(typeof hash==='string'&&hashPattern.test(hash),400,'Invalid BNB Smart Chain transaction hash')
    const tx=hash.toLowerCase()
    let row=raw(invoice.id)
    check(row,404,'Invoice not found')
    function settled(current){
      check(current.tx===tx,409,'Invoice already paid')
      return view(current)
    }
    if(row.tx)return settled(row)
    if(merchant!==undefined&&row.price){
      // One node says how much it was. Both must then confirm exactly that amount.
      const receipt=await rpc(nodes[0],'eth_getTransactionReceipt',tx)
      const log=receipt?.logs?.find(l=>l.address?.toLowerCase()===BSC_USDT.toLowerCase()&&l.topics?.[2]===topic(row.recipient))
      const amount=hashPattern.test(log?.data)?String(BigInt(log.data)):row.units
      if(near(row.units,amount,18)){
        if(!merchant){
          if(receipt.status==='0x1'&&number(receipt.blockNumber)>row.startBlock)missed('USDT',row.recipient,tx,amount)
          check(false,409,'USDT transfer does not match invoice')
        }
        check(!db.prepare('SELECT 1 FROM bsc_invoices WHERE recipient=? AND units=? AND id<>? AND price<>units').get(row.recipient,amount,row.id),409,'Transfer matches another order')
        row={...row,units:amount}
      }
    }
    const a=await confirmed(row,tx)
    check(!row.senderKey||row.senderKey.startsWith("tag:")||fingerprint(a.from)===row.senderKey,409,'Wrong sending wallet')
    return atomic(db,()=>{
      const current=raw(row.id)
      if(current.tx)return settled(current)
      check(!db.prepare('SELECT 1 FROM bsc_invoices WHERE tx=?').get(tx),409,'Transfer already claimed')
      check(!outranked(current),409,'A newer payment link uses this amount')
      db.prepare('UPDATE bsc_invoices SET tx=?,blockHash=?,paidAt=?,units=? WHERE id=?').run(tx,a.blockHash,Date.now(),row.units,row.id)
      return get(row.id)
    })
  }
  // Looks for the payments of many orders with one log search. What it finds is a hint:
  // verify() still asks both nodes for the receipt, block and signed transaction.
  const tags=new Map() // The order tag in each transfer already looked at, kept between rounds.
  async function find(jobs){
    const found=new Map(),open=[]
    for(const job of jobs){
      const row=raw(job.id),tag=row?.senderKey?.startsWith('tag:')?row.senderKey.slice(4):''
      if(row&&!row.tx&&shadowed(row))found.set(job.id,{})
      else if(!row||row.tx||outranked(row)||(row.senderKey&&!tag))found.set(job.id,{row:view(row)})
      else open.push({row,tag,cursor:job.cursor||0})
    }
    if(!open.length)return {found}
    try{
      const safe=number(await rpc(nodes[0],'eth_blockNumber'))-required+1
      const from=Math.min(...open.map(o=>Math.max(o.row.startBlock+1,o.cursor-OVERLAP,safe-REACH)))
      const logs=safe<from?[]:await rpc(nodes[0],'eth_getLogs',{address:BSC_USDT,fromBlock:'0x'+from.toString(16),
        toBlock:'0x'+safe.toString(16),topics:[transfer,null,[...new Set(open.map(o=>topic(o.row.recipient)))]]})
      check(Array.isArray(logs),503,'Invalid log data')
      // A free Worker may make 50 outside calls a round. A verification takes ten.
      let checks=2,lookups=8
      if(tags.size>=2000)tags.clear()
      for(const {row,tag} of open){
        let paid=null,waiting=false
        for(const log of logs){
          if(log.removed||log.topics?.[2]!==topic(row.recipient)||!hashPattern.test(log.data)||
            !hashPattern.test(log.transactionHash)||number(log.blockNumber)<=row.startBlock)continue
          if(row.price&&near(row.units,BigInt(log.data),18))missed('USDT',row.recipient,log.transactionHash.toLowerCase(),BigInt(log.data))
          if(BigInt(log.data)!==BigInt(row.units))continue
          const tx=log.transactionHash.toLowerCase()
          if(db.prepare('SELECT 1 FROM bsc_invoices WHERE tx=?').get(tx))continue
          // The order tag follows the transfer's own data. It tells orders of the same amount apart.
          if(!tags.has(tx)){
            if(!lookups--)return {found}
            const input=(await rpc(nodes[0],'eth_getTransactionByHash',tx))?.input
            if(typeof input!=='string'){waiting=true;continue}
            tags.set(tx,input.toLowerCase().slice(138))
          }
          if(tags.get(tx)!==tag)continue
          if(!checks--)return {found}
          try{paid=await verify(row,tx);break}
          catch(error){
            // Not deep enough yet, or one node is behind. The search does not move past it.
            if(error.status!==409)waiting=true
          }
        }
        found.set(row.id,paid?{row:paid}:waiting?{row:get(row.id),soon:true}:{row:get(row.id),cursor:safe})
      }
      return {found}
    }catch{
      // Orders not reached stay due and are looked at again from the same block.
      return {found,failed:true}
    }
  }
  return {find,create,get,list,verify,revoke,accept,contested}
}

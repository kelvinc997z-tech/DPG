import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {PublicKey} from 'kaspa-wasm'
import {gateway} from './server.js'
import {payments,receipts,search,summarize} from './report.js'

const now=Date.parse('2026-12-28T03:00:00Z')
const kas={token:'KAS',real:true,chain:'kaspa-mainnet'},usdt={token:'USDT',real:false,chain:'0x7a69'}
const kasRow=(id,units,payments,extra={})=>{
  const received=payments.reduce((n,p)=>n+BigInt(p.amount),0n),due=BigInt(units)
  return {id,token:'KAS',units,created:now-1000,status:'paid',recipient:'kaspa:'+id,payments,received:String(received),
    missing:String(received<due?due-received:0n),excess:String(received>due?received-due:0n),...extra}
}
const paid=(amount,seen=now,status='confirmed')=>({tx:'t'+amount,amount,seen,status})

test('Received money counts confirmed payments only, per asset, never across assets',()=>{
  const rows=[
    kasRow('a','500',[paid('300'),paid('250')]),
    kasRow('b','900',[paid('100')],{status:'underpaid'}),
    kasRow('c','70',[paid('70',now,'confirming')],{status:'confirming'}),
    kasRow('d','40',[],{status:'pending'}),
    {id:'e',token:'USDT',units:'999999999999',created:now,status:'paid',paidAt:now},
    {id:'f',token:'USDT',units:'5',created:now,status:'pending'},
    {id:'g',token:'USDT',units:'6',created:now,status:'confirming'}
  ]
  const {assets,review}=summarize(rows,[usdt,kas],{days:7,zone:'UTC',now})
  assert.deepEqual(assets.map(a=>[a.token,a.received,a.payments]),[['USDT','999999999999',1],['KAS','650',3]])
  assert.deepEqual(assets.map(a=>a.open),[{count:1,units:'5'},{count:2,units:'840'}])
  assert.deepEqual(assets.map(a=>a.confirming),[{count:1,units:'6'},{count:1,units:'70'}])
  assert.deepEqual(review.map(r=>r.id),['a','b'])
  assert.deepEqual(receipts(rows[5]),[])
})

test('Days follow the merchant time zone and include today',()=>{
  // 18:30 UTC on the 27th is already the 28th in Jakarta.
  const rows=[kasRow('a','10',[paid('10',Date.parse('2026-12-27T18:30:00Z'))]),
    kasRow('b','3',[paid('3',Date.parse('2026-12-21T16:59:00Z'))]),
    kasRow('c','4',[paid('4',Date.parse('2026-12-21T17:00:00Z'))])]
  const jakarta=summarize(rows,[kas],{days:7,zone:'Asia/Jakarta',now})
  assert.equal(jakarta.dates[0],'2026-12-22')
  assert.equal(jakarta.dates.at(-1),'2026-12-28')
  assert.deepEqual(jakarta.assets[0].daily,['4','0','0','0','0','0','10'])
  assert.equal(summarize(rows,[kas],{days:7,zone:'UTC',now}).assets[0].daily[5],'10')
  assert.throws(()=>summarize(rows,[kas],{days:7,zone:'Mars/Olympus',now}),{status:400})
  // A 90-day range across a clock change still has 90 different days.
  const {dates}=summarize([],[kas],{days:90,zone:'Europe/Berlin',now:Date.parse('2026-11-20T22:30:00Z')})
  assert.equal(new Set(dates).size,90)
})

test('Invoice search filters and pages without gaps or repeats',()=>{
  const rows=Array.from({length:7},(_,i)=>kasRow('id'+i,'10',i%2?[paid('1'+i)]:[],{status:i%2?'paid':'pending',created:now-i*86400000*3}))
  const find=text=>search(rows,new URLSearchParams(text),now)
  const first=find('limit=3'),second=find('limit=3&before='+first.next),third=find('limit=3&before='+second.next)
  assert.deepEqual([first,second,third].flatMap(p=>p.items.map(r=>r.id)),rows.map(r=>r.id))
  assert.equal(third.next,null)
  assert.equal(find('status=paid').total,3)
  assert.equal(find('status=overpaid').total,3)
  assert.equal(find('token=USDT').total,0)
  assert.equal(find('days=7&zone=UTC').total,3)
  assert.deepEqual(find('q=T13').items.map(r=>r.id),['id3'])
  for(const bad of ['limit=0','limit=5000','limit=x','status=lost','days=8','before=nope','q='+'x'.repeat(121)])assert.throws(()=>find(bad),{status:400},bad)
})

test('Report needs a merchant, covers every invoice and leaves internals out',async t=>{
  const address=n=>new PublicKey('02'+n).toAddress(0).toString()
  const known=['79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798','c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5','f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9'].map(address)
  const file=mkdtempSync(tmpdir()+'/drack-report-')+'/test.sqlite',key='x'.repeat(40)
  const config={key,file,url:'https://example.invalid',address:'0x'+'1'.repeat(40),contract:'0x'+'4'.repeat(40),
    tokens:{USDT:'0x'+'5'.repeat(40),USDC:'0x'+'6'.repeat(40)},kaspa:known.slice(0,2)}
  const server=gateway(config)
  server.listen(0,'127.0.0.1')
  t.after(()=>server.close())
  await once(server,'listening')
  const db=new DatabaseSync(file)
  t.after(()=>db.close())
  const add=db.prepare('INSERT INTO stable_invoices(id,chain,recipient,contract,token,tokenAddress,units,created,firstBlock,requestId,tx,paidAt) VALUES(?,?,?,?,?,?,?,?,1,?,?,?)')
  const id=i=>'0x'+String(i).padStart(64,'0')
  for(let i=0;i<150;i++)add.run(id(i),'0xaa36a7',config.address,config.contract,'USDC',config.tokens.USDC,'2',Date.now()-i,'request-'+i,id(1000+i),Date.now())
  add.run(id(200),'0xaa36a7',config.address,config.contract,'USDC',config.tokens.USDC,'2',Date.now(),'request-200',null,null)
  add.run(id(201),'0xaa36a7','0x'+'9'.repeat(40),config.contract,'USDC',config.tokens.USDC,'2',Date.now(),'request-201',null,null)
  db.prepare('INSERT INTO stable_candidates VALUES(?,?,?)').run(id(200),id(3000),Date.now())
  const addKas=db.prepare('INSERT INTO kas_invoices(id,requestId,recipient,units,created,startScore) VALUES(?,?,?,?,?,1)')
  addKas.run(id(300),'request-300',known[0],'100',Date.now())
  addKas.run(id(301),'request-301',known[2],'100',Date.now())
  const ask=(path,merchant=true)=>fetch('http://127.0.0.1:'+server.address().port+path,{headers:merchant?{authorization:'Bearer '+key}:{}})
  for(const path of ['/api/report','/api/report/payments','/api/report/invoices?q='+id(1)])assert.equal((await ask(path,false)).status,401)
  const report=await (await ask('/api/report?days=7&zone=Asia/Jakarta')).json()
  assert.equal(report.invoices,152)
  assert.deepEqual(report.assets.map(a=>[a.token,a.received,a.confirming.count,a.open.count]),[['KAS','0',0,1],['USDT','0',0,0],['USDC','300',1,0]])
  assert.deepEqual(report.kaspa,{total:2,free:1,retired:1})
  const list=await (await ask('/api/report/invoices?limit=200')).json()
  assert.equal(list.total,152)
  const ledger=await (await ask("/api/report/payments?limit=200")).json()
  assert.equal(ledger.total,150)
  assert.ok(ledger.items.every(item=>item.tx&&item.token==="USDC"&&!("requestId" in item)))
  assert.ok(list.items.every(row=>!('requestId' in row)&&!('startScore' in row)))
  assert.equal((await ask('/api/report?days=5')).status,400)
  assert.equal((await ask('/api/report/other')).status,404)
  assert.equal((await ask('/api/reports')).status,404)
  for(const path of ['/dashboard.js','/dashboard.css'])assert.equal((await ask(path)).status,200)
})

test('Confirmed payment history preserves partial transfers and shared transaction IDs',()=>{
  const rows=[
    kasRow('one','100',[paid('5'),paid('10'),paid('85',now,'confirming')],{status:'underpaid'}),
    kasRow('two','5',[paid('5')]),
    {...usdt,id:'three',tx:'evm',paidAt:now-1,created:now-100*86400000,status:'paid',units:'123'},
    {...usdt,id:'four',status:'pending',created:now}
  ]
  const find=q=>payments(rows,new URLSearchParams(q),now)
  assert.equal(find('days=7').total,4)
  assert.equal(find('q=T5').total,2)
  assert.equal(find('token=USDT').items[0].tx,'evm')
  assert.equal(find('token=KAS').items.reduce((n,r)=>n+BigInt(r.units),0n),20n)
  const found=[]
  let page=find('limit=1')
  while(page.items.length){
    found.push(...page.items)
    if(!page.next)break
    page=find('limit=1&before='+encodeURIComponent(page.next))
  }
  assert.deepEqual(found,find('').items)
  assert.throws(()=>find('status=paid'),{status:400})
})

test('Custom dates include both local boundaries and reject ambiguous ranges',()=>{
  const rows=[-1,0,86399999,86400000].map((offset,i)=>({id:String(i),created:Date.parse('2026-01-31T17:00:00Z')+offset}))
  const select=q=>search(rows,new URLSearchParams(q))
  assert.deepEqual(select('zone=Asia/Jakarta&from=2026-02-01&to=2026-02-01').items,rows.slice(1,3))
  for(const query of ['from=2026-02-01','to=','from=2026-02-29&to=2026-03-01','from=2026-03-01&to=2026-02-01','from=2026-02-01&to=2026-02-02&days=7'])
    assert.throws(()=>select(query),{status:400})
})

test('Filtered receipt totals include all pages, separate chains and preserve precision',()=>{
  const at=Date.parse('2026-02-01T01:00Z')
  const rows=['1000000000000000001','2','7','9','4'].map((units,i)=>({
    id:String(i),token:i===2?'KAS':'USDT',chain:['0x38','0x38','kaspa-mainnet','test','0x38'][i],
    created:at-86400000,paidAt:at,units,status:'paid',tx:'tx'+i,orderRef:i===4?'excluded':'shop'
  }))
  rows.push({...rows[0],id:'other',paidAt:at-86400000},{...rows[0],id:'open',status:'pending'})
  const page=payments(rows,new URLSearchParams('from=2026-02-01&to=2026-02-01&totals=1&limit=1&q=shop'))
  assert.equal(page.total,4)
  assert.equal(page.items.length,1)
  assert.deepEqual(page.totals.map(x=>x.units),['1000000000000000003','7','9'])
})

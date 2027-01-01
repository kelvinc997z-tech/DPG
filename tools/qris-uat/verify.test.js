import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {runInNewContext} from 'node:vm'
import {run} from './cli.js'
import {verify} from './verify.js'

// Synthetic test vectors only. Not a Bank INA format, QR for payment, or sandbox response.
const config = {mode:'uat',orderRef:'TEST-1',amount:27500,merchantId:'demo',qrName:'UAT LAB',expected:'paid'}
const common = {code:'meta.result',orderRef:'order',bankRef:'id'}
const mapping = {
  create:{...common,successCode:'issued',qr:'data'},
  query:{...common,successCode:'ok',merchantId:'shop',amount:'value.amount',currency:'value.currency',status:'state'},
  statusCodes:{waiting:'pending',done:'paid',rejected:'failed',void:'cancelled',late:'expired',returned:'refunded'}
}
const issue = (override={}) => ({step:'create',http:201,body:{
  meta:{result:'issued'},order:'TEST-1',id:'bank-test',data:'00020101021253033605405275005802ID5907UAT LAB6304A2DD',...override}})
const query = (state,override={}) => ({step:'query',http:200,body:{
  meta:{result:'ok'},order:'TEST-1',id:'bank-test',shop:'demo',value:{amount:'27500.00',currency:'IDR'},state,...override}})
const next = (response,last) => verify(config,mapping,response,last)
const created = next(issue())

test('reject incomplete profiles and unsafe or conflicting paths',()=>{
  for (const change of [{mode:'live'},{amount:1},{amount:27500.1},{merchantId:''},{expected:'pending'}])
    assert.throws(()=>verify({...config,...change},mapping))
  for (const change of [{code:''},{amount:'id'},{status:'constructor.id'},{successCode:''}])
    assert.throws(()=>verify(config,{...mapping,query:{...mapping.query,...change}}))
  assert.throws(()=>verify(config,{...mapping,statusCodes:{a:'pending'}}))
})
test('reject a static QR, incorrect amount, CRC, duplicate tags and wrong identity',()=>{
  const qr=issue().body.data
  for (const data of ['00020101021153033605405275005802ID5907UAT LAB63049F51',
    '00020101021253033605405275015802ID5907UAT LAB6304CF05',qr.slice(0,-1)+'0',
    qr.replace('5303360','5303840'),qr.replace('5802ID','5802US'),qr.replace('UAT LAB','BAD LAB'),
    qr.replace('5405','53033605405'),qr.slice(0,-5),qr+'010212','https://example.invalid/',null])
    assert.throws(()=>next(issue({data})))
  assert.throws(()=>next(issue({order:'other'})))
  assert.throws(()=>next(issue({id:''})))
})
test('only a matching inquiry can reach the target status',()=>{
  const pending=next(query('waiting'),created)
  assert.equal(pending.state,'pending')
  assert.strictEqual(next(query('waiting'),pending),pending)
  const paid=next(query('done'),pending)
  assert.equal(paid.state,'paid')
  assert.strictEqual(next(query('done'),paid),paid)
  assert.strictEqual(next(issue(),paid),paid)
  assert.throws(()=>next(issue({id:'different'}),paid))
  assert.throws(()=>next(query('waiting'),paid))
  const refunded=next(query('returned'),paid)
  assert.equal(refunded.state,'refunded')
  assert.throws(()=>next(query('done'),refunded))
  assert.throws(()=>next(query('returned'),pending))
  assert.throws(()=>next(query('done')))
  assert.throws(()=>next({...query('done'),step:'notify'},pending))
})
test('unrelated or malformed replies never satisfy a status inquiry',()=>{
  for (const change of [{meta:{result:'error'}},{order:'other'},{id:'other'},{shop:'other'},
    {value:{amount:'27500.00',currency:'USD'}},{value:{amount:'27500.01',currency:'IDR'}},
    {value:{amount:'2.75e4',currency:'IDR'}},{state:'unknown'},{state:'toString'},{state:null}])
    assert.throws(()=>next(query('done',change),created))
  for (const http of [302,401,403,429,500,503,'200'])
    assert.throws(()=>next({...query('done'),http},created))
})
test('a failed, expired or cancelled order stays closed',()=>{
  for (const code of ['rejected','late','void']) {
    const last=next(query(code),created)
    assert.equal(last.state,mapping.statusCodes[code])
    assert.throws(()=>next(query('done'),last))
  }
})

function workspace(t) {
  const dir=mkdtempSync(join(tmpdir(),'drack-ina-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const put=(name,value)=>writeFileSync(join(dir,name),JSON.stringify(value))
  const read=name=>readFileSync(join(dir,name),'utf8')
  const invoke=(cmd,amount)=>run(cmd,amount,dir)
  return {put,read,invoke}
}
test('prepare uses blank settings, no overwrite and no assumed bank endpoints',t=>{
  const {read,invoke}=workspace(t)
  assert.throws(()=>invoke('prepare','-10'))
  invoke('prepare')
  const first=read('case.json')
  assert.equal(JSON.parse(first).amount,27500)
  assert.equal(JSON.parse(read('mapping.json')).sandboxOrigin,'')
  assert.throws(()=>invoke('prepare'))
  assert.equal(first,read('case.json'))
  assert.throws(()=>invoke('check'))
  assert.throws(()=>read('post-response.js'))
})
test('offline verifier requires the final query and never logs the capture',t=>{
  const {put,invoke}=workspace(t)
  put('case.json',config)
  put('mapping.json',mapping)
  for (const list of [[],[issue()],[issue(),query('waiting')],[issue(),query('late')],
    [issue(),query('done'),issue()],[query('done')]]) {
    put('responses.json',list)
    assert.throws(()=>invoke('verify'))
  }
  put('responses.json',[issue(),query('done',{state:'DO-NOT-PRINT'})])
  assert.throws(()=>invoke('verify'),e=>!e.message.includes('DO-NOT-PRINT'))
  put('responses.json',[issue(),query('waiting'),query('done'),query('done')])
  assert.match(invoke('verify'),/\(paid\)/)
})
test('Postman export refuses unlabelled origins, redirects in URLs and lookalike domains',t=>{
  const {put,invoke}=workspace(t)
  put('case.json',config)
  for (const sandboxOrigin of ['','https://bankina.id','https://api.bankina.id','https://uat.bankina.id.example.org',
    'http://uat.bankina.id','https://uat.bankina.id@host.invalid','https://uat.bankina.id/path']) {
    put('mapping.json',{...mapping,sandboxOrigin})
    assert.throws(()=>invoke('check'))
  }
})
test('execute the exported scripts locally with Postman variables and no network',t=>{
  const {put,read,invoke}=workspace(t)
  const sandboxOrigin='https://uat.local-test.bankina.id'
  put('case.json',{...config,ignored:'DO-NOT-EXPORT'})
  put('mapping.json',{...mapping,sandboxOrigin,ignored:'DO-NOT-EXPORT'})
  invoke('check')
  for (const name of ['create-pre.js','query-pre.js','final-pre.js','post-response.js'])
    assert.doesNotMatch(read(name),/DO-NOT-EXPORT/)
  const values=new Map()
  let skipped=0
  const pm={
    variables:{get:k=>values.get(k),set:(k,v)=>values.set(k,v),unset:k=>values.delete(k),replaceIn:s=>s},
    execution:{skipRequest:()=>skipped++},request:{url:'https://example.invalid/'},test:(_,fn)=>fn()
  }
  const exec=name=>runInNewContext(read(name+'.js'),{pm},{timeout:1000})
  const step=(action,reply)=>{
    exec(action+'-pre')
    pm.response={code:reply.http,json:()=>reply.body}
    exec('post-response')
  }
  assert.throws(()=>step('create',issue()))
  pm.request.url=sandboxOrigin+'/dummy'
  assert.throws(()=>step('final',query('done')))
  assert.equal(skipped,2)
  step('create',issue())
  assert.equal(values.get('ina_order_ref'),'TEST-1')
  assert.equal(values.get('ina_bank_ref'),'bank-test')
  step('query',query('waiting'))
  step('final',query('done'))
  assert.equal(values.has('ina_bank_ref'),false)
  step('create',issue())
  assert.throws(()=>step('final',query('waiting')))
  assert.throws(()=>step('final',query('done')))
})

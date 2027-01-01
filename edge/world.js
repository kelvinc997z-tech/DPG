// The real Worker and Durable Object on node:sqlite, for the tests. Clock, indexer and mail live in memory.
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {registerHooks} from 'node:module'

const hook=registerHooks({resolve(specifier,context,next){
  const code=specifier==='cloudflare:workers'?'export class DurableObject {constructor(ctx){this.ctx=ctx}}':
    specifier==='./files.js'?'export default {"beatrice.css":btoa(".store{}")}':null
  return code?{shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(code)}:next(specifier,context)
}})
const {default:worker,Gateway}=await import('./worker.js')
// Tests that exercise the actual built pages can populate the shared, in-process asset map.
export const testFiles=(await import('./files.js')).default
hook.deregister()

export const start=Date.parse('2027-01-01T00:00:00Z')

export async function world(t,env={RESEND_API_KEY:'test'}){
  t.mock.timers.enable({apis:['Date'],now:start-3600000})
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  let alarm=null
  const storage={
    sql:{exec(query,...args){
      if(!args.length&&!/^\s*(SELECT|PRAGMA)/i.test(query)){sql.exec(query);return {toArray:()=>[]}}
      const rows=sql.prepare(query).all(...args)
      return {toArray:()=>rows,next:()=>({value:rows[0]})}
    }},
    transactionSync:work=>work(),getAlarm:async()=>alarm,setAlarm:async at=>{alarm=at}
  }
  const gateway=new Gateway({storage},env),mails=[],net={mail:200,chain:true,tip:100,txs:[]}
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url==='https://api.resend.com/emails'){
      if(net.mail!==200)return new Response('{}',{status:net.mail})
      mails.push({...JSON.parse(options.body),key:options.headers['Idempotency-Key']})
      return Response.json({id:'m'+mails.length})
    }
    assert.match(url,/^https:\/\/api\.kaspa\.org\//)
    if(!net.chain)return new Response(null,{status:500})
    const [,kind,key]=new URL(url).pathname.split('/')
    if(kind==='info')return Response.json({blueScore:net.tip})
    if(kind==='addresses')return Response.json(net.txs.filter(tx=>tx.outputs.some(o=>o.script_public_key_address===key)))
    return Response.json(net.txs.find(tx=>tx.transaction_id===key))
  })
  function shop(id,name,address){
    const key='dp_'+createHash('sha256').update(id).digest('hex')
    sql.prepare('INSERT INTO merchants VALUES(?,?,?)').run(id,name,createHash('sha256').update(key).digest('hex'))
    sql.prepare('INSERT INTO identities VALUES(?,?)').run(id+'@example.com',id)
    sql.prepare('INSERT INTO wallets VALUES(?,?)').run(address,id)
    // A session lasts 12 hours and these tests run over months, so sign in each time.
    return async(path,data,headers={})=>{
      const cookie=(await call('merchant',{},'/api/login',{key})).headers.get('Set-Cookie').split(';')[0]
      return call('merchant',{cookie,...headers},path,data)
    }
  }
  let visitor=0
  const call=(site,headers,path,data)=>worker.fetch(new Request('https://'+site+'.drackpay.online'+path,{method:data?'POST':'GET',
    headers:{Origin:'https://'+site+'.drackpay.online','Content-Type':'application/json','CF-Connecting-IP':'10.0.'+(visitor>>8)+'.'+(visitor++&255),...headers},
    body:data?JSON.stringify(data):undefined}),{GATEWAY:{getByName:()=>gateway}})
  // Moves the clock and lets every alarm on the way ring.
  async function until(at){
    for(let i=0;alarm!==null&&alarm<=at;i++){
      assert.ok(i<2000,'the alarm never rests')
      t.mock.timers.setTime(Math.max(alarm,Date.now()))
      alarm=null
      await gateway.alarm()
    }
    t.mock.timers.setTime(Math.max(at,Date.now()))
  }
  const pay=id=>sql.prepare('UPDATE kas_orders SET paidAt=?,tx=? WHERE id=?').run(Date.now(),'t'+id.slice(2),id)
  return {sql,mails,net,shop,call,until,pay,gateway,alarm:()=>alarm}
}
export const body=async response=>{const data=await response.json();assert.equal(response.status,200,data.error);return data}

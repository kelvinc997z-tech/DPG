import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {PrivateKey,PublicKey} from 'kaspa-wasm'
import {merchants} from '../merchants.js'
import {atomic} from '../atomic.js'
import {kaspaStore} from '../kaspa.js'
import {emailAuth} from './email.js'

test('Email verification, enrollment, returning login and wallet authorization',async t=>{
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  const db={prepare:s=>sql.prepare(s),exec:s=>sql.exec(s),transactionSync:fn=>atomic(sql,fn)}
  const accounts=merchants(db,[],(ok,status,msg)=>{if(!ok)throw Error(msg)})
  kaspaStore(db,[],accounts.owner)
  let now=1000,code,fail=false
  const email='test@example.com',limit=()=>{}
  const api=emailAuth(db,'unit-test',{RESEND_API_KEY:'test'},async(url,opts)=>{
    assert.equal(url,'https://api.resend.com/emails')
    assert.equal(opts.headers.Authorization,'Bearer test')
    const body=JSON.parse(opts.body)
    assert.deepEqual(body.to,[email])
    code=body.text.match(/Kode Anda (\d{6})/)[1]
    return fail?new Response(null,{status:403}):Response.json({id:'test'})
  },()=>now)
  const request=()=>api.request({email:' TEST@example.com '},null,limit)
  fail=true
  await assert.rejects(request(),/Email unavailable/)
  assert.equal(sql.prepare('SELECT count(*) AS n FROM challenges').get().n,0)
  fail=false
  let c=await request()
  for(let i=0;i<5;i++)assert.throws(()=>api.verify({...c,code:'bad'}))
  assert.throws(()=>api.verify({...c,code}))
  c=await request()
  now+=300001
  assert.throws(()=>api.verify({...c,code}))
  c=await request()
  const {grant}=api.verify({...c,code})
  assert.throws(()=>api.verify({...c,code}))
  const wallet=digit=>new PublicKey(new PrivateKey(digit.repeat(64)).toKeypair().publicKey).toAddress(0).toString()
  const address=wallet('1'),next=wallet('2')
  const form={grant,name:'Toko Uji',address}
  assert.throws(()=>api.enroll({...form,address:'invalid'},accounts))
  const id=api.enroll(form,accounts)
  assert.throws(()=>api.enroll(form,accounts))
  assert.equal(accounts.owner(address),id)
  const bsc='0x'+'ab'.repeat(20)
  c=await api.request({address:bsc},id,limit)
  assert.throws(()=>api.verify({...c,code,address:'0x'+'cd'.repeat(20)},id))
  api.verify({...c,code,address:bsc},id)
  accounts.addAfterOtp(id,bsc)
  assert.equal(accounts.owner(bsc),id)
  assert.throws(()=>accounts.addAfterOtp(id,bsc))
  await assert.rejects(api.request({address:'0x'+'00'.repeat(20)},id,limit))
  c=await request()
  assert.equal(api.verify({...c,code}).merchant,id)
  c=await api.request({address:next},id,limit)
  assert.throws(()=>api.verify({...c,code}))
  assert.throws(()=>api.verify({...c,code,address},id))
  assert.equal(api.verify({...c,code,address:next},id).merchant,id)
  assert.throws(()=>api.verify({...c,code,address:next},id))
})

import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {PublicKey} from 'kaspa-wasm'
import {kaspaStore} from './kaspa.js'

test('KAS mainnet: single-use recipient, timestamps, exact amount and acceptance depth',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const address=new PublicKey('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798').toAddress(0).toString()
  const store=kaspaStore(db,[address])
  const hash='a'.repeat(64)
  const tx={transaction_id:hash,is_accepted:true,subnetwork_id:'0'.repeat(40),inputs:[{}],
    accepting_block_hash:'b'.repeat(64),accepting_block_blue_score:101,
    outputs:[{script_public_key_address:address,amount:100000001}]}
  let blueScore=100
  t.mock.method(globalThis,'fetch',async url=>Response.json(url.endsWith('blue-score')?{blueScore}:tx))
  const row=await store.create('order-01','100000001')
  const verify=()=>store.verify(store.get(row.id),hash)
  assert.deepEqual(await store.create('order-01','100000001'),row)
  await assert.rejects(store.create('order-02','100000001'),/unused/)
  tx.block_time=row.created-1
  await assert.rejects(verify(),/predates/)
  tx.block_time=row.created+1000
  tx.outputs[0].amount--
  await assert.rejects(verify(),/amount/)
  tx.outputs[0].amount++
  tx.is_accepted=false
  await assert.rejects(verify(),/accepted/)
  tx.is_accepted=true
  blueScore=200
  assert.equal((await verify()).status,'confirming')
  blueScore++
  assert.equal((await verify()).status,'paid')
  assert.equal((await verify()).tx,hash)
})

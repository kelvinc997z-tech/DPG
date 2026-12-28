import test from 'node:test'
import assert from 'node:assert/strict'
import {PrivateKey,PublicKey,signMessage} from 'kaspa-wasm'
import * as edge from './kaspa-compat.js'
test('Worker matches the Kaspa SDK for mainnet addresses and signed UTF-8 messages',()=>{
  for(const digit of ['1','3','8','b']){
    const privateKey=new PrivateKey(digit.repeat(64))
    const key=privateKey.toKeypair().publicKey
    const expected=new PublicKey(key).toAddress(0).toString()
    const publicKey=new edge.PublicKey(key)
    assert.equal(publicKey.toAddress().toString(),expected)
    assert.throws(()=>new edge.Address(expected.slice(0,-1)+(expected.endsWith('q')?'p':'q')))
    const message='DRACK Pay | Toko Café | '+expected
    const signature=signMessage({message,privateKey})
    assert.ok(edge.verifyMessage({message,signature,publicKey}))
    assert.ok(!edge.verifyMessage({message:message+'!',signature,publicKey}))
  }
})

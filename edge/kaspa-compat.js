// Worker-only adapter for standard Kaspa mainnet P2PK receive addresses.
// Only public data is handled here. Node uses kaspa-wasm as the reference.
import {schnorr} from '@noble/curves/secp256k1'
import {blake2b} from '@noble/hashes/blake2b'
import {hexToBytes,utf8ToBytes} from '@noble/hashes/utils'

const alphabet='qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const generators=[0x98f2bc8e61n,0x79b76d99e2n,0xf33e5fb3c4n,0xae2eabe2a8n,0x1e4f43e470n]
function encode(x){
  const words=[]
  let bits=0,value=0
  for(const byte of [0,...x]){
    value=(value<<8)|byte
    bits+=8
    while(bits>=5){bits-=5;words.push((value>>>bits)&31)}
  }
  if(bits)words.push((value<<(5-bits))&31)
  let check=1n
  for(const word of [...utf8ToBytes('kaspa').map(b=>b&31),0,...words,0,0,0,0,0,0,0,0]){
    const high=Number(check>>35n)
    check=((check&0x7ffffffffn)<<5n)^BigInt(word)
    for(let i=0;i<5;i++)if(high&(1<<i))check^=generators[i]
  }
  check^=1n
  for(let i=7;i>=0;i--)words.push(Number((check>>BigInt(i*5))&31n))
  return 'kaspa:'+words.map(w=>alphabet[w]).join('')
}
export class Address{
  constructor(value){
    if(!/^kaspa:[a-z0-9]{61}$/.test(value))throw Error('Invalid address')
    const bytes=[]
    let bits=0,buffer=0
    for(const char of value.slice(6,-8)){
      const v=alphabet.indexOf(char)
      if(v<0)throw Error('Invalid character')
      buffer=(buffer<<5)|v
      bits+=5
      if(bits>=8){bits-=8;bytes.push((buffer>>>bits)&255)}
    }
    this.value=encode(bytes.slice(1))
    if(this.value!==value)throw Error('Invalid address')
  }
  toString(){return this.value}
  free(){}
}
export class PublicKey{
  constructor(key){this.x=hexToBytes(key.slice(2))}
  toAddress(){return new Address(encode(this.x))}
  free(){}
}
export function verifyMessage({message,signature,publicKey}){
  const digest=blake2b(utf8ToBytes(message),{key:utf8ToBytes('PersonalMessageSigningHash'),dkLen:32})
  return schnorr.verify(signature,digest,publicKey.x)
}

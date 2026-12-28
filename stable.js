import {Interface} from 'ethers'

export const stable=new Interface([
  'function register(bytes32,address,uint256)',
  'function pay(bytes32,address,uint256)',
  'function invoices(bytes32) view returns (address,uint256,bool)',
  'function merchant() view returns (address)',
  'function usdt() view returns (address)',
  'function usdc() view returns (address)',
  'event Paid(bytes32 indexed id,address indexed token,address indexed payer,address merchant,uint256 amount)'
])
export const tokenApi=new Interface([
  'function approve(address,uint256)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
  'event Transfer(address indexed from,address indexed to,uint256 value)'
])

export function calldata(row){
  const args=[row.id,row.tokenAddress,row.units]
  return {
    registerData:stable.encodeFunctionData('register',args),
    payData:stable.encodeFunctionData('pay',args),
    approveData:tokenApi.encodeFunctionData('approve',[row.contract,row.units])
  }
}

export function hasProof(row,tx,receipt){
  const matches=(address,abi,name,args)=>{
    const event=abi.encodeEventLog(name,args)
    return receipt.logs.some(log=>!log.removed&&log.address.toLowerCase()===address&&
      log.data===event.data&&log.topics.length===event.topics.length&&
      event.topics.every((topic,i)=>topic===log.topics[i]))
  }
  return matches(row.contract,stable,'Paid',[row.id,row.tokenAddress,tx.from,row.recipient,row.units])&&
    matches(row.tokenAddress,tokenApi,'Transfer',[tx.from,row.recipient,row.units])
}

export async function validateDeployment(call,contract,tokens,merchant){
  for(const [fn,address] of [['merchant',merchant],['usdt',tokens.USDT],['usdc',tokens.USDC]]){
    const result=await call('eth_call',{to:contract,data:stable.encodeFunctionData(fn)},'latest')
    if(stable.decodeFunctionResult(fn,result)[0].toLowerCase()!==address)throw Error('Deployment mismatch')
    if(fn==='merchant')continue
    const decimals=await call('eth_call',{to:address,data:tokenApi.encodeFunctionData('decimals')},'latest')
    if(tokenApi.decodeFunctionResult('decimals',decimals)[0]!==6n)throw Error('Invalid decimals')
  }
}

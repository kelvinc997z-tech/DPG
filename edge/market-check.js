// Read-only provider contract check. Never forward user input or provider error bodies.
export async function marketCheck(env){
  if(!env.STEALTHEX_API_KEY)return {status:'not_configured'}
  const report={status:'unknown'}
  async function read(path,body){
    const response=await fetch('https://api.stealthex.io/v4/'+path,{
      method:body?'POST':'GET',headers:{Authorization:'Bearer '+env.STEALTHEX_API_KEY,Accept:'application/json','Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined,redirect:'manual',signal:AbortSignal.timeout(7000)})
    report.status=response.status
    if(!response.ok)throw Error()
    return response.json()
  }
  try{
    for(const direction of ['withdrawal','deposit']){
      report.step='routes-'+direction
      const currency=await read('currencies/kas/mainnet?include_available_routes=true&available_routes_direction='+direction)
      if(currency.symbol!=='kas'||currency.network!=='mainnet')return report
      const list=currency.available_routes.filter(r=>r.symbol==='usdt'&&/^[a-z0-9_-]{1,32}$/i.test(r.network))
      report[direction]=list.map(r=>[r.network,r.rates.includes('fixed')]).slice(0,40)
    }
    for(const network of new Set([...report.withdrawal,...report.deposit].map(r=>r[0]).filter(n=>/bnb|bsc|bep/i.test(n)))){
      report.step='token'
      const coin=await read('currencies/usdt/'+network)
      if(coin.contract_address?.toLowerCase()!=='0x55d398326f99059ff775485246999027b3197955')continue
      report.bep20=network
      const route={from:{symbol:'usdt',network},to:{symbol:'kas',network:'mainnet'}}
      const input={route,estimation:'direct',rate:'fixed'}
      report.step='range'
      const range=await read('rates/range',input)
      report.min=Number(range.min_amount)
      report.max=range.max_amount===null?null:Number(range.max_amount)
      const amount=Math.max(100,Math.ceil(report.min))
      if(!Number.isFinite(amount)||amount>1000||report.max!==null&&amount>report.max)break
      report.step='estimate'
      const quote=await read('rates/estimated-amount',{...input,amount})
      report.amount=amount
      report.estimatedKas=Number(quote.estimated_amount)
      report.validFixedRate=!!quote.rate?.id&&Date.parse(quote.rate.valid_until)>Date.now()
      report.step='complete'
      break
    }
  }catch(error){report.failure=error.name==='TimeoutError'?'timeout':'request'}
  return report
}

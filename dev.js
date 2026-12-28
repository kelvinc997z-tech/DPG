import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {gateway,rpc,LOCAL} from './server.js'
import {setTimeout as wait} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'

// npm installs only the Anvil build that matches this computer.
function anvil(){
  const file={linux:'linux-amd64/bin/anvil',win32:'win32-amd64/bin/anvil.exe'}[process.platform]
  try{return createRequire(import.meta.url).resolve('@foundry-rs/anvil-'+file)}
  catch{throw Error('Anvil is missing. Run "npm ci" on 64-bit Windows or Linux.')}
}

export async function local(port=18545){
  const url='http://127.0.0.1:'+port
  const child=spawn(anvil(),['--silent','--no-cors','--port',String(port)],{stdio:'inherit'})
  const stop=()=>child.kill()
  process.once('exit',stop)
  for(let i=0;i<50;i++){
    await wait(100)
    if(child.exitCode!==null)break
    try{
      const [localPayer,address]=await rpc(url,'eth_accounts')
      const {deployStable}=await import('./stable-deploy.js')
      const deployment=await deployStable(url,address,localPayer)
      return {...deployment,url,localPayer,address,key:randomBytes(32).toString('hex'),chain:LOCAL,file:':memory:',stop}
    }catch(e){if(!e.cause?.code){stop();throw e}}
  }
  stop()
  throw Error('Anvil startup failed')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const config=await local()
  for(const signal of ["SIGTERM","SIGINT","SIGHUP"])process.once(signal,()=>process.exit(0))
  gateway(config).once('error',error=>{
    console.error(error.code==='EADDRINUSE'?'Port 3000 is in use. Close the other DRACK Pay window, then try again.':error.message)
    process.exit(1)
  }).listen(3000,'127.0.0.1',()=>console.log('Local http://127.0.0.1:3000\nMerchant key:',config.key))
}

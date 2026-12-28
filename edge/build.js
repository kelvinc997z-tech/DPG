import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
if(!existsSync('node_modules/@noble/curves/secp256k1.js'))
  execFileSync('npm',['ci','--omit=dev','--omit=optional','--ignore-scripts','--no-audit'],{stdio:'inherit'})
const files={}
for(const path of ['dashboard.html','dashboard.js','dashboard.css','login.html','login.js','wallet.js','gateway.html','gateway.js','style.css','assets/logo.png','assets/Onest-var.woff2'])
  files[path]=readFileSync(path.startsWith('login.')?'edge/'+path:path).toString('base64')
writeFileSync('edge/files.js','export default '+JSON.stringify(files))

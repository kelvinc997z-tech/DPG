import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
if(!existsSync('node_modules/@noble/curves/secp256k1.js')||!existsSync('node_modules/qrcode-generator/dist/qrcode.js'))
  execFileSync('npm',['ci','--omit=dev','--omit=optional','--ignore-scripts','--no-audit'],{stdio:'inherit'})
const files={'qr-lib.js':readFileSync('node_modules/qrcode-generator/dist/qrcode.js').toString('base64')}
for(const path of ['product.html','product.js','portal.html','portal.js','subscription.html','subscription.js','goods-ui.js','invoice-qr.js','payout-wallet.js','verification.js','verification-spec.js','verification.css','admin.html','admin.js','admin.css','dashboard.html','dashboard.js','dashboard.css','login.html','login.js','wallet.js','gateway.html','gateway.js','qris-checkout.html','qris-merchant.html','qris-ui.js','qris-test.html','qris-test.js','qris.css','swap-checkout.html','swap-ui.js','swap.css','style.css','assets/logo.png','assets/Onest-var.woff2'])
  files[path]=readFileSync(path.startsWith('login.')?'edge/'+path:path).toString('base64')
files['beatrice.css']=readFileSync('edge/beatrice.css').toString('base64')
files['mark.svg']=readFileSync('landing/mark.svg').toString('base64')
// Keep each HTML entry point paired with this build's scripts, styles and logo.
for(const page of ['product.html','portal.html','subscription.html','admin.html','dashboard.html','gateway.html','login.html','swap-checkout.html','qris-checkout.html','qris-merchant.html','qris-test.html']){
  const html=Buffer.from(files[page],'base64').toString('utf8')
  const versioned=html.replace(/(src|href)="\/([^"]+)"/g,(original,attribute,path)=>{
    if(!Object.hasOwn(files,path))return original
    const version=createHash('sha256').update(files[path],'base64').digest('hex').slice(0,12)
    return attribute+'="/'+path+'?v='+version+'"'
  })
  files[page]=Buffer.from(versioned).toString('base64')
}
writeFileSync('edge/files.js','export default '+JSON.stringify(files))

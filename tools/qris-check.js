// Run the same read-only assertions against a built Worker in CI and a deployed site on demand.
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const pay='https://pay.drackpay.online'
const merchant='https://merchant.drackpay.online'

export async function checkQrisTest(request){
  async function get(url, status){
    const res=await request(url,{redirect:'manual',signal:AbortSignal.timeout(10000)})
    assert.equal(res.status,status,url+' returned '+res.status)
    return res
  }
  const html=await (await get(pay+'/qris/test',200)).text()
  assert.ok(html.includes('SIMULASI · TANPA DANA'),'Missing test warning')
  const files=[...html.matchAll(/(?:src|href)="(\/[-a-z]+\.(?:js|css)\?v=([a-f0-9]{12}))"/g)]
  for(const name of ['qris-test.js','invoice-qr.js','qr-lib.js','qris.css','style.css']){
    const file=files.find(([,path])=>path.startsWith('/'+name+'?'))
    assert.ok(file,'Missing '+name)
    const bytes=await (await get(pay+file[1],200)).arrayBuffer()
    assert.equal(createHash('sha256').update(Buffer.from(bytes)).digest('hex').slice(0,12),file[2],name)
  }
  const location=(await get(merchant+'/qris/test',303)).headers.get('location')
  assert.ok(location && new URL(location,merchant).href===merchant+'/login','Expected login redirect')
  await get(merchant+'/api/qris/test',401)
  await get(pay+'/api/qris/test',404)
}

if(import.meta.main){
  await checkQrisTest(fetch)
  console.log('QRIS test warning, five versioned assets, login and API boundaries verified')
}

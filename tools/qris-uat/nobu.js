// Duitku SNAP development only. No production URL, Worker binding or settlement logic.
import {createHash,createHmac,randomUUID} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {verifyQr} from './verify.js'

const origin = 'https://snapdev.duitku.com'
const prefix = '/merchant/qris/v1.0/qr/qr-mpm-'
const states = {'00':'paid','03':'pending','04':'refunded','06':'failed'}
const required = ['PARTNER_ID','CLIENT_SECRET','ACCESS_TOKEN','QR_NAME','RETURN_URL']

function check(valid,reason) {
  if (!valid) throw new Error(reason)
}
function settings(env) {
  const get = name => env['DUITKU_UAT_'+name]?.trim()
  const missing = required.filter(k=>!get(k))
  check(!missing.length,'Belum diatur: '+missing.map(k=>'DUITKU_UAT_'+k).join(', '))
  const partner=get('PARTNER_ID'), token=get('ACCESS_TOKEN'), returnUrl=get('RETURN_URL')
  check(/^[A-Za-z0-9_-]{1,64}$/.test(partner) && /^[!-~]+$/.test(token),'Periksa identitas atau token UAT')
  let url
  try { url=new URL(returnUrl) } catch { /* fixed diagnostics below */ }
  check(url?.protocol==='https:' && !url.username && !url.password && !url.search && !url.hash &&
    returnUrl.length<=255,'Periksa URL kembali UAT')
  return {partner,token,returnUrl,secret:get('CLIENT_SECRET'),qrName:get('QR_NAME')}
}

async function post(action, payload, auth, request) {
  const path=prefix+(action==='create'?'generate':'query')
  const body=JSON.stringify(payload)
  const timestamp=new Date(Date.now()+7*3600000).toISOString().slice(0,19)+'+07:00'
  const digest=createHash('sha256').update(body).digest('hex')
  const signature=createHmac('sha512',auth.secret)
    .update(['POST',path,auth.token,digest,timestamp].join(':')).digest('base64')
  let res
  try {
    res=await request(origin+path,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),body,
      headers:{'Content-Type':'application/json','Authorization':'Bearer '+auth.token,
        'X-TIMESTAMP':timestamp,'X-SIGNATURE':signature,'X-PARTNER-ID':auth.partner,
        'X-EXTERNAL-ID':randomUUID().replaceAll('-',''),'CHANNEL-ID':'NQ'}
    })
  } catch { throw new Error('Koneksi sandbox gagal. Periksa riwayat sebelum mencoba lagi.') }
  check(res.ok,'HTTP sandbox gagal ('+res.status+')')
  let result
  try { result=await res.json() } catch { /* do not log remote bodies */ }
  const code=result?.responseCode
  check(code===(action==='create'?'2004700':'2005100'),
    'Respons sandbox tidak sukses'+(typeof code==='string' && /^\d{7}$/.test(code)?' ('+code+')':''))
  return result
}

export async function runNobu(action, env, dir='.nobu-uat', request=fetch, amount='27500') {
  const file=name=>join(dir,name+'.json')
  function save(name,value,flag='wx') {
    writeFileSync(file(name),JSON.stringify(value,null,2)+'\n',{flag,mode:0o600})
  }
  function read(name) {
    try { return JSON.parse(readFileSync(file(name),'utf8')) }
    catch { throw new Error('Periksa berkas UAT '+name+'.json') }
  }
  if (action==='prepare') {
    check(/^[1-9]\d{0,7}$/.test(amount) && +amount>=1500 && +amount<=10000000,'Nominal uji tidak valid')
    mkdirSync(dir,{recursive:true,mode:0o700})
    save('case',{provider:'duitku-nq-dev',orderRef:'UAT'+randomUUID().replaceAll('-',''),amount:+amount})
    return 'Kasus Nobu via Duitku dibuat secara lokal. Belum ada koneksi.'
  }
  check(['check','create','query'].includes(action),'Pilih prepare, check, create atau query')
  const auth=settings(env)
  const config=read('case')
  check(config?.provider==='duitku-nq-dev' && /^UAT[a-f0-9]{32}$/.test(config.orderRef) &&
    Number.isSafeInteger(config.amount) && config.amount>=1500 && config.amount<=10000000,'Kasus UAT salah')
  if (action==='check') return 'Pengaturan lokal lengkap. Akses NQ belum diuji.'
  const {orderRef}=config
  const expected={value:config.amount+'.00',currency:'IDR'}
  if (action==='create') {
    // Claim before POST. A timeout is ambiguous. Do not automatically create a second charge.
    save('attempt',{orderRef,created:new Date().toISOString()})
    const result=await post(action,{partnerReferenceNo:orderRef,amount:expected,
      additionalInfo:{productDetails:'DRACK Pay QRIS UAT',returnUrl:auth.returnUrl}},auth,request)
    check(result.partnerReferenceNo===orderRef && typeof result.referenceNo==='string' &&
      /^[!-~]{1,64}$/.test(result.referenceNo),'Referensi pembuatan berbeda')
    verifyQr(result.qrContent,{amount:config.amount,qrName:auth.qrName})
    save('order',{...config,partner:auth.partner,bankRef:result.referenceNo,qr:result.qrContent,state:'created'})
    return 'QR uji diterima di .nobu-uat/order.json. Pembayaran belum diverifikasi.'
  }
  // Serialize local inquiries so a late reply cannot overwrite a newer state.
  save('query-lock',{started:new Date().toISOString()})
  try {
    const order=read('order')
    check(order?.provider===config.provider && order.amount===config.amount && order.orderRef===orderRef &&
      order.partner===auth.partner && typeof order.bankRef==='string' && /^[!-~]{1,64}$/.test(order.bankRef),
      'Kasus atau proyek UAT berbeda')
    verifyQr(order.qr,{amount:config.amount,qrName:auth.qrName})
    const result=await post(action,{originalPartnerReferenceNo:orderRef,originalReferenceNo:order.bankRef,
      serviceCode:'47'},auth,request)
    check(result.originalPartnerReferenceNo===orderRef && result.originalReferenceNo===order.bankRef &&
      result.serviceCode==='47','Referensi pemeriksaan berbeda')
    check(result.amount?.currency===expected.currency && result.amount.value===expected.value,'Nominal atau mata uang berbeda')
    const channel=result.additionalInfo?.paymentMethod
    check(channel===undefined || channel==='NQ','Kanal pembayaran berbeda')
    const code=result.latestTransactionStatus
    check(typeof code==='string' && Object.hasOwn(states,code),'Status belum dapat dipastikan')
    const state=states[code]
    check(order.state===state || ['created','pending'].includes(order.state) ||
      (order.state==='paid' && state==='refunded'),'Status akhir tidak konsisten')
    if (state!==order.state) save('order',{...order,state},'w')
    return 'Status sandbox Duitku NQ: '+state+'. Tidak ada perubahan saldo di DrackPay.'
  } finally {
    unlinkSync(file('query-lock'))
  }
}

if (import.meta.main) {
  try {
    const [action,amount]=process.argv.slice(2)
    check(process.argv.length<=(action==='prepare'?4:3),'Argumen tidak sesuai')
    console.log(await runNobu(action,process.env,undefined,fetch,amount))
  } catch (error) {
    console.error(error.code ? 'Periksa folder .nobu-uat. Berkas yang sudah ada mencegah pengulangan.' : error.message)
    process.exitCode=1
  }
}

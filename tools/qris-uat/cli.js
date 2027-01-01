import {randomUUID} from 'node:crypto'
import {mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {verify,verifyQr} from './verify.js'

// These functions are exported to the Postman sandbox. They never send requests.
function before(pm, origin, action, config) {
  const url = pm.variables.replaceIn(pm.request.url.toString())
  const key = 'ina_state_' + config.orderRef
  pm.variables.unset('ina_action')
  if (!url.startsWith(origin + '/') || (action !== 'create' && !pm.variables.get(key))) {
    pm.execution.skipRequest()
    throw new Error('Periksa alamat UAT dan urutan permintaan')
  }
  pm.variables.set('ina_action',action)
  pm.variables.set('ina_order_ref',config.orderRef)
  pm.variables.set('ina_amount_idr',String(config.amount))
  if (pm.variables.get(key)) pm.variables.set('ina_bank_ref',JSON.parse(pm.variables.get(key)).bankRef)
}

function after(pm, config, mapping, validate) {
  const key = 'ina_state_' + config.orderRef
  const action = pm.variables.get('ina_action')
  const previous = pm.variables.get(key)
  pm.variables.unset('ina_action')
  pm.variables.unset(key)
  pm.variables.unset('ina_bank_ref')
  pm.test('DRACK Pay UAT · cek respons ' + action, () => {
    if (!['create','query','final'].includes(action)) throw new Error('Skrip pra-permintaan belum berjalan')
    let body
    try { body = pm.response.json() } catch { throw new Error('Respons bukan JSON') }
    const next = validate(config,mapping,{step:action === 'final' ? 'query' : action,
      http:pm.response.code,body},previous ? JSON.parse(previous) : null)
    if (action === 'final') {
      if (next.state !== config.expected) throw new Error('Hasil akhir berbeda dari target uji')
    } else {
      pm.variables.set(key,JSON.stringify(next))
      pm.variables.set('ina_bank_ref',next.bankRef)
    }
  })
}

function script(fn,...args) {
  return '(' + fn.toString() + ')(pm,' + args.map(a => typeof a === 'function' ?
    a.toString() : JSON.stringify(a)).join(',') + ')\n'
}

export function run(command, amount, dir = '.ina-uat') {
  const file = name => join(dir,name)
  function write(name,content,flag = 'wx') {
    const data = typeof content === 'string' ? content : JSON.stringify(content,null,2) + '\n'
    writeFileSync(file(name),data,{flag,mode:0o600})
  }
  function read(name) {
    try {
      if (statSync(file(name)).size > 1024*1024) throw Error()
      return JSON.parse(readFileSync(file(name),'utf8'))
    } catch { throw new Error('Periksa ' + name + ' (JSON maksimal 1 MiB)') }
  }
  if (command === 'prepare') {
    const idr = amount ?? '27500'
    if (!/^[1-9][0-9]{0,7}$/.test(idr) || +idr<1500 || +idr>10000000) throw new Error('Nominal uji tidak valid')
    mkdirSync(dir,{recursive:true,mode:0o700})
    const common = {successCode:'',code:'',orderRef:'',bankRef:''}
    write('case.json',{mode:'uat',orderRef:'UAT'+randomUUID().replaceAll('-','').slice(0,20),
      amount:+idr,merchantId:'',qrName:'',expected:'paid'})
    write('mapping.json',{sandboxOrigin:'',create:{...common,qr:''},
      query:{...common,merchantId:'',amount:'',currency:'',status:''},statusCodes:{}})
    write('responses.json',[])
    return 'Berkas lokal dibuat. Belum ada permintaan ke Bank INA.'
  }
  if (!['check','verify'].includes(command)) throw new Error('Pilih prepare, check, atau verify')
  const config = read('case.json'), mapping = read('mapping.json')
  verify(config,mapping,undefined)
  if (command === 'check') {
    const origin = mapping.sandboxOrigin
    // Only an exact, explicitly labelled UAT host. Never infer one from the production site.
    if (typeof origin !== 'string' ||
        !/^https:\/\/[a-z0-9.-]+$/.test(origin) ||
        !/(^|[.-])(sandbox|uat)([.-]|$)/.test(origin.slice(8)) ||
        !/\.(bankina\.id|bankina\.co\.id|binadigital\.id)$/.test(origin)) {
      throw new Error('Periksa origin HTTPS sandbox resmi Bank INA')
    }
    // Export only the test fields. Never embed unrelated local configuration.
    const {mode,orderRef,amount:idr,merchantId,qrName,expected} = config
    const testCase = {mode,orderRef,amount:idr,merchantId,qrName,expected}
    const paths = (spec,extras) => Object.fromEntries(['successCode','code','orderRef','bankRef',...extras]
      .map(k=>[k,spec[k]]))
    const profile = {create:paths(mapping.create,['qr']),statusCodes:mapping.statusCodes,
      query:paths(mapping.query,['merchantId','amount','currency','status'])}
    for (const action of ['create','query','final'])
      write(action+'-pre.js',script(before,origin,action,testCase),'w')
    write('post-response.js',verifyQr.toString() + '\n' + script(after,testCase,profile,verify),'w')
    return 'Pemetaan lengkap. Skrip Postman dibuat. Koneksi bank belum diuji.'
  }
  const responses = read('responses.json')
  if (!Array.isArray(responses) || !responses.length || responses.length > 100)
    throw new Error('Diperlukan 1–100 respons UAT')
  let current = null
  for (const [i,response] of responses.entries()) {
    try { current = verify(config,mapping,response,current) }
    catch (error) { throw new Error('Respons ke-' + (i+1) + ' gagal. ' + error.message) }
  }
  if (responses.at(-1).step !== 'query' || current.state !== config.expected)
    throw new Error('Hasil akhir belum sesuai target uji')
  return 'Pemeriksaan lokal sesuai target UAT (' + current.state + '). Tidak mengonfirmasi dana masuk.'
}

if (import.meta.main) {
  try {
    if (process.argv.length > (process.argv[2] === 'prepare' ? 4 : 3)) throw new Error('Argumen tidak sesuai')
    console.log(run(process.argv[2],process.argv[3]))
  } catch (error) {
    console.error(error.code ? 'Operasi berkas gagal. Periksa folder .ina-uat dan berkas yang sudah ada.' : error.message)
    process.exitCode = 1
  }
}

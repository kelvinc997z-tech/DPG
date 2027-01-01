export function verifyQr(payload,config) {
  function check(ok, reason) {
    if (!ok) throw new Error(reason)
  }
  const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)
  // EMV merchant-presented, printable ASCII subset. CRC detects errors, not authenticity.
  check(typeof payload === 'string' && payload.length <= 4096 && /^[ -~]+$/.test(payload), 'Format QR')
  const fields = {}
  for (let i = 0; i < payload.length;) {
    const header = payload.slice(i,i+4)
    check(/^\d{4}$/.test(header), 'Tag QR')
    const tag = header.slice(0,2), size = Number(header.slice(2))
    i += 4
    check(size > 0 && i + size <= payload.length && !own(fields,tag), 'Panjang atau tag QR ganda')
    fields[tag] = payload.slice(i,i+size)
    i += size
    if (tag === '63') check(i === payload.length && size === 4, 'Posisi CRC')
  }
  check(/^000201/.test(payload) && fields['01'] === '12', 'Harus QR dinamis')
  check(fields['53'] === '360' && fields['58'] === 'ID', 'Mata uang atau negara QR')
  check(/^[1-9][0-9]{0,7}(?:\.00)?$/.test(fields['54']) && Number(fields['54']) === config.amount,'Nominal QR berbeda')
  check(fields['59'] === config.qrName, 'Nama merchant QR berbeda')
  let crc = 0xffff
  for (let i=0; i<payload.length-4; i++) {
    crc ^= payload.charCodeAt(i) << 8
    for (let j=0; j<8; j++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff
  }
  check(fields['63'] === crc.toString(16).toUpperCase().padStart(4,'0'), 'CRC QR')
}

// Keep both functions self-contained. The same checks run on saved responses and in Postman.
// Paths and codes are supplied by the tester from the bank's approved UAT contract.
export function verify(config, mapping, response, previous = null) {
  function check(ok, reason) {
    if (!ok) throw new Error(reason)
  }
  const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)
  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v)
  const identifier = v => typeof v === 'string' && v.length > 0 && v.length <= 128 &&
    v.trim() === v && !/[\x00-\x1f\x7f]/.test(v)
  const states = ['pending','paid','failed','expired','cancelled','refunded']
  function amount(value) {
    check((Number.isSafeInteger(value) || typeof value === 'string') &&
      /^[1-9][0-9]{0,7}(?:\.00)?$/.test(String(value)) && Number(value) === config.amount,
      'Nominal berbeda atau tidak valid')
  }
  check(record(config) && config.mode === 'uat' && identifier(config.orderRef) &&
    identifier(config.merchantId) && identifier(config.qrName) &&
    Number.isSafeInteger(config.amount) && config.amount >= 1500 && config.amount <= 10000000 &&
    states.slice(1).includes(config.expected), 'Lengkapi data kasus UAT')
  check(record(mapping) && record(mapping.statusCodes), 'Pemetaan status belum tersedia')
  for (const operation of ['create','query']) {
    const spec = mapping[operation]
    check(record(spec) && identifier(spec.successCode), 'Lengkapi kode sukses bank')
    const keys = ['code','orderRef','bankRef',...(operation === 'create'
      ? ['qr'] : ['merchantId','amount','currency','status'])]
    const seen = new Set()
    for (const key of keys) {
      const path = spec[key]
      check(identifier(path) && path.split('.').every(p => p && !['__proto__','constructor','prototype'].includes(p)) &&
        !seen.has(path), 'Pemetaan belum lengkap atau ganda di ' + operation + '.' + key)
      seen.add(path)
    }
  }
  const codes = Object.entries(mapping.statusCodes)
  check(codes.every(([key,state]) => identifier(key) && states.includes(state)) &&
    codes.some(([,state]) => state === config.expected), 'Pemetaan status akhir belum siap')
  if (response === undefined) return // Offline preflight. This does not exercise the bank.

  check(record(response) && ['create','query'].includes(response.step), 'Gunakan create atau query resmi')
  check(Number.isInteger(response.http) && response.http >= 200 && response.http < 300 &&
    record(response.body), 'HTTP gagal atau isi respons tidak valid')
  const spec = mapping[response.step]
  function read(key) {
    let value = response.body
    for (const part of spec[key].split('.')) {
      check(record(value) && own(value,part), 'Kolom respons tidak ditemukan untuk ' + key)
      value = value[part]
    }
    return value
  }
  check(read('code') === spec.successCode, 'Kode respons bank tidak sukses')
  check(read('orderRef') === config.orderRef, 'Referensi pesanan berbeda')
  const bankRef = read('bankRef')
  check(identifier(bankRef), 'Referensi transaksi tidak valid')
  if (previous) {
    check(previous.orderRef === config.orderRef && previous.amount === config.amount &&
      previous.merchantId === config.merchantId && previous.qrName === config.qrName &&
      previous.bankRef === bankRef, 'Transaksi berubah selama pengujian')
  }
  if (response.step === 'create') {
    verifyQr(read('qr'),config)
    return previous || {orderRef:config.orderRef,merchantId:config.merchantId,qrName:config.qrName,
      amount:config.amount,bankRef,state:'created'}
  }
  check(previous, 'Respons pembuatan QR belum diperiksa')
  check(read('merchantId') === config.merchantId, 'Merchant berbeda')
  check(read('currency') === 'IDR', 'Mata uang bukan IDR')
  amount(read('amount'))
  const code = read('status')
  check(identifier(code) && own(mapping.statusCodes,code), 'Status bank tidak dikenal')
  const state = mapping.statusCodes[code]
  if (state === previous.state) return previous
  const open = ['created','pending'].includes(previous.state)
  check((open && state !== 'refunded') || (previous.state === 'paid' && state === 'refunded'),
    'Perubahan status tidak konsisten')
  return {...previous,state}
}

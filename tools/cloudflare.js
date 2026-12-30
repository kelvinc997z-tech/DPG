// Read-only. Never forward a zone credential to the public service checks.
const domain = 'drackpay.online'
const checks = [
  [domain + '/', 200],
  ['merchant.' + domain + '/login', 200],
  ['merchant.' + domain + '/api/registration', 200],
  ['merchant.' + domain + '/api/admin/me', 401],
  ['pay.' + domain + '/checkout/v2', 200],
  ['pay.' + domain + '/swap', 200]
]
const options = () => ({redirect:'error', signal:AbortSignal.timeout(15000)})
export async function publicCheck(get = fetch) {
  return Promise.all(checks.map(async ([path, expected]) => {
    try {
      const r = await get('https://' + path, options())
      const proxy = !!r.headers.get('cf-ray')
      const challenge = r.headers.get('cf-mitigated') === 'challenge'
      const type = r.headers.get('content-type') || ''
      const api = path.includes('/api/')
      const format = type.startsWith(api ? 'application/json' : 'text/html')
      await r.body?.cancel()
      return {path, status:r.status, proxy, challenge, ok:proxy && !challenge && format && r.status === expected}
    } catch {
      return {path, ok:false}
    }
  }))
}

export async function audit(token, get = fetch) {
  if (!token?.trim()) throw Error('CLOUDFLARE_API_TOKEN belum tersedia')
  async function read(path, optional = false) {
    const r = await get('https://api.cloudflare.com/client/v4/zones' + path,
      {...options(), headers:{Authorization:'Bearer ' + token.trim()}})
    const body = await r.json().catch(() => null)
    if (optional && r.status === 404) return 'HTTP 404'
    if (!r.ok || body?.success !== true) throw Error('Cloudflare API HTTP ' + r.status)
    return body.result
  }
  const zones = await read('?name=' + domain)
  const [zone] = zones
  if (zones.length !== 1 || zone.name !== domain || !/^[a-f0-9]{32}$/.test(zone.id)) throw Error('Zona tidak teridentifikasi')
  const summary = {zone:zone.name, status:zone.status, paused:zone.paused, plan:zone.plan?.name}
  for (const phase of ['http_request_firewall_managed','http_request_firewall_custom','ddos_l7']) {
    try {
      const entry = await read('/' + zone.id + '/rulesets/phases/' + phase + '/entrypoint', true)
      if (entry === 'HTTP 404') { summary[phase] = entry; continue }
      if (entry?.phase !== phase) throw Error()
      const rules = entry.rules
      summary[phase] = rules.map(rule => ({
        action:rule.action, enabled:rule.enabled, global:rule.expression === 'true',
        ruleset:rule.action_parameters?.id?.slice(-8),
        overrides:!!rule.action_parameters?.overrides
      }))
    } catch {
      summary[phase] = null
    }
  }
  return summary
}

if (import.meta.main) {
  const results = await publicCheck()
  console.table(results)
  if (!results.every(r => r.ok)) process.exitCode = 1
  if (!process.argv.includes('--public-only')) {
    try {
      const report = await audit(process.env.CLOUDFLARE_API_TOKEN)
      console.log(JSON.stringify(report, null, 2))
      if (Object.values(report).some(v => v === null || v === "HTTP 404") || report.paused !== false || report.status !== 'active') process.exitCode = 1
    } catch {
      console.error('Audit zona belum selesai. Periksa CLOUDFLARE_API_TOKEN dan izin baca zona, WAF, serta HTTP DDoS.')
      process.exitCode = 1
    }
  }
}

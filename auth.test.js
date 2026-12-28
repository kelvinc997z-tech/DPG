import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {gateway} from './server.js'

test('Dashboard access requires a merchant session', async t => {
  const key = 'x'.repeat(40)
  const server = gateway({
    url: 'https://example.invalid', address: '0x'+'1'.repeat(40), key, file: ':memory:'
  }).listen(0, '127.0.0.1')
  t.after(() => new Promise(resolve => server.close(resolve)))
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  function request(path, {cookie, body, from = origin} = {}) {
    const headers = cookie ? {cookie} : {}
    if (body) Object.assign(headers, {'content-type': 'application/json', origin: from})
    return fetch(origin + path, {
      redirect: 'manual', method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body)
    })
  }

  const pages = ['/dashboard', '/demo']
  async function assertDenied(path, cookie) {
    const res = await request(path, {cookie})
    if (res.status === 401) return
    assert.ok([302, 303, 307, 308].includes(res.status), path + ' returned ' + res.status)
    const target = new URL(res.headers.get('location'), origin)
    assert.equal(target.origin, origin)
    assert.equal(target.pathname, '/login')
  }

  await t.test('Checkout is public', async () => {
    assert.equal((await request('/checkout')).status, 200)
  })
  for (const path of pages) {
    await t.test('Unauthenticated GET ' + path, () => assertDenied(path))
  }
  await t.test('Invoices require credentials', async () => {
    assert.equal((await request('/api/invoices')).status, 401)
  })
  await t.test('Wrong key is rejected', async () => {
    const res = await request('/api/login', {body: {key: 'y'.repeat(40)}})
    assert.equal(res.status, 401)
  })
  await t.test('Cross-origin login is rejected', async () => {
    const res = await request('/api/login', {body: {key}, from: 'https://example.invalid'})
    assert.equal(res.status, 403)
  })
  await t.test('Login grants access until logout revokes the session', async () => {
    const login = await request('/api/login', {body: {key}})
    assert.equal(login.status, 200)
    const session = login.headers.getSetCookie().find(v => /;\s*HttpOnly\b/i.test(v))
    assert.ok(session, 'Expected HttpOnly session cookie')
    const cookie = session.split(';')[0]
    assert.ok(!cookie.includes(key))
    assert.match(session,/SameSite=Strict/i)
    assert.match(session,/Max-Age=43200/)
    assert.equal((await request("/api/logout",{cookie,body:{},from:"https://example.invalid"})).status,403)
    for (const path of pages) {
      const res = await request(path, {cookie})
      assert.equal(res.status, 200, path)
      assert.match(res.headers.get('cache-control') || '', /no-store/)
    }
    const invoices = await request('/api/invoices', {cookie})
    assert.equal(invoices.status, 200)
    assert.deepEqual(await invoices.json(), [])
    const logout = await request('/api/logout', {cookie, body: {}})
    assert.ok(logout.ok, 'Logout returned ' + logout.status)
    for (const path of pages) await assertDenied(path, cookie)
    assert.equal((await request('/api/invoices', {cookie})).status, 401)
  })
})

test('Expired sessions and repeated failed logins are rejected',async t=>{
  const key='x'.repeat(40)
  const server=gateway({url:'https://example.invalid',address:'0x'+'1'.repeat(40),key,file:':memory:'}).listen(0,'127.0.0.1')
  t.after(()=>server.close())
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  const login=value=>fetch(origin+'/api/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({key:value})})
  const response=await login(key)
  const cookie=response.headers.get('set-cookie').split(';')[0]
  const now=Date.now()
  let elapsed=11*3600000
  t.mock.method(Date,'now',()=>now+elapsed)
  assert.equal((await fetch(origin+'/api/invoices',{headers:{cookie}})).status,200)
  elapsed=12*3600000+1000
  assert.equal((await fetch(origin+'/api/invoices',{headers:{cookie}})).status,401)
  for(let i=0;i<5;i++)assert.equal((await login('bad')).status,401)
  assert.equal((await login(key)).status,429)
})

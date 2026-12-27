import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import WebSocket from 'ws'
import { groupApps, gridItem, letterIcon, startOrder, webPort, type Container } from '../src/apps.ts'
import { unframe } from '../src/docker.ts'
import { isPrivate, startServer } from '../src/server.ts'
import { cpuTimes, readMemory, readNetworks } from '../src/system.ts'
import { asResize } from '../src/terminal.ts'

const box = (name: string, over: Partial<Container> = {}): Container => ({ Id: name.padEnd(64, '0'), Names: [`/${name}`], Image: `${name}:1`, State: 'running', Labels: {}, Ports: [], ...over })
const part = (project: string, service: string, over: Partial<Container> = {}) => box(`${project}-${service}`, { ...over, Labels: { 'com.docker.compose.project': project, 'com.docker.compose.service': service, ...over.Labels } })
const port = (PrivatePort: number, PublicPort?: number) => ({ PrivatePort, PublicPort, Type: 'tcp' })

test('containers started together are one app, opened through the part with a web page', () => {
  const apps = groupApps([part('passbolt', 'db'), part('passbolt', 'server', { Ports: [port(443, 8443), port(80, 80)] }), box('gitea', { Ports: [port(22, 2222), port(3000, 3000)] })])
  assert.deepEqual(apps.map((a) => [a.name, a.parts.length]), [['gitea', 1], ['passbolt', 2]])
  assert.deepEqual(apps.map((a) => gridItem(a).port), ['3000', '80'])
})
test('HomeOS and its helpers are never listed', () => {
  assert.deepEqual(groupApps([part('homeos', 'homeos', { Labels: { 'homeos.self': 'true' } }), part('homeos', 'other'), box('helper', { Labels: { 'homeos.self': 'helper' } }), box('web')]).map((a) => a.name), ['web'])
})
test('a container named like a project keeps its own name', () => {
  assert.equal(new Set(groupApps([part('web', 'a'), box('web')]).map((a) => a.name)).size, 2)
})
test('an app with only SSH, or nothing published, has no web page', () => {
  assert.equal(webPort(box('a', { Ports: [port(22, 2222)] })).port, '')
  assert.equal(webPort(box('a', { Ports: [port(80)] })).port, '')
  assert.deepEqual(webPort(box('a', { Ports: [port(443, 8443)] })), { port: '8443', scheme: 'https' })
})
test('parts start after what they need, even when they need each other', () => {
  const needs = (d: string) => ({ Labels: { 'com.docker.compose.depends_on': d } })
  assert.deepEqual(startOrder([part('p', 'web', needs('db:service_healthy:false,cache')), part('p', 'db'), part('p', 'cache', needs('web'))]).map((c) => c.Labels['com.docker.compose.service']), ['db', 'cache', 'web'])
})
test('a name cannot put markup into its icon', () => assert.ok(!decodeURIComponent(letterIcon('<script>')).includes('<script')))
test('reads the system files', () => {
  assert.deepEqual(cpuTimes('cpu  10 0 10 70 10 0 0 0 5 0\ncpu0 1 1\n'), { total: 100, idle: 80 })
  assert.equal(readMemory('MemTotal: 1000 kB\nMemAvailable: 250 kB\n').usedPercent, 75)
  const row = (n: string) => ` ${n}: 100 1 0 0 0 0 0 0 200 1 0 0 0 0 0 0\n`
  assert.deepEqual(readNetworks(['lo', 'eth0', 'veth1a', 'br-12', 'docker0', 'tailscale0'].map(row).join(''), 5).map((n) => [n.name, n.bytesRecv, n.bytesSent]), [['eth0', 100, 200], ['tailscale0', 100, 200]])
})
test('takes the headers out of Docker output', () => {
  const piece = (t: string) => { const h = Buffer.alloc(8); h[0] = 1; h.writeUInt32BE(Buffer.byteLength(t), 4); return Buffer.concat([h, Buffer.from(t)]) }
  assert.equal(unframe(Buffer.concat([piece('one\n'), piece('two é\n')])), 'one\ntwo é\n')
})
test('only home networks and Tailscale are answered', () => {
  for (const ip of ['127.0.0.1', '::ffff:192.168.1.9', '10.1.1.1', '172.20.0.1', '100.64.0.5', '::1', 'fd7a:115c::1', 'fe80::1']) assert.ok(isPrivate(ip), ip)
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '192.169.0.1', '2a02:586::1', '', undefined]) assert.ok(!isPrivate(ip), String(ip))
})
test('typed text is not mistaken for a new size', () => {
  assert.deepEqual(asResize('{"type":"resize","cols":100,"rows":30}'), { cols: 100, rows: 30 })
  assert.equal(asResize('{"a":1}'), undefined)
})

// ---- The whole server, without Docker
const dir = mkdtempSync(join(tmpdir(), 'homeos-')), web = join(dir, 'web'), data = join(dir, 'data')
let base = '', it: ReturnType<typeof startServer>, token = '', refresh = ''
before(async () => {
  mkdirSync(web); writeFileSync(join(web, 'index.html'), '<title>HomeOS</title>'); writeFileSync(join(dir, 'secret.txt'), 'secret')
  it = startServer({ dataDir: data, webDir: web, port: 0, linkPort: 0 })
  await new Promise((r) => it.server.once('listening', r))
  base = `http://127.0.0.1:${(it.server.address() as AddressInfo).port}`
})
after(() => { it.server.closeAllConnections(); it.server.close() })
const call = async (method: string, path: string, body?: unknown, auth = token) => {
  const r = await fetch(base + path, { method, headers: { ...(auth ? { Authorization: auth } : {}) }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) })
  const text = await r.text()
  return { status: r.status, headers: r.headers, body: text.startsWith('{') ? JSON.parse(text) : text }
}

test('setup needs the code from the server, and works once', async () => {
  assert.deepEqual((await call('GET', '/v1/users/status')).body.data, { initialized: false })
  const make = (code: string, password = 'long enough') => call('POST', '/v1/users/register', { code, username: ' sam ', password })
  assert.equal((await make('WRONG')).status, 403)
  assert.equal((await make(it.accounts.setupCode, 'short')).status, 400)
  const made = await make(it.accounts.setupCode.toLowerCase())
  assert.equal(made.body.data.user.username, 'sam')
  token = made.body.data.token.access_token; refresh = made.body.data.token.refresh_token
  assert.equal((await make(it.accounts.setupCode)).status, 403)
  assert.equal(statSync(join(data, 'homeos.json')).mode & 0o777, 0o600)
  const saved = readFileSync(join(data, 'homeos.json'), 'utf8')
  for (const secret of ['long enough', token, refresh]) assert.ok(!saved.includes(secret))
})
test('nothing private is answered without a sign-in', async () => {
  for (const [method, path] of [['GET', '/v1/users/current'], ['GET', '/v2/app_management/web/appgrid'], ['PUT', '/v1/sys/state/off'], ['PUT', '/v1/sys/state/restart'], ['POST', '/v1/sys/ssh-login'], ['GET', '/v1/sys/logs'], ['GET', '/v1/container/usage'], ['GET', '/v1/features'], ['GET', '/v1/users/current/custom/system'], ['PUT', '/v2/app_management/compose/x/status'], ['GET', '/v1/users/avatar'], ['GET', '/v1/nothing']] as const)
    for (const auth of ['', 'nonsense']) assert.equal((await call(method, path, method === 'GET' ? undefined : {}, auth)).status, 401, path)
  assert.equal((await fetch(`${base}/v1/sys/logs?token=${token}`)).status, 401) // only pictures and live connections may carry it in the address
  for (const path of ['/v1/events', '/v1/sys/wsssh', `/v1/container/${'a'.repeat(64)}/terminal`]) {
    const status = await new Promise((r) => new WebSocket(`${base.replace('http', 'ws')}${path}?token=no`).on('unexpected-response', (_q, s) => r(s.statusCode)).on('error', () => {}))
    assert.equal(status, 401, path)
  }
})
test('choices are kept, and odd names do no harm', async () => {
  await call('POST', '/v1/users/current/custom/system', { lang: 'de_de' })
  assert.deepEqual((await call('GET', '/v1/users/current/custom/system')).body.data, { lang: 'de_de' })
  assert.equal((await call('GET', '/v1/users/current/custom/constructor')).body.data, '')
  assert.equal((await call('POST', '/v1/users/current/custom/__proto__', { x: 1 })).status, 400)
})
test('pictures: only real kinds, under names nobody can guess or steer', async () => {
  const form = (type: string) => { const f = new FormData(); f.append('file', new Blob(['<svg/>'], { type }), '../../x.svg'); return f }
  const path = (await call('POST', '/v1/users/current/image/wallpaper', form('image/svg+xml'))).body.data.online_path
  const got = await call('GET', path, undefined, '')
  assert.equal(got.status, 200); assert.match(got.headers.get('content-security-policy')!, /sandbox/)
  assert.equal((await call('POST', '/v1/users/current/image/wallpaper', form('text/html'))).status, 400)
  for (const p of ['../homeos.json', '%2e%2e%2fhomeos.json', '/etc/passwd']) assert.equal((await call('GET', `/v1/users/image?path=${p}`)).status, 404)
})
test('serves the page, and no file outside it', async () => {
  assert.match((await call('GET', '/')).body, /HomeOS/)
  for (const p of ['/..%2fsecret.txt', '/%2e%2e/secret.txt', '/../data/homeos.json', '/missing']) assert.equal((await call('GET', p)).status, 404)
  assert.equal((await call('GET', '/%')).status, 400)
})
test('live numbers reach a signed-in page', async () => {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/v1/events?token=${token}`)
  const event: any = await new Promise((r) => ws.on('message', (d) => r(JSON.parse(d.toString()))))
  assert.equal(event.name, 'casaos:system:utilization'); assert.ok(event.properties.sys_mem.total > 0)
  ws.close()
})
test('changing the password ends every other sign-in and its live connections', async () => {
  const other = (await call('POST', '/v1/users/login', { username: 'sam', password: 'long enough' })).body.data.token
  const ws = new WebSocket(`${base.replace('http', 'ws')}/v1/events?token=${other.access_token}`), closed = new Promise((r) => ws.on('close', r))
  await new Promise((r) => ws.on('open', r))
  assert.equal((await call('PUT', '/v1/users/current/password', { old_password: 'nope', password: 'another one' })).status, 400)
  assert.equal((await call('PUT', '/v1/users/current/password', { old_password: 'long enough', password: 'another one' })).status, 200)
  assert.equal(await closed, 4401)
  assert.equal((await call('GET', '/v1/users/current', undefined, other.access_token)).status, 401)
  assert.equal((await call('POST', '/v1/users/refresh', { refresh_token: other.refresh_token })).status, 401)
  assert.equal((await call('GET', '/v1/users/current')).status, 200)
})
test('a sign-in can be renewed, and signing out ends it', async () => {
  const next = (await call('POST', '/v1/users/refresh', { refresh_token: refresh }, '')).body.data
  assert.equal((await call('GET', '/v1/users/current', undefined, next.access_token)).status, 200)
  await call('POST', '/v1/users/logout', {}, next.access_token)
  assert.equal((await call('GET', '/v1/users/current', undefined, token)).status, 401)
  assert.equal((await call('POST', '/v1/users/refresh', { refresh_token: refresh }, '')).status, 401)
})
test('guessing is slowed down, also when tried all at once', async () => {
  const tries = await Promise.all(Array.from({ length: 12 }, () => call('POST', '/v1/users/login', { username: 'sam', password: 'guess' }, '')))
  assert.equal(tries.filter((t) => t.status === 400).length, 5)
  assert.equal((await call('POST', '/v1/users/login', { username: 'sam', password: 'another one' }, '')).status, 429)
})

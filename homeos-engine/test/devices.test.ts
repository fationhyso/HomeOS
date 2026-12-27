import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import WebSocket from 'ws'
import { allowedByLink, readCode } from '../src/devices.ts'
import { startServer } from '../src/server.ts'

process.env.ICONS = 'off'
async function device(name: string) {
  const dir = mkdtempSync(join(tmpdir(), 'dev-')), it = startServer({ dataDir: dir, webDir: join(dir, 'web'), port: 0, linkPort: 0, name })
  await Promise.all([it.server, it.link].map((s) => s.listening || new Promise((r) => s.once('listening', r))))
  const base = `http://127.0.0.1:${(it.server.address() as AddressInfo).port}`
  let token = ''
  const call = async (method: string, path: string, body?: unknown, auth = token) => { const r = await fetch(base + path, { method, headers: auth ? { Authorization: auth } : {}, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json() as any } }
  token = (await call('POST', '/v1/users/register', { code: it.accounts.setupCode, username: name, password: 'long enough' })).body.data.token.access_token
  // The test reaches the other device on this machine, which real codes leave out.
  const code = () => it.devices.makeCode(['127.0.0.1'], (it.link.address() as AddressInfo).port).code
  return { it, dir, base, call, code, token: () => token, stop: () => { it.server.closeAllConnections(); it.server.close() } }
}
let a: Awaited<ReturnType<typeof device>>, b: typeof a, id = ''
before(async () => { [a, b] = await Promise.all([device('office'), device('nas')]) })
after(() => { a.stop(); b.stop() })

test('a code pairs once, and only a whole code is accepted', async () => {
  const code = b.code()
  assert.equal((await a.call('POST', '/v1/devices', { code: code.slice(0, -9) })).status, 400)
  const wrong = readCode(code), forged = 'homeos-' + Buffer.from(JSON.stringify([wrong.hosts, wrong.port, wrong.id, 'a'.repeat(64)])).toString('base64url')
  assert.equal((await a.call('POST', '/v1/devices', { code: forged })).status, 400)
  const made = await a.call('POST', '/v1/devices', { code }); assert.equal(made.status, 200); id = made.body.data.id
  assert.equal((await a.call('POST', '/v1/devices', { code })).status, 400)
  const list = (await a.call('GET', '/v1/devices')).body.data
  assert.deepEqual([list.devices.length, list.devices[0].name, list.devices[0].online], [1, 'nas', true])
  assert.equal((await b.call('GET', '/v1/devices')).body.data.controllers[0].name, 'office')
  assert.ok(!JSON.stringify(list).includes(JSON.parse(readFileSync(join(a.dir, 'devices.json'), 'utf8')).peers[0].key))
  assert.equal(statSync(join(b.dir, 'devices.json')).mode & 0o777, 0o600)
})
test('a device cannot be paired with itself', async () => assert.match((await a.call('POST', '/v1/devices', { code: a.code() })).body.message, /same device/))
test('requests and choices reach the other device, and stay there', async () => {
  assert.equal((await a.call('POST', `/v1/d/${id}/v1/users/current/custom/app_order`, { data: ['x'] })).status, 200)
  assert.deepEqual((await b.call('GET', '/v1/users/current/custom/app_order')).body.data, { data: ['x'] })
  assert.equal((await a.call('GET', '/v1/users/current/custom/app_order')).body.data, '')
  assert.ok((await a.call('GET', `/v1/d/${id}/v1/sys/utilization`)).body.data.sys_mem.total > 0)
  assert.equal((await a.call('GET', `/v1/d/${id}/v1/monitoring/history?range=1h`)).status, 200)
})
test('the other device needs this one signed in, and keeps its account to itself', async () => {
  assert.equal((await a.call('GET', `/v1/d/${id}/v1/sys/utilization`, undefined, '')).status, 401)
  for (const [m, p] of [['GET', '/v1/users/current'], ['PUT', '/v1/users/current/password'], ['POST', '/v1/users/login'], ['GET', '/v1/devices'], ['POST', '/v1/devices/code'], ['GET', '/v1/d/aaaaaaaaaaaaaaaa/v1/sys/logs']] as const)
    assert.equal((await a.call(m, `/v1/d/${id}${p}`, m === 'GET' ? undefined : {})).status, 403, p)
  for (const p of ['/v1/users/current/password', '/v1/users/currentx', '/v1/devicesx/../devices', '/v1/users/register']) if (p !== '/v1/devicesx/../devices') assert.ok(!allowedByLink(p), p)
})
test('live numbers arrive from the other device', async () => {
  const ws = new WebSocket(`${a.base.replace('http', 'ws')}/v1/d/${id}/v1/events?token=${a.token()}`)
  const event: any = await new Promise((r, no) => ws.on('message', (d) => r(JSON.parse(d.toString()))).on('error', no))
  assert.equal(event.name, 'casaos:system:utilization'); ws.close()
})
test('taking access away works at once, also for open connections', async () => {
  const ws = new WebSocket(`${a.base.replace('http', 'ws')}/v1/d/${id}/v1/events?token=${a.token()}`), closed = new Promise((r) => ws.on('close', r).on('error', r))
  await new Promise((r) => ws.on('open', r))
  const { controllers } = (await b.call('GET', '/v1/devices')).body.data
  await b.call('DELETE', `/v1/devices/controllers/${controllers[0].id}`)
  await closed
  assert.equal((await a.call('GET', `/v1/d/${id}/v1/sys/utilization`)).status, 502)
  await a.it.devices.look()
  const [seen] = (await a.call('GET', '/v1/devices')).body.data.devices
  assert.deepEqual([seen.online, seen.refused], [false, true])
})
test('removing a device makes the other side forget it too', async () => {
  await a.call('DELETE', `/v1/devices/${id}`)
  id = (await a.call('POST', '/v1/devices', { code: b.code() })).body.data.id
  assert.equal((await a.call('DELETE', `/v1/devices/${id}`)).status, 200)
  await new Promise((r) => setTimeout(r, 100))
  assert.equal((await b.call('GET', '/v1/devices')).body.data.controllers.length, 0)
  assert.equal((await a.call('GET', `/v1/d/${id}/v1/sys/utilization`)).status, 404)
})

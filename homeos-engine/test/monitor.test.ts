import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Container } from '../src/apps.ts'
import { Icons, imageName } from '../src/icons.ts'
import { Monitor, readRules } from '../src/monitor.ts'
import { localAddresses } from '../src/system.ts'

const start = 1_800_000_000, reading = (cpu: number) => ({ cpu, mem: 40, disk: 60, temp: 50, up: 10, down: 20 })
function filled(minutes: number, cpu: (m: number) => number | undefined) {
  const m = new Monitor(':memory:')
  for (let i = 0; i < minutes; i++) { const c = cpu(i); if (c !== undefined) m.add(start + i * 60, reading(c), [{ name: 'web', cpu: c / 2, mem: 100 }]) }
  return { m, end: start + (minutes - 1) * 60 }
}
test('history: minutes for the last hour, averages further back, and gaps stay gaps', () => {
  const { m, end } = filled(180, (i) => (i >= 150 && i < 160 ? undefined : i < 90 ? 10 : 30))
  const hour = m.history('1h', end), day = m.history('24h', end)
  assert.equal(hour.points.length, 51); assert.equal(hour.apps[0]!.name, 'web'); assert.equal(hour.apps[0]!.cpu, 15)
  assert.deepEqual([...new Set(day.points.map((p) => p.cpu))], [10, 30])
  assert.ok(day.points.length >= 15 && day.points.length <= 17)
})
test('old readings go away', () => {
  const m = new Monitor(':memory:')
  m.add(start, reading(1), []); m.add(start + 40 * 86400, reading(2), [])
  assert.equal(m.history('30d', start + 86400).points.length, 0)
})
test('an alert needs a lasting problem, comes once, and ends by itself', () => {
  const said: string[] = [], rules = readRules({ cpu: { on: true, limit: 80, minutes: 5 } }), m = new Monitor(':memory:')
  m.onAlert = (text, over) => said.push(`${over ? 'over' : 'new'} ${text}`)
  const run = (from: number, list: number[]) => list.forEach((c, i) => { m.add(start + (from + i) * 60, reading(c), []); m.check(start + (from + i) * 60, rules) })
  run(0, [10, 100, 10, 10, 10]); assert.deepEqual(said, [])
  run(5, [95, 95, 95, 95, 95, 95, 95]); assert.equal(said.length, 1); assert.match(String(said[0]), /^new Processor use/)
  run(12, [5, 5, 5]); assert.equal(said.length, 2); assert.match(String(said[1]), /^over/)
})
test('turning a rule off ends its alert', () => {
  const m = new Monitor(':memory:')
  m.add(start, reading(1), []); m.check(start, readRules({ disk: { on: true, limit: 50, minutes: 1 } }))
  assert.equal(m.alerts()[0]!.ended, null)
  m.check(start, readRules({ disk: { on: false } })); assert.notEqual(m.alerts()[0]!.ended, null)
})
test('odd settings fall back to sensible ones', () => {
  const r = readRules({ cpu: { limit: 'x', minutes: 999 }, send: 'file:///etc/passwd' })
  assert.deepEqual([r.cpu, r.send], [{ on: true, limit: 90, minutes: 60 }, ''])
})
test('icons match the app, not what it is built with', () => {
  const dir = mkdtempSync(join(tmpdir(), 'icons-')); mkdirSync(join(dir, 'icons'))
  writeFileSync(join(dir, 'icons', 'list.json'), JSON.stringify({ svg: ['adguard-home.svg', 'nginx.svg', 'gitea.svg', 'passbolt.svg', '../x.svg'], png: ['hermes.png'] }))
  const icons = new Icons(dir), of = (name: string, image: string, chosen?: unknown) => icons.match({ name, main: { Image: image } as Container }, chosen)
  assert.equal(of('home', 'adguard/adguardhome:latest'), 'adguard-home')
  assert.equal(of('gitea', 'docker.gitea.com/gitea:latest'), 'gitea')
  assert.equal(of('hermes', 'nousresearch/hermes-agent'), 'hermes')
  assert.equal(of('passbolt', 'mariadb'), 'passbolt')
  assert.equal(of('my-site', 'nginx:alpine'), undefined)
  assert.equal(of('my-site', 'nginx:alpine', 'nginx'), 'nginx')
  assert.equal(of('gitea', 'gitea', ''), undefined)
  assert.ok(!icons.names().some((n) => n.includes('.')))
  assert.equal(imageName('a.b:5000/x/y:1@sha256:ff'), 'y')
})
test('finds the addresses of this machine, without those Docker made', () => {
  const at = (ip: string) => `           |-- ${ip}\n              /32 host LOCAL\n`
  assert.deepEqual(localAddresses(`${at('127.0.0.1')}${at('192.168.1.50')}${at('172.17.0.1')}${at('192.168.1.50')}           |-- 192.168.1.255\n              /32 link BROADCAST\n${at('100.64.0.5')}`, new Set(['172.17.0.1'])), ['192.168.1.50', '100.64.0.5'])
})

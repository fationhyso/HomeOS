import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { managedItem } from '../src/apps.ts'
import { Catalogue, readShelf } from '../src/catalogue.ts'
import { Installed, goodName, isNewer, listening, readPlan, tooWide, withNewerImages } from '../src/compose.ts'
import { Files } from '../src/files.ts'
import { readZip } from '../src/zip.ts'

const dir = mkdtempSync(join(tmpdir(), 'homeos-store-'))

function zip(files: Record<string, string>) {
  const parts: Buffer[] = [], list: Buffer[] = []
  let at = 0
  for (const [name, text] of Object.entries(files)) {
    const body = deflateRawSync(text), n = Buffer.from(name), head = Buffer.alloc(30), entry = Buffer.alloc(46)
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(text.length, 22); head.writeUInt16LE(n.length, 26)
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(Buffer.byteLength(text), 24); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(at, 42)
    parts.push(head, n, body); list.push(entry, n); at += 30 + n.length + body.length
  }
  const all = Buffer.concat(list), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(all.length, 12); end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, all, end])
}
const app = (name: string, more = '') => `name: ${name}\nservices:\n  ${name}:\n    image: org/${name}:1.2\nx-casaos:\n  main: ${name}\n  author: CasaOS Team\n  port_map: "8000"\n  title:\n    en_us: The ${name}\n${more}`
const good = zip({ 'x/Apps/One/docker-compose.yml': app('one'), 'x/Apps/Two/docker-compose.yml': app('two').replace('CasaOS Team', 'Two Inc') + '  developer: Two Inc\n', 'x/Apps/Bad/docker-compose.yml': 'name: [', 'x/Apps/Odd/docker-compose.yml': app('../../etc'), 'x/recommend-list.json': '[{"appid":"two"}]', 'x/Apps/One/icon.png': 'no' })

test('reads apps from a list, leaving out broken ones and bad names', () => {
  const at = join(dir, 'good.zip'); writeFileSync(at, good)
  const shelf = readShelf(at)
  assert.deepEqual([Object.keys(shelf.apps), shelf.best], [['one', 'two'], ['two']])
  assert.equal(readZip(at, () => true, 100).has('x/Apps/One/docker-compose.yml'), false, 'too large when unpacked')
  for (const broken of [Buffer.from('hello'), Buffer.alloc(0), good.subarray(0, good.length - 30), good.subarray(200)]) { writeFileSync(at, broken); assert.throws(() => readShelf(at)) }
})
test('sources are added, searched and removed', async () => {
  const web = createServer((req, res) => (req.url === '/a.zip' ? res.end(good) : req.url === '/bad' ? res.end('nope') : res.writeHead(404).end())).listen(0)
  after(() => web.close())
  const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`, data = mkdtempSync(join(dir, 'data-')), c = new Catalogue(data)
  assert.throws(() => c.check('file:///etc/passwd'), /http/); assert.throws(() => c.check('x'))
  await assert.rejects(c.add(`${base}/bad`)); await assert.rejects(c.add(`${base}/gone`), /404/)
  assert.equal(c.sources.length, 1)
  await c.add(c.check(`${base}/a.zip`))
  assert.throws(() => c.check(`${base}/a.zip`), /before/)
  const again = new Catalogue(data) // kept on disk
  assert.deepEqual(Object.keys(again.list()), ['one', 'two'])
  assert.deepEqual([Object.keys(again.list({ best: true })), Object.keys(again.list({ maker: 'by_casaos' })), Object.keys(again.list({ maker: 'official' }))], [['two'], ['one'], ['two']])
  assert.match(again.yaml('one'), /store_app_id: one/)
  assert.throws(() => again.yaml('constructor'), /no longer/)
  assert.throws(() => again.remove(0)); again.remove(1); assert.equal(again.ready, false)
})
test('names that could leave their folder are refused', () => {
  for (const n of ['a', 'my-app_2']) assert.ok(goodName(n)); for (const n of ['', '..', 'a/b', 'A', '-a', 'a.b', undefined, 5]) assert.ok(!goodName(n), String(n))
  const i = new Installed(mkdtempSync(join(dir, 'i-')), new Files(dir, dir))
  assert.throws(() => i.yaml('../x')); assert.throws(() => i.yaml('gitea'), /did not install/)
})
test('plans the ports, images and folders of an app', () => {
  const service = (over: object) => ({ services: { web: { image: 'a:1', ...over } } })
  assert.deepEqual(readPlan(service({ ports: [{ published: '80', target: 80, protocol: 'tcp' }, { published: '90-92', protocol: 'udp' }, { target: 5 }], volumes: [{ type: 'bind', source: '/DATA/x' }, { type: 'volume', source: 'v' }] }), '/data/apps/a'),
    { images: ['a:1'], ports: [{ port: 80, protocol: 'tcp' }, ...[90, 91, 92].map((port) => ({ port, protocol: 'udp' }))], folders: ['/DATA/x'], writes: ['/DATA/x'] })
  assert.throws(() => readPlan(service({ build: '.' }), '/d'), /ready-made/)
  assert.throws(() => readPlan(service({ volumes: [{ type: 'bind', source: '/data/apps/a/conf' }] }), '/data/apps/a'), /"conf"/)
  assert.throws(() => readPlan({}, '/d'), /no services/)
})
test('knows which folders an app may change', () => {
  const plan = readPlan({ services: { web: { image: 'a:1', volumes: [{ type: 'bind', source: '/home/me/', read_only: true }, { type: 'bind', source: '/home/me/app/' }] } }, volumes: { v: { driver_opts: { type: 'none', o: 'bind', device: '/home/me' } }, plain: {} } }, '/d')
  assert.deepEqual([plan.folders, plan.writes], [['/home/me', '/home/me/app'], ['/home/me/app', '/home/me']])
})
test('an app never gets a whole home folder, drive or system folder', () => {
  const drives = new Set(['/', '/home/me/NAS', '/mnt/disk', '/run/lock'])
  for (const f of ['/', '/home', '/home/me', '/home/me/NAS', '/mnt', '/mnt/disk', '/DATA', '/DATA/AppData', '/etc', '/var', '/var/lib/docker']) assert.ok(tooWide(f, drives), f)
  for (const f of ['/home/me/nextcloud', '/home/me/NAS/nextcloud', '/mnt/disk/films', '/DATA/Media', '/DATA/AppData/app', '/var/run/docker.sock', '/run/lock', '/dev', '/etc/localtime']) assert.ok(!tooWide(f, drives), f)
})
test('finds the ports the server listens on', () => {
  const table = 'sl local rem st\n 0: 00000000:0050 00000000:0000 0A 0\n 1: 0100007F:1F90 0100007F:0001 01 0\n'
  assert.deepEqual(listening(table, 'tcp'), [80]); assert.deepEqual(listening(' x\n 0: 00000000:0035 00000000:0000 07', 'udp'), [53])
})
test('only moves to a higher version of the same kind', () => {
  for (const [a, b] of [['1.2', '1.10'], ['v1', 'v1.0.1'], ['1.2-alpine', '1.3-alpine']]) assert.ok(isNewer(a!, b!), `${a} ${b}`)
  for (const [a, b] of [['1.10', '1.2'], ['1.2', '1.2.0'], ['latest', '1.2'], ['1.2', '1.3-alpine'], ['1', 'latest'], ['', '1']]) assert.ok(!isNewer(a!, b!), `${a} ${b}`)
  const mine = app('one').replace('    image', () => '    environment: { KEEP: "a$$b" }\n    image')
  const next = withNewerImages(mine, app('one').replace(':1.2', ':1.3'))
  assert.match(next, /org\/one:1\.3/); assert.match(next, /a\$\$b/)
  assert.equal(withNewerImages(mine, app('one').replace('org/one:1.2', 'other/one:9')), mine)
})
test('an installed app without containers is still shown, as stopped', () => {
  const item = managedItem({ name: 'one', about: { main: 'one', port_map: 8000, title: { en_us: 'The One' } }, services: { one: { image: 'org/one:1.2' } } })
  assert.deepEqual([item.status, item.port, item.image, item.title, item.is_uncontrolled], ['exited', '8000', 'org/one:1.2', { en_us: 'The One' }, false])
  assert.equal(managedItem({ name: 'one', about: {}, services: {} }).title.en_us, 'One')
})

import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Files } from '../src/files.ts'

const top = mkdtempSync(join(tmpdir(), 'homeos-files-')), root = join(top, 'host'), proc = join(top, 'proc'), f = new Files(root, proc)
for (const d of ['DATA/AppData/one', 'DATA/Media/film', 'home/me', 'mnt/disk/in', 'etc']) mkdirSync(join(root, d), { recursive: true })
mkdirSync(join(proc, '1'), { recursive: true }); writeFileSync(join(proc, '1/mountinfo'), '1 0 8:1 / / rw - ext4 x rw\n2 1 8:2 / /DATA/Media/usb\\040stick rw - ext4 x rw\n')
mkdirSync(join(root, 'DATA/Media/usb stick')); mkdirSync(join(root, 'DATA/Media/keep'))
writeFileSync(join(root, 'etc/passwd'), 'server'); writeFileSync(join(root, 'DATA/a.txt'), 'hello'); writeFileSync(join(top, 'secret'), 'outside')
symlinkSync('/etc', join(root, 'DATA/toetc')); symlinkSync('../../../../../secret', join(root, 'DATA/up')); symlinkSync('/DATA/loop', join(root, 'DATA/loop'))
const status = (n: number) => (e: any) => e.status === n || assert.fail(`${e.status} ${e.message}`)

test('links are followed as the server would, never out of it', async () => {
  assert.equal(await f.real('/DATA/toetc/passwd'), '/etc/passwd'); assert.equal(await f.text('/DATA/toetc/passwd'), 'server')
  assert.equal(await f.real('/DATA/up'), '/secret'); await assert.rejects(f.text('/DATA/up')); await assert.rejects(f.real('/DATA/loop'), /circles/)
  assert.equal(f.clean('/../../x'), '/x'); for (const p of ['x', '', undefined, '/a\0b']) assert.throws(() => f.clean(p))
})
test('lists folders and says where changes are possible', async () => {
  const data = await f.list('/DATA')
  assert.equal(data.writable, true); assert.deepEqual(data.content.find((e) => e.name === 'a.txt')?.size, 5); assert.equal(data.content.find((e) => e.name === 'toetc')?.is_dir, true)
  assert.equal((await f.list('/etc')).writable, false); assert.equal((await f.list('/DATA/toetc')).writable, false); await assert.rejects(f.list('/none'), status(404))
  assert.deepEqual((await f.places()).map((p) => p.path), ['/DATA', '/home/me', '/mnt/disk', '/'])
})
test('system folders, main folders and connected drives cannot be changed', async () => {
  for (const p of ['/', '/etc', '/etc/passwd', '/DATA', '/DATA/AppData', '/home/me', '/mnt/disk', '/DATA/../etc/passwd', '/DATA/toetc/passwd']) { await assert.rejects(f.remove([p]), status(403), p); await assert.rejects(f.rename(p, 'x'), status(403), p) }
  for (const p of ['/DATA/Media', '/DATA/Media/usb stick']) await assert.rejects(f.remove([p]), /drive is connected at \/DATA\/Media\/usb stick/)
  await assert.rejects(f.makeFolder('/etc', 'x'), status(403)); await assert.rejects(f.makeFolder('/DATA/toetc', 'x'), status(403)); await assert.rejects(f.makeFolder('/mnt', 'x'), status(403))
  for (const n of ['..', '.', '', 'a/b', undefined, 'x'.repeat(300)]) await assert.rejects(f.makeFolder('/DATA', n))
})
test('makes, renames, copies, moves and deletes', async () => {
  await f.makeFolder('/DATA', 'New one'); await assert.rejects(f.makeFolder('/DATA', 'New one'), status(409))
  await f.rename('/DATA/New one', '-rf'); await (await f.transfer(['/DATA/a.txt'], '/DATA/-rf', false))()
  assert.equal(readFileSync(join(root, 'DATA/-rf/a.txt'), 'utf8'), 'hello')
  await (await f.transfer(['/DATA/a.txt'], '/DATA', false))(); assert.ok(existsSync(join(root, 'DATA/a copy.txt')))
  await assert.rejects(f.transfer(['/DATA/a.txt'], '/DATA/-rf', true), status(409)); await assert.rejects(f.transfer(['/DATA/-rf'], '/DATA/-rf', false), /inside itself/)
  await (await f.transfer(['/DATA/-rf'], '/DATA/Media/keep', true))(); assert.ok(!existsSync(join(root, 'DATA/-rf')) && existsSync(join(root, 'DATA/Media/keep/-rf/a.txt')))
  await (await f.remove(['/DATA/Media/keep/-rf', '/DATA/a copy.txt', '/DATA/toetc']))()
  assert.ok(!existsSync(join(root, 'DATA/Media/keep/-rf')) && existsSync(join(root, 'etc/passwd')), 'deleting a link keeps what it leads to'); assert.throws(() => lstatSync(join(root, 'DATA/toetc')))
})
test('uploads whole files only, and sends them back in full or in part', async () => {
  const web = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://x')
    try { if (req.method === 'PUT') { await f.upload(url.searchParams.get('path')!, url.searchParams.has('replace'), req); res.end() } else (await f.send(url.pathname.slice(1), url.searchParams.has('save'), req))(res) } catch (e: any) { res.writeHead(e.status ?? 500).end(e.message) }
  }).listen(0)
  after(() => web.close())
  const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`, put = (path: string, body: string, more = '') => fetch(`${base}/?path=${encodeURIComponent(path)}${more}`, { method: 'PUT', body }).then((r) => r.status)
  assert.deepEqual([await put('/DATA/ü.mp3', '0123456789'), await put('/DATA/ü.mp3', 'x'), await put('/etc/x', 'x'), await put('/DATA/ü.mp3', 'abcdefghij', '&replace')], [200, 409, 403, 200])
  assert.ok(!readdirSync(join(root, 'DATA')).some((n) => n.endsWith('.part')))
  const { ticket, view } = await f.ticket('/DATA/ü.mp3'); assert.equal(view, 'audio/mpeg')
  const part = await fetch(`${base}/${ticket}`, { headers: { Range: 'bytes=2-4' } }); assert.deepEqual([part.status, await part.text(), part.headers.get('content-range')], [206, 'cde', 'bytes 2-4/10'])
  assert.equal(await (await fetch(`${base}/${ticket}`, { headers: { Range: 'bytes=-3' } })).text(), 'hij'); assert.equal((await fetch(`${base}/${ticket}`, { headers: { Range: 'bytes=99-' } })).status, 416)
  const saved = await fetch(`${base}/${ticket}?save`); assert.match(saved.headers.get('content-disposition')!, /attachment; filename\*=UTF-8''%C3%BC\.mp3/); await saved.text()
  writeFileSync(join(root, 'DATA/evil.html'), '<script>1</script>'); const page = await fetch(`${base}/${(await f.ticket('/DATA/evil.html')).ticket}`)
  assert.deepEqual([page.headers.get('content-type'), /attachment/.test(page.headers.get('content-disposition')!)], ['application/octet-stream', true]); await page.text()
  const tar = Buffer.from(await (await fetch(`${base}/${(await f.ticket('/DATA/Media')).ticket}`)).arrayBuffer()); assert.ok(tar.includes('Media/film'))
  assert.equal((await fetch(`${base}/${'0'.repeat(64)}`)).status, 404)
})

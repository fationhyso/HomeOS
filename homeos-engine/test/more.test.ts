import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Accounts } from '../src/accounts.ts'
import { CasaOS } from '../src/casaos.ts'
import { Installed } from '../src/compose.ts'
import { Files } from '../src/files.ts'
import { Storage, readDrives, type Run } from '../src/storage.ts'
import { Weather, readChoice } from '../src/weather.ts'

const top = () => { const dir = mkdtempSync(join(tmpdir(), 'homeos-more-')), root = join(dir, 'host'), proc = join(dir, 'proc'), data = join(dir, 'data'); for (const d of [join(root, 'mnt'), join(proc, '1'), data]) mkdirSync(d, { recursive: true }); return { root, proc, dataDir: data } }
const block = (name: string, over: object = {}) => ({ name, path: `/dev/${name}`, type: 'part', size: 1e9, fstype: null, label: null, uuid: null, mountpoints: [null], tran: null, ro: false, model: null, serial: null, fsused: null, fsavail: null, ...over })
const pi = block('mmcblk0', { type: 'disk', children: [block('mmcblk0p1', { fstype: 'vfat', uuid: 'A', mountpoints: ['/boot/firmware'] }), block('mmcblk0p2', { fstype: 'ext4', uuid: 'B', mountpoints: ['/'] })] })
const stick = (mount: string | null = null, over = {}) => block('sda', { type: 'disk', tran: 'usb', model: 'Fast Stick ', serial: 'S1', children: [block('sda1', { fstype: 'ext4', label: 'My photos!', uuid: 'c-1', mountpoints: [mount], ...over })] })
const report = (...blockdevices: object[]) => ({ blockdevices })

test('weather asks nothing until a place is chosen, never sends an exact position, and rests between questions', async () => {
  const asked: string[] = []
  let broken = false
  const w = new Weather(async (url) => { asked.push(url); if (broken) throw new Error('down'); return url.includes('geocoding') ? { results: [{ name: 'Athens', admin1: 'Attica', country: 'Greece', latitude: 37.98376, longitude: 23.72784 }] } : { current: { temperature_2m: 12.4, weather_code: 3, is_day: 0 }, daily: { time: ['2026-12-27'], weather_code: [61], temperature_2m_max: [14], temperature_2m_min: [8] } } })
  assert.deepEqual(await w.read(undefined), { place: null }); assert.deepEqual(await w.search('a'), []); assert.equal(asked.length, 0)
  const [place] = await w.search('Athens & x'); assert.deepEqual(place, { name: 'Athens', area: 'Attica, Greece', lat: 38, lon: 23.7 }); assert.match(asked[0]!, /name=Athens%20%26%20x$/)
  const choice = readChoice({ place: { ...place, lat: 37.98376 }, unit: 'x' }); assert.deepEqual([choice!.place.lat, choice!.unit], [38, 'c'])
  const got: any = await w.read(choice); await w.read(choice); assert.equal(asked.length, 2); assert.deepEqual([got.now, got.days[0].rain], [{ temp: 12.4, code: 3, day: false }, null])
  broken = true; const none: any = await w.read({ ...choice!, unit: 'f' }); assert.equal(none.now, null); await assert.rejects(w.search('Oslo'), /internet/)
  for (const bad of ['', null, {}, { place: { name: 'x' } }, { place: { name: 'x', lat: 99, lon: 0 } }, { place: { name: 'x', lat: null, lon: null } }]) assert.equal(readChoice(bad), undefined)
})
test('the drive the server runs from can only be looked at', () => {
  const [a, b] = readDrives(report(pi, stick('/mnt/x'), block('zram0', { type: 'disk' }), block('loop0', { type: 'loop' }), block('sr0', { type: 'disk', size: 0 })))
  assert.deepEqual([a!.system, a!.parts.map((p) => p.can), Boolean(a!.format)], [true, ['', ''], true]); assert.deepEqual([b!.name, b!.usb, b!.parts[0]!.can, b!.format], ['Fast Stick', true, 'disconnect', 'Disconnect it first.'])
  assert.equal(readDrives(report(pi, stick())).length, 2)
  for (const disk of [stick('[SWAP]'), stick('/var/lib/docker'), stick('/home')]) assert.ok(readDrives(report(disk))[0]!.system)
  for (const over of [{ fstype: 'linux_raid_member' }, { fstype: 'crypto_LUKS' }, { children: [block('vg', { type: 'lvm' })] }]) assert.match(readDrives(report(stick(null, over)))[0]!.format, /group/)
  assert.match(readDrives(report({ ...stick(), ro: true }))[0]!.format, /protected/)
})
function rig(disks: () => object[], over: (c: string[]) => { code: number; out?: string; err?: string } | undefined = () => undefined) {
  const at = top(), did: string[][] = [], run: Run = async (c) => { const o = over(c); if (o) return { out: '', err: '', ...o }; if (c[0] === 'lsblk') return { code: 0, out: JSON.stringify(report(...disks())), err: '' }; did.push(c); return { code: 0, out: '', err: '' } }
  return { at, did, storage: new Storage(run, new Files(at.root, at.proc), at) }
}
test('drives are connected in /mnt, remembered, and kept while an app uses them', async () => {
  let mount: string | null = null
  const { at, did, storage } = rig(() => [pi, stick(mount)])
  mkdirSync(join(at.root, 'mnt/My-photos')); writeFileSync(join(at.root, 'mnt/My-photos/old'), 'keep')
  assert.deepEqual(await storage.connect('/dev/sda1'), { mount: '/mnt/My-photos-2' }); assert.deepEqual(did, [['mount', '-o', 'nosuid,nodev', '/dev/sda1', '/mnt/My-photos-2']])
  for (const p of ['/dev/mmcblk0p2', '/dev/sdb1', '/dev/sda', '']) await assert.rejects(storage.connect(p))
  mount = '/mnt/My-photos-2'
  await assert.rejects(storage.disconnect('/dev/sda1', async () => ['jellyfin']), /jellyfin uses this drive/); assert.equal(did.length, 1)
  await assert.rejects(storage.disconnect('/dev/mmcblk0p2', async () => []), /runs from/)
  // after a restart
  mkdirSync(join(at.root, 'dev/disk/by-uuid'), { recursive: true }); const again = rig(() => []); writeFileSync(join(again.at.dataDir, 'drives.json'), readFileSync(join(at.dataDir, 'drives.json')))
  const back = new Storage(async (c) => { again.did.push(c); return { code: 1, out: '', err: 'bad superblock' } }, new Files(at.root, at.proc), { ...at }), said: string[] = []
  await back.restore((t) => said.push(t)); assert.equal(again.did.length, 0, 'not plugged in')
  writeFileSync(join(at.root, 'dev/disk/by-uuid/c-1'), ''); await back.restore((t) => said.push(t)); await back.restore((t) => said.push(t))
  assert.deepEqual([again.did.length, said.length], [1, 1], 'a drive that fails is not tried over and over')
  await storage.disconnect('/dev/sda1', async () => []); assert.deepEqual(did.at(-1), ['umount', '/mnt/My-photos-2']); assert.ok(!existsSync(join(at.root, 'mnt/My-photos-2'))); assert.equal(readFileSync(join(at.root, 'mnt/My-photos/old'), 'utf8'), 'keep')
})
test('erasing needs the right name, the same drive, and nothing in use', async () => {
  let disks: object[] = [pi, stick()]
  const { did, storage } = rig(() => disks), [system, usb] = await storage.list()
  await assert.rejects(storage.format(system!.id, system!.name, 'x', 'ext4'), /runs from/)
  await assert.rejects(storage.format(usb!.id, 'fast stick', 'x', 'ext4'), /not the name/)
  for (const n of ['', 'a'.repeat(12), '-x', 'a;b']) await assert.rejects(storage.format(usb!.id, 'Fast Stick', n, 'ext4'))
  await assert.rejects(storage.format(usb!.id, 'Fast Stick', 'x', 'btrfs'))
  const erase = await storage.format(usb!.id, 'Fast Stick', 'Photos', 'ext4')
  disks = [pi, { ...stick(), serial: 'OTHER' }]; await assert.rejects(erase(), /changed/)
  disks = [pi, stick('/mnt/x')]; await assert.rejects(erase(), /Disconnect/); assert.deepEqual(did, [], 'nothing was touched')
})
test('brings the look over from CasaOS without changing it', async () => {
  const at = top(), files = new Files(at.root, at.proc), c = new CasaOS(files), installed = new Installed(at.dataDir, files), accounts = new Accounts(at.dataDir), pictures = join(at.dataDir, 'p')
  mkdirSync(pictures); assert.deepEqual(await c.look(new Set(), installed), { found: false })
  const home = join(at.root, 'var/lib/casaos'); for (const d of ['1', 'apps/jelly', 'apps/gone']) mkdirSync(join(home, d), { recursive: true })
  const put = (n: string, v: unknown) => writeFileSync(join(home, '1', `${n}.json`), JSON.stringify(v))
  writeFileSync(join(home, '1/wallpaper.jpg'), 'picture'); put('wallpaper', { path: 'SERVER_URL/v1/users/image?path=/var/lib/casaos/1/wallpaper.jpg&time=1' }); put('app_order', { data: ['b', 'a'] }); put('link', [{ name: 'Router' }, { bad: 1 }])
  for (const n of ['jelly', 'gone']) writeFileSync(join(home, `apps/${n}/docker-compose.yml`), `name: ${n}\nservices: {}\n`)
  accounts.setCustom('link', [{ name: 'Mine' }])
  assert.deepEqual(await c.bring(new Set(['jelly']), installed, accounts, pictures), ['wallpaper', 'app order', 'links', 'jelly'])
  assert.deepEqual([(accounts.custom('link') as any[]).map((l) => l.name), installed.has('gone'), readFileSync(join(pictures, readdirSync(pictures)[0]!), 'utf8')], [['Mine', 'Router'], false, 'picture'])
  put('wallpaper', { path: 'SERVER_URL/v1/users/image?path=/var/lib/casaos/1/../../../../etc/shadow.jpg' }); assert.equal((await c.look(new Set(), installed) as any).wallpaper.includes('shadow'), false)
})

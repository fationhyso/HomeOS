import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { Drives, between, readCounters, readHealth } from '../src/drives.ts'
import { Monitor, readRules } from '../src/monitor.ts'

const line = (name: string, n: number[]) => `   8       0 ${name} ${n.join(' ')} 0 0 0 0 0 0`
const ata = (raw: Record<number, number>, passed = true) => ({ smart_status: { passed }, temperature: { current: 41 }, power_on_time: { hours: 12345 }, power_cycle_count: 80, ata_smart_attributes: { table: [5, 197, 198].map((id) => ({ id, name: `Attr_${id}`, value: 100, thresh: 10, when_failed: '', raw: { value: raw[id] ?? 0, string: String(raw[id] ?? 0) } })) } })

/** A made-up server with a system card, a USB hard drive and an empty card reader. */
function server() {
  const dir = mkdtempSync(join(tmpdir(), 'drives-')), put = (path: string, body = '') => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), body) }
  for (const [name, real, files] of [
    ['mmcblk0', 'devices/mmc/block/mmcblk0', { size: '1000', 'device/type': 'SD', 'device/name': 'SD', 'device/cid': 'abc' }],
    ['sda', 'devices/usb1/1-1/block/sda', { size: '2000', 'device/model': 'Big Disk  ', 'device/wwid': 'w1', 'queue/rotational': '1' }],
    ['sdb', 'devices/usb1/1-2/block/sdb', { size: '0' }], ['loop0', 'devices/virtual/block/loop0', { size: '9' }]] as const) {
    for (const [f, body] of Object.entries(files)) put(`sys/${real}/${f}`, `${body}\n`)
    mkdirSync(join(dir, 'sys/block'), { recursive: true }); symlinkSync(join(dir, 'sys', real), join(dir, 'sys/block', name))
  }
  mkdirSync(join(dir, 'sys/dev/block'), { recursive: true })
  for (const [number, real] of [['179:2', 'devices/mmc/block/mmcblk0/mmcblk0p2'], ['8:1', 'devices/usb1/1-1/block/sda/sda1']] as const) { mkdirSync(join(dir, 'sys', real)); symlinkSync(join(dir, 'sys', real), join(dir, 'sys/dev/block', number)) }
  mkdirSync(join(dir, 'root/mnt/My Disk'), { recursive: true })
  put('proc/1/mountinfo', '26 1 179:2 / / rw - ext4 /dev/root rw\n30 1 8:1 / /mnt/My\\040Disk rw - ext4 /dev/sda1 rw\n31 1 8:1 / /srv/deeper/copy/of/it rw - ext4 /dev/sda1 rw\n32 1 8:1 /sub /x rw - ext4 /dev/sda1 rw\n33 1 0:5 / /proc rw - proc proc rw\n')
  const stats = (sda: number[]) => put('proc/diskstats', [line('mmcblk0', [1, 0, 1, 1, 1, 0, 1, 1, 0, 1]), line('sda', sda), line('sda1', sda)].join('\n'))
  return { dir, put, stats, options: { proc: join(dir, 'proc'), sys: join(dir, 'sys'), root: join(dir, 'root') } }
}

test('drive speed, activity and response time come from two readings', () => {
  const [a, b] = [[100, 0, 2000, 500, 10, 0, 100, 50, 0, 1000], [200, 0, 4000, 1500, 10, 0, 100, 50, 0, 31000]].map((n) => readCounters(line('sda', n)).get('sda')!)
  assert.deepEqual(between(a!, b!, 60), { read: 2000 * 512 / 60, write: 0, busy: 50, rwait: 10, wwait: null })
  assert.equal(between(b!, a!, 60), undefined)
})
test('finds real drives, what they hold, and tells them apart', async () => {
  const s = server(), list = await new Drives(async () => ({ code: 0, out: '', err: '' }), s.options).list()
  assert.deepEqual(list.map((d) => [d.device, d.name, d.kind, d.size, d.system, d.parts.map((p) => p.mount)]), [['mmcblk0', 'SD card', 'SD card', 512000, true, ['/']], ['sda', 'Big Disk', 'USB drive', 1024000, false, ['/mnt/My Disk']]])
  assert.notEqual(list[0]!.id, list[1]!.id); assert.ok(list[1]!.parts[0]!.used <= list[1]!.parts[0]!.size)
  rmSync(s.dir, { recursive: true })
})
test('a reading is skipped at the start and after a drive is plugged in again', async () => {
  const s = server(), d = new Drives(async () => ({ code: 0, out: '', err: '' }), s.options), of = async (now: number) => (await d.sample(now)).samples.map((x) => Math.round(x.write))
  s.stats([5, 0, 5, 5, 5, 0, 1000, 5, 0, 5]); assert.deepEqual(await of(100), [])
  s.stats([5, 0, 5, 5, 6, 0, 7000, 9, 0, 9]); assert.deepEqual(await of(160), [0, 51200])
  s.stats([1, 0, 1, 1, 1, 0, 1, 1, 0, 1]); assert.deepEqual(await of(220), [0])
  rmSync(s.dir, { recursive: true })
})
test('health: good, worn, failing, and honest when nothing is known', () => {
  const good = readHealth(ata({}), 7)
  assert.deepEqual([good.state, good.temp, good.checked], ['good', 41, 7]); assert.deepEqual(good.facts[0], ['Powered on', '12,345 hours']); assert.equal(good.readings.length, 3)
  const worn = readHealth(ata({ 5: 8 }), 0); assert.equal(worn.state, 'worn'); assert.match(worn.text, /^8 replaced sectors$/)
  assert.equal(readHealth(ata({}, false), 0).state, 'failing')
  const nvme = (over = {}) => readHealth({ smart_status: { passed: true }, nvme_smart_health_information_log: { critical_warning: 0, percentage_used: 3, available_spare: 100, available_spare_threshold: 10, media_errors: 0, data_units_written: 4_000_000, ...over } }, 0)
  assert.equal(nvme().state, 'good'); assert.deepEqual(nvme().facts.at(-1), ['Written in total', '2.05 TB'])
  assert.equal(nvme({ percentage_used: 95 }).state, 'worn'); assert.equal(nvme({ available_spare: 5 }).state, 'failing'); assert.equal(nvme({ critical_warning: 4 }).state, 'failing')
  for (const nothing of [undefined, {}, { smartctl: { exit_status: 1 } }]) assert.equal(readHealth(nothing, 0).state, 'unknown')
})
test('drives are asked without waking them, and awkward USB cases a second way', async () => {
  const s = server(), asked: string[] = []
  let answer = (c: string[]): unknown => (c.includes('sat') ? ata({ 197: 2 }) : { smartctl: { messages: [{ string: 'Unknown USB bridge' }] } })
  const d = new Drives(async (c) => { asked.push(c.join(' ')); return { code: 0, out: JSON.stringify(answer(c)), err: '' } }, s.options), [card, disk] = await d.list()
  assert.equal(d.healthOf(disk!), undefined)
  await Promise.all([d.check(1), d.check(1)])
  assert.deepEqual(asked, ['smartctl -j -a -n standby /dev/sda', 'smartctl -j -a -n standby -d sat /dev/sda'])
  assert.equal(d.healthOf(card!)!.text, 'SD cards do not report their health'); assert.equal(d.healthOf(disk!)!.state, 'worn')
  answer = () => ({ smartctl: { messages: [{ string: 'Device is in STANDBY mode, exit(2)' }] } })
  await d.check(2); assert.equal(d.healthOf(disk!)!.checked, 1)
  s.put('sys/devices/mmc/block/mmcblk0/device/life_time', '0x01 0x0b\n'); await d.check(3); assert.equal(d.healthOf(card!)!.state, 'failing')
  rmSync(s.dir, { recursive: true })
})
test('drive history and alerts for space, heat and health', () => {
  const m = new Monitor(':memory:'), said: string[] = [], rules = readRules({}), t0 = 1_800_000_000, base = { cpu: 1, mem: 1, disk: 1, temp: 1, up: 0, down: 0 }
  m.onAlert = (text, over) => said.push(`${over ? 'over ' : ''}${text}`)
  for (let i = 0; i < 40; i++) m.add(t0 + i * 60, base, [], [{ id: 'a', used: 95, read: i, write: 0, busy: 5, rwait: null, wwait: 2, temp: 75 }, { id: 'sys', used: 99, read: 0, write: 0, busy: 0, rwait: null, wwait: null, temp: null }])
  const end = t0 + 39 * 60, a = { id: 'a', name: 'Big Disk', system: false, problem: '' }, sys = { id: 'sys', name: 'Card', system: true, problem: '' }
  assert.equal(m.drive('a', '1h', end).length, 40); assert.equal((m.drive('a', '24h', end)[0] as any).rwait, null); assert.equal(m.drive('b', '1h', end).length, 0)
  m.checkDrives(end, rules, [a, sys]); m.checkDrives(end, rules, [a, sys])
  assert.deepEqual(said.splice(0), ['Big Disk is full to 95% (limit 90%)', 'Big Disk is at 75°C (limit 70°C)'])
  m.checkDrives(end, rules, [{ ...a, problem: '8 replaced sectors' }]); assert.match(said.splice(0).join(), /^Big Disk: 8 replaced sectors\./)
  m.checkDrives(end, rules, []); assert.equal(said.length, 3); assert.ok(said.every((x) => x.startsWith('over ')))
})

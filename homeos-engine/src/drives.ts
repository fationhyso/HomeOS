import { createHash } from 'node:crypto'
import { readFile, readdir, realpath, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import type { Run } from './storage.ts'

export interface DriveSample { id: string; used: number | null; read: number; write: number; busy: number; rwait: number | null; wwait: number | null; temp: number | null }
export interface Health { state: 'good' | 'worn' | 'failing' | 'unknown'; text: string; facts: [string, string][]; readings: [string, string][]; temp: number | null; checked: number }
export interface Space { mount: string; size: number; used: number }
export interface Disk { id: string; device: string; name: string; kind: string; size: number; system: boolean; parts: Space[] }
interface Counters { reads: number; readBytes: number; readMs: number; writes: number; writeBytes: number; writeMs: number; busyMs: number }

const text = (path: string) => readFile(path, 'utf8').then((t) => t.replace(/\0/g, '').trim(), () => '')
const count = (n: number) => n.toLocaleString('en')
const VIRTUAL = /^(loop|ram|zram|nbd|dm-|md|sr|fd)/

/** Running totals for each block device. A sector here is always 512 bytes. */
export function readCounters(diskstats: string) {
  const found = new Map<string, Counters>()
  for (const line of diskstats.split('\n')) {
    const f = line.trim().split(/\s+/), n = f.slice(3).map(Number)
    if (f[2] && n.length >= 10) found.set(f[2], { reads: n[0]!, readBytes: n[2]! * 512, readMs: n[3]!, writes: n[4]!, writeBytes: n[6]! * 512, writeMs: n[7]!, busyMs: n[9]! })
  }
  return found
}
/** What happened between two readings. Totals that went down mean the drive was plugged in again. */
export function between(a: Counters, b: Counters, seconds: number) {
  if (seconds <= 0 || (Object.keys(a) as (keyof Counters)[]).some((k) => b[k] < a[k])) return undefined
  const reads = b.reads - a.reads, writes = b.writes - a.writes
  return {
    read: (b.readBytes - a.readBytes) / seconds, write: (b.writeBytes - a.writeBytes) / seconds, busy: Math.min(100, (b.busyMs - a.busyMs) / seconds / 10),
    rwait: reads ? (b.readMs - a.readMs) / reads : null, wwait: writes ? (b.writeMs - a.writeMs) / writes : null,
  }
}

/** Turns a drive's own health report (SMART) into a verdict, a few facts, and every reading. */
export function readHealth(r: any, now: number): Health {
  const facts: [string, string][] = [], readings: [string, string][] = [], worries: string[] = [], bad: string[] = []
  const nvme = r?.nvme_smart_health_information_log, table: any[] = r?.ata_smart_attributes?.table ?? []
  const passed = r?.smart_status?.passed, temp = Number.isFinite(r?.temperature?.current) && r.temperature.current > 0 ? Number(r.temperature.current) : null
  const fact = (name: string, value: unknown, unit = '') => { if (typeof value === 'number' && Number.isFinite(value)) facts.push([name, `${count(value)}${unit}`]) }
  if (passed === false) bad.push('The drive says it is failing')
  fact('Powered on', r?.power_on_time?.hours, ' hours'); fact('Times started', r?.power_cycle_count)
  if (nvme) {
    if (nvme.critical_warning > 0 && passed !== false) bad.push('The drive has raised a warning')
    fact('Life used', nvme.percentage_used, '%'); fact('Spare space left', nvme.available_spare, '%'); fact('Data errors', nvme.media_errors)
    if (typeof nvme.data_units_written === 'number') facts.push(['Written in total', `${count(Math.round(nvme.data_units_written * 512_000 / 1e10) / 100)} TB`])
    if (nvme.percentage_used >= 90) worries.push(`${nvme.percentage_used}% of its expected life is used`)
    if (nvme.media_errors > 0) worries.push(`${count(nvme.media_errors)} data errors`)
    if (nvme.available_spare < nvme.available_spare_threshold) bad.push('It has run out of spare space')
    for (const [k, v] of Object.entries(nvme)) if (typeof v === 'number') readings.push([k.replace(/_/g, ' '), count(v)])
  }
  for (const a of table) {
    const raw = Number(a.raw?.value ?? 0), damaged = ({ 5: 'replaced sectors', 197: 'sectors waiting to be replaced', 198: 'unreadable sectors' } as Record<number, string>)[a.id]
    if (damaged) { facts.push([damaged[0]!.toUpperCase() + damaged.slice(1), count(raw)]); if (raw > 0) worries.push(`${count(raw)} ${damaged}`) }
    if (a.when_failed === 'now' && passed !== false) bad.push(`${String(a.name).replace(/_/g, ' ')} is below its limit`)
    readings.push([String(a.name).replace(/_/g, ' '), `${a.raw?.string ?? raw} (${a.value}, limit ${a.thresh})`])
  }
  const known = typeof passed === 'boolean' || nvme || table.length, state = bad.length ? 'failing' : worries.length ? 'worn' : known ? 'good' : 'unknown'
  return { state, text: [...bad, ...worries].join('. ') || (known ? 'No problems reported' : 'This drive does not report its health'), facts, readings, temp, checked: Math.floor(now) }
}

export class Drives {
  private run: Run
  private proc: string
  private sys: string
  private root: string
  private last = new Map<string, Counters>()
  private lastTime = 0
  private health = new Map<string, Health>()
  private checking?: Promise<void>
  /** `run` starts smartctl with access to the server's drives. */
  constructor(run: Run, { proc, sys = '/sys', root }: { proc: string; sys?: string; root: string }) { this.run = run; this.proc = proc; this.sys = sys; this.root = root }

  /** Which drive each connected folder is on. Only the shortest folder counts when a drive shows up in several. */
  private async spaces() {
    const places = new Map<string, string>(), found = new Map<string, Space[]>()
    for (const line of (await text(join(this.proc, '1/mountinfo'))).split('\n')) {
      const f = line.split(' '), number = f[2], mount = (f[4] ?? '').replace(/\\(\d{3})/g, (_, n) => String.fromCharCode(parseInt(n, 8)))
      if (number && mount && !number.startsWith('0:') && f[3] === '/' && (!places.has(number) || mount.length < places.get(number)!.length)) places.set(number, mount)
    }
    for (const [number, mount] of places) {
      const real = await realpath(join(this.sys, 'dev/block', number)).catch(() => ''), disk = real.match(/\/block\/([^/]+)/)?.[1]
      const s = disk && await statfs(join(this.root, mount)).catch(() => undefined)
      if (!disk || !s || !s.blocks) continue
      // Space kept back for the system counts as used, the same as on the home screen.
      const size = s.blocks * s.bsize
      found.set(disk, [...(found.get(disk) ?? []), { mount, size, used: size - s.bavail * s.bsize }])
    }
    return found
  }

  async list(): Promise<Disk[]> {
    const spaces = await this.spaces(), seen = new Set<string>(), disks: Disk[] = []
    for (const device of (await readdir(join(this.sys, 'block')).catch(() => [] as string[])).filter((n) => !VIRTUAL.test(n) && !/boot\d|rpmb/.test(n)).sort()) {
      const at = join(this.sys, 'block', device), of = (name: string) => text(join(at, name))
      const size = Number(await of('size')) * 512
      if (!size) continue // an empty card reader
      const [model, plain, type, spin, real] = await Promise.all([of('device/model'), of('device/name'), of('device/type'), of('queue/rotational'), realpath(at).catch(() => '')])
      const mark = await of('device/cid') || await of('wwid') || await of('device/wwid') || await of('device/serial') || device
      let id = createHash('sha256').update(JSON.stringify([mark, model, size])).digest('hex').slice(0, 16)
      if (seen.has(id)) id = createHash('sha256').update(id + device).digest('hex').slice(0, 16) // two cheap sticks can claim to be the same one
      seen.add(id)
      const card = device.startsWith('mmcblk'), usb = /\/usb\d/.test(real)
      const kind = card ? (type === 'MMC' ? 'Built-in storage (eMMC)' : 'SD card') : device.startsWith('nvme') ? 'NVMe SSD' : usb ? 'USB drive' : spin === '1' ? 'Hard drive' : 'SSD'
      const parts = spaces.get(device) ?? []
      disks.push({ id, device, name: model || (card && plain.length > 2 ? plain : kind), kind, size, system: parts.some((p) => p.mount === '/'), parts })
    }
    return disks
  }

  /** One reading for each drive, covering the time since the last call. */
  async sample(now: number): Promise<{ disks: Disk[]; samples: DriveSample[] }> {
    const [disks, stats] = await Promise.all([this.list(), text(join(this.proc, 'diskstats'))]), counters = readCounters(stats), samples: DriveSample[] = []
    const next = new Map<string, Counters>()
    for (const d of disks) {
      const c = counters.get(d.device), before = this.last.get(d.id)
      if (!c) continue
      next.set(d.id, c)
      const did = before && between(before, c, now - this.lastTime)
      if (did) samples.push({ id: d.id, ...did, used: d.parts.length ? Math.max(...d.parts.map((p) => (p.used / p.size) * 100)) : null, temp: await this.temperature(d, now) })
    }
    this.last = next; this.lastTime = now
    return { disks, samples }
  }
  private async temperature(d: Disk, now: number) {
    const at = join(this.sys, 'block', d.device, 'device')
    for (const folder of [at, join(at, 'hwmon')]) for (const name of await readdir(folder).catch(() => [] as string[])) {
      const heat = /^hwmon\d+$/.test(name) ? Number(await text(join(folder, name, 'temp1_input'))) / 1000 : 0
      if (heat > 0) return heat
    }
    const h = this.health.get(d.id)
    return h && now - h.checked < 5400 ? h.temp : null
  }

  healthOf(d: Disk): Health | undefined { return this.health.get(d.id) }
  /** Asks every drive how it is doing. A sleeping drive is left asleep and keeps its last report. */
  check(now: number) {
    this.checking ??= (async () => {
      const disks = await this.list(), here = new Set(disks.map((d) => d.id))
      for (const id of this.health.keys()) if (!here.has(id)) this.health.delete(id)
      for (const d of disks) {
        const health = d.device.startsWith('mmcblk') ? await this.card(d, now) : await this.smart(d, now)
        if (health) this.health.set(d.id, health)
      }
    })().finally(() => { this.checking = undefined })
    return this.checking
  }
  private async card(d: Disk, now: number): Promise<Health> {
    const at = join(this.sys, 'block', d.device, 'device'), [life, end] = await Promise.all([text(join(at, 'life_time')), text(join(at, 'pre_eol_info'))])
    const steps = life.split(/\s+/).map(Number).filter((n) => n >= 1 && n <= 11), eol = Number(end) || 0
    if (!steps.length && !eol) return { state: 'unknown', text: d.kind === 'SD card' ? 'SD cards do not report their health' : 'This drive does not report its health', facts: [], readings: [], temp: null, checked: Math.floor(now) }
    const worst = Math.max(0, ...steps), state = worst >= 11 || eol >= 3 ? 'failing' : worst >= 10 || eol === 2 ? 'worn' : 'good'
    const used = worst >= 11 ? 'More than 100%' : `${(worst - 1) * 10} to ${worst * 10}%`
    return { state, text: state === 'good' ? 'No problems reported' : state === 'worn' ? 'It is close to the end of its expected life' : 'It has passed its expected life', facts: worst ? [['Life used', used]] : [], readings: [], temp: null, checked: Math.floor(now) }
  }
  private async smart(d: Disk, now: number): Promise<Health | undefined> {
    for (const way of [[], ['-d', 'sat']]) { // some USB cases only answer when asked this way
      const { out } = await this.run(['smartctl', '-j', '-a', '-n', 'standby', ...way, `/dev/${d.device}`])
      let report: any
      try { report = JSON.parse(out) } catch { continue }
      const said = JSON.stringify(report.smartctl?.messages ?? '')
      if (/STANDBY|SLEEP/i.test(said + (report.power_mode?.name ?? ''))) return undefined
      const health = readHealth(report, now)
      if (health.state !== 'unknown') return health
    }
    return this.health.get(d.id) ?? readHealth({}, now)
  }
}

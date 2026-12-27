import { readFile, statfs } from 'node:fs/promises'
import { arch, hostname } from 'node:os'
import { docker, dockerRaw, unframe } from './docker.ts'
import { SELF } from './apps.ts'

const hostProc = process.env.HOST_PROC ?? '/proc'
const text = (path: string) => readFile(path, 'utf8').catch(() => '')

export function cpuTimes(stat: string) {
  const n = (stat.match(/^cpu\s+(.*)$/m)?.[1] ?? '').split(/\s+/).map(Number)
  // The last two are already counted in the first two.
  const total = n.slice(0, 8).reduce((a, b) => a + b, 0)
  return { total, idle: (n[3] ?? 0) + (n[4] ?? 0) }
}
export function readMemory(meminfo: string) {
  const of = (key: string) => Number(meminfo.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'))?.[1] ?? 0) * 1024
  const total = of('MemTotal'), available = of('MemAvailable'), used = total - available
  return { total, available, used, usedPercent: total ? (used / total) * 100 : 0 }
}
export function readNetworks(dev: string, time: number) {
  return dev.split('\n').flatMap((line) => {
    const [name, rest] = line.split(':')
    if (!rest || /^\s*(lo|veth.*|br-.*|docker\d*)$/.test(name!)) return []
    const n = rest.trim().split(/\s+/).map(Number)
    return [{ name: name!.trim(), bytesRecv: n[0]!, bytesSent: n[8]!, time }]
  })
}

let last = { total: 0, idle: 0 }, percent = 0
export async function utilization(dataDir: string) {
  const [stat, mem, dev, heat, disk] = await Promise.all([text('/proc/stat'), text('/proc/meminfo'), text(`${hostProc}/1/net/dev`), text('/sys/class/thermal/thermal_zone0/temp'), statfs(dataDir)])
  const now = cpuTimes(stat), total = now.total - last.total
  // Two people looking at once must not make the measured time too short to mean anything.
  if (total >= 20) { percent = 100 * (1 - (now.idle - last.idle) / total); last = now }
  const size = disk.blocks * disk.bsize, avail = disk.bavail * disk.bsize
  return {
    sys_cpu: { percent: Math.max(0, percent), num: stat.match(/^cpu\d/gm)?.length ?? 1, model: '', temperature: Number(heat) / 1000 || 0 },
    sys_mem: readMemory(mem),
    sys_net: readNetworks(dev, Date.now() / 1000),
    sys_disk: { size, avail, used: size - disk.bfree * disk.bsize, health: true },
    sys_usb: [],
  }
}

/** Averages since the last call, for the history. */
export class Meter {
  private cpu = { total: 0, idle: 0 }
  private net = { up: 0, down: 0, time: 0 }
  async read(dataDir: string) {
    const u = await utilization(dataDir), now = cpuTimes(await text('/proc/stat')), total = now.total - this.cpu.total
    // Traffic through a tunnel also passes a real connection, so it would count twice.
    const real = u.sys_net.filter((n) => !/^(tailscale|tun|tap|wg)/.test(n.name)), sum = (key: 'bytesSent' | 'bytesRecv') => real.reduce((a, n) => a + n[key], 0)
    const net = { up: sum('bytesSent'), down: sum('bytesRecv'), time: Date.now() / 1000 }, seconds = net.time - this.net.time
    const rate = (key: 'up' | 'down') => Math.max(0, (net[key] - this.net[key]) / seconds)
    const sample = { cpu: total > 0 ? Math.max(0, 100 * (1 - (now.idle - this.cpu.idle) / total)) : 0, mem: u.sys_mem.usedPercent, disk: 100 - (u.sys_disk.avail / u.sys_disk.size) * 100, temp: u.sys_cpu.temperature || null, up: rate('up'), down: rate('down') }
    const first = this.net.time === 0
    this.cpu = now; this.net = net
    return first ? undefined : sample
  }
}

/** This machine's own addresses on home networks and Tailscale, without the ones Docker makes up. */
export function localAddresses(trie: string, docker: ReadonlySet<string>) {
  const found = new Set<string>()
  let last = ''
  for (const line of trie.split('\n')) {
    const ip = line.match(/\|-- (\d+\.\d+\.\d+\.\d+)/)?.[1]
    if (ip) last = ip
    else if (/\/32 host LOCAL/.test(line) && !last.startsWith('127.') && !docker.has(last)) found.add(last)
  }
  return [...found]
}
export async function hostAddresses() {
  const networks = await docker<any[]>('GET', '/networks').catch(() => [])
  return localAddresses(await text(`${hostProc}/1/net/fib_trie`), new Set(networks.flatMap((n) => (n.IPAM?.Config ?? []).map((c: any) => String(c.Gateway)))))
}
export const hostName = () => docker('GET', '/info').then((i) => String(i.Name || 'HomeOS'), () => 'HomeOS')

export async function hardware() {
  const model = (await text('/proc/cpuinfo')).match(/^(?:Model|model name)\s*:\s*(.*)$/m)?.[1] ?? ''
  return { drive_model: model.trim(), arch: arch() === 'x64' ? 'amd64' : arch() }
}

const ON_HOST = ['nsenter', '-t', '1', '-m', '-u', '-n', '-i', '--']
/** Runs one command on the server itself and hands back what it said. */
export const hostRun = (command: string[]) => helper(ON_HOST, command)
/** Runs one of HomeOS's own programs where it can reach the server's drives. */
export const driveRun = (command: string[]) => helper(command.slice(0, 1), command.slice(1))
async function helper(entry: string[], command: string[]) {
  const me = await docker('GET', `/containers/${hostname()}/json`)
  const { Id } = await docker('POST', '/containers/create', {
    Image: me.Image, Entrypoint: entry, Cmd: command, Env: ['LC_ALL=C'], Labels: { [SELF]: 'helper' },
    HostConfig: { Privileged: true, PidMode: 'host' },
  })
  try {
    await docker('POST', `/containers/${Id}/start`)
    const { StatusCode } = await docker<{ StatusCode: number }>('POST', `/containers/${Id}/wait`, undefined, 1800_000)
    const [out, err] = await Promise.all(['stdout', 'stderr'].map(async (s) => unframe(await dockerRaw('GET', `/containers/${Id}/logs?${s}=1`))))
    return { code: StatusCode, out: out!, err: err! }
  } finally { await docker('DELETE', `/containers/${Id}?force=true`).catch(() => {}) }
}

/** The host's own service manager can only be reached from outside this container, so a short-lived helper asks it. */
export async function onHost(command: string[], wait = false) {
  const me = await docker('GET', `/containers/${hostname()}/json`)
  const { Id } = await docker('POST', '/containers/create', {
    Image: me.Image, Entrypoint: ON_HOST, Cmd: command, Labels: { [SELF]: 'helper' },
    HostConfig: { Privileged: true, PidMode: 'host', AutoRemove: !wait },
  })
  await docker('POST', `/containers/${Id}/start`)
  if (!wait) return 0
  try { return (await docker<{ StatusCode: number }>('POST', `/containers/${Id}/wait`)).StatusCode } finally { await docker('DELETE', `/containers/${Id}?force=true`) }
}

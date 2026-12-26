export interface Cpu { percent: number; num?: number; model?: string; temperature?: number; power?: { value: number; timestamp: number } }
export interface Memory { total?: number; used?: number; available?: number; usedPercent: number }
export interface Network { name: string; bytesSent: number; bytesRecv: number; time: number }
export interface Disk { size: number; used: number; avail: number; health: boolean }
export interface UsbDisk { name: string; model: string; size: number; avail: number; children: { name: string; mount_point: string; size: string | number; avail: string | number }[] }
export interface Utilization { cpu?: Cpu; memory?: Memory; networks?: Network[]; disk?: Disk; usb?: UsbDisk[] }

/** Live events carry JSON text under sys_ names; the first load carries plain values under short names. */
export function readUtilization(raw: Record<string, unknown>): Utilization {
  const pick = (...keys: string[]): any => {
    const key = keys.find((k) => k in raw)
    if (!key) return undefined
    const value = raw[key]
    if (typeof value !== 'string') return value
    try { return JSON.parse(value) } catch { return undefined }
  }
  const has = (...keys: string[]) => keys.some((k) => k in raw)
  return {
    cpu: pick('sys_cpu', 'cpu') ?? undefined,
    memory: pick('sys_mem', 'mem') ?? undefined,
    networks: has('sys_net', 'net') ? pick('sys_net', 'net') ?? [] : undefined,
    disk: pick('sys_disk') ?? undefined,
    usb: has('sys_usb') ? pick('sys_usb') ?? [] : undefined,
  }
}

/** Watts between two readings. Only Intel processors report an energy counter. */
export function cpuPower(before: Cpu | undefined, now: Cpu | undefined) {
  if (now?.model !== 'intel' || !before?.power || !now.power) return undefined
  if (!now.power.value) return undefined
  const seconds = now.power.timestamp - before.power.timestamp
  const joules = (now.power.value - before.power.value) / 1_000_000
  return seconds > 0 && joules >= 0 ? joules / seconds : undefined
}

export interface Speed { up: number; down: number }
const MAX_POINTS = 60

export class NetworkHistory {
  private last = new Map<string, Network>()
  private speeds = new Map<string, Speed[]>()

  add(networks: Network[]) {
    for (const now of networks) {
      const before = this.last.get(now.name)
      this.last.set(now.name, now)
      if (!before) continue
      const seconds = now.time - before.time
      if (seconds <= 0) continue
      const up = now.bytesSent - before.bytesSent, down = now.bytesRecv - before.bytesRecv
      // Counters that went backwards mean a restart, not negative traffic.
      const reset = up < 0 || down < 0
      const list = this.speeds.get(now.name) ?? []
      list.push(reset ? { up: 0, down: 0 } : { up: up / seconds, down: down / seconds })
      this.speeds.set(now.name, list.slice(-MAX_POINTS))
    }
  }
  points(name: string): Speed[] { return this.speeds.get(name) ?? [] }
  latest(name: string): Speed { return this.points(name).at(-1) ?? { up: 0, down: 0 } }
}

interface ContainerStats {
  cpu_stats: { cpu_usage: { total_usage: number }; system_cpu_usage: number }
  memory_stats: { usage?: number; stats?: Record<string, number> }
}
export interface ContainerUsage { title: string; icon: string; data: ContainerStats; previous: Partial<ContainerStats> | null }
export interface UsageRow { title: string; icon: string; usage: number }

export function appUsage(items: ContainerUsage[]): { cpu: UsageRow[]; memory: UsageRow[] } {
  const top = (usage: (c: ContainerUsage) => number) =>
    items
      .map((c) => { const value = usage(c); return { title: c.title, icon: c.icon, usage: Number.isFinite(value) && value > 0 ? value : 0 } })
      .sort((a, b) => b.usage - a.usage)
      .slice(0, 8)
  return {
    cpu: top(({ data, previous }) => {
      if (!previous?.cpu_stats) return 0
      const used = data.cpu_stats.cpu_usage.total_usage - previous.cpu_stats.cpu_usage.total_usage
      const system = data.cpu_stats.system_cpu_usage - previous.cpu_stats.system_cpu_usage + 1
      return Math.floor((used / system) * 1000) / 10
    }),
    memory: top(({ data: { memory_stats: m } }) => {
      if (!m.stats) return 0
      return (m.usage ?? 0) - (m.stats.inactive_file ?? m.stats.cache ?? m.stats.total_inactive_file ?? 0)
    }),
  }
}

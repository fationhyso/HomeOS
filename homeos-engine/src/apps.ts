import type { Managed } from './compose.ts'
import { docker, dockerRaw, unframe } from './docker.ts'

export interface Container {
  Id: string; Names: string[]; Image: string; State: string
  Labels: Record<string, string>
  Ports: { PrivatePort: number; PublicPort?: number; Type: string; IP?: string }[]
}
export interface App { name: string; title: string; icon: string; main: Container; parts: Container[] }

/** HomeOS never lists or controls itself: stopping it from its own page would lock everyone out. */
export const SELF = 'homeos.self'

const nameOf = (c: Container) => (c.Names[0] ?? c.Id.slice(0, 12)).replace(/^\//, '')
export const partName = (c: Container) => c.Labels['com.docker.compose.service'] ?? nameOf(c)
const published = (c: Container) => c.Ports.filter((p) => p.Type === 'tcp' && p.PublicPort)

// Ports web pages usually use inside a container, likeliest first.
const WEB = [80, 8080, 3000, 8000, 8090, 5000, 9000, 443, 8443]
export function webPort(c: Container): { port: string; scheme: string } {
  const label = c.Labels['homeos.port']
  if (label) return { port: label, scheme: c.Labels['homeos.scheme'] ?? 'http' }
  const rank = (p: number) => (WEB.includes(p) ? WEB.indexOf(p) : p === 22 ? 99 : 50)
  const best = published(c).sort((a, b) => rank(a.PrivatePort) - rank(b.PrivatePort))[0]
  if (!best || best.PrivatePort === 22) return { port: '', scheme: 'http' }
  return { port: String(best.PublicPort), scheme: [443, 8443].includes(best.PrivatePort) ? 'https' : 'http' }
}

export const prettify = (name: string) => name.split(/[-_.\s]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ')

/** A coloured tile with the first letter, so apps can be told apart without fetching pictures from the internet. */
export function letterIcon(title: string) {
  let hue = 0
  for (const c of title) hue = (hue * 31 + c.codePointAt(0)!) % 360
  const letter = (title.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase()
  return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="hsl(${hue} 45% 42%)"/><text x="32" y="33" fill="#fff" font-family="system-ui,sans-serif" font-size="34" font-weight="600" text-anchor="middle" dominant-baseline="central">${letter}</text></svg>`)
}

/** Containers that were started together (one Compose project) are one app. */
export function groupApps(containers: Container[]): App[] {
  const groups = new Map<string, Container[]>()
  const hidden = new Set(containers.filter((c) => c.Labels[SELF]).map((c) => c.Labels['com.docker.compose.project'] ?? c.Id))
  for (const c of containers) {
    const project = c.Labels['com.docker.compose.project']
    if (hidden.has(project ?? c.Id)) continue
    const key = project ? `p:${project}` : `c:${nameOf(c)}`
    groups.set(key, [...(groups.get(key) ?? []), c])
  }
  const taken = new Set<string>()
  return [...groups].sort(([a], [b]) => b.localeCompare(a)).map(([key, parts]) => {
    let name = key.slice(2)
    while (taken.has(name)) name += '-container'
    taken.add(name)
    const main = parts.find((c) => c.Labels['homeos.main']) ?? parts.find((c) => published(c).length) ?? parts.find((c) => partName(c) === name) ?? parts[0]!
    const title = main.Labels['homeos.title'] ?? prettify(name)
    return { name, title, icon: letterIcon(title), main, parts }
  }).sort((a, b) => a.title.localeCompare(b.title))
}

export const listApps = async () => groupApps(await docker<Container[]>('GET', '/containers/json?all=true'))
export async function findApp(name: string) {
  const app = (await listApps()).find((a) => a.name === name)
  if (!app) throw Object.assign(new Error('That app no longer exists.'), { status: 404 })
  return app
}
/** Only parts of listed apps can be reached, which leaves HomeOS itself out. */
export async function findPart(id: string) {
  const part = (await listApps()).flatMap((a) => a.parts).find((c) => c.Id === id)
  if (!part) throw Object.assign(new Error('That app part no longer exists.'), { status: 404 })
  return part
}

/** How an app HomeOS installed is shown. Its own file says what it is called and where its page is. */
export function managedItem({ name, about, services }: Managed, app?: App) {
  const text = (v: unknown, other = '') => (typeof v === 'string' || typeof v === 'number' ? String(v) : other), titles = about.title && typeof about.title === 'object' ? about.title : { en_us: text(about.title, prettify(name)) }
  const image = text(Object.hasOwn(services, text(about.main)) ? services[text(about.main)]?.image : (Object.values(services)[0] as any)?.image)
  return { name, app_type: 'v2app', title: titles, icon: '', status: app ? (app.parts.find((c) => partName(c) === about.main) ?? app.main).State : 'exited', hostname: text(about.hostname), index: text(about.index), image, store_app_id: text(about.store_app_id), is_uncontrolled: false,
    ...(text(about.port_map) ? { port: text(about.port_map), scheme: text(about.scheme, 'http') } : app ? webPort(app.main) : { port: '', scheme: 'http' }) }
}
export function gridItem({ name, title, icon, main }: App) {
  return { name, app_type: 'v2app', title: { en_us: title }, icon, status: main.State, hostname: '', index: '', image: main.Image, store_app_id: '', is_uncontrolled: true, ...webPort(main) }
}

/** What each part waits for comes first. */
export function startOrder(parts: Container[]): Container[] {
  const done: Container[] = [], visiting = new Set<Container>()
  const visit = (c: Container) => {
    if (done.includes(c) || visiting.has(c)) return
    visiting.add(c)
    for (const need of (c.Labels['com.docker.compose.depends_on'] ?? '').split(',')) {
      const service = need.split(':')[0]
      parts.filter((p) => service && p.Labels['com.docker.compose.service'] === service).forEach(visit)
    }
    done.push(c)
  }
  parts.forEach(visit)
  return done
}

export type Power = 'start' | 'stop' | 'restart'
export async function setPower(app: App, state: Power) {
  const order = startOrder(app.parts), call = (c: Container, what: string) => docker('POST', `/containers/${c.Id}/${what}`, undefined, 120_000)
  if (state !== 'start') for (const c of [...order].reverse()) await call(c, 'stop')
  if (state !== 'stop') for (const c of order) await call(c, 'start')
}

export async function readLogs(app: App, lines: number) {
  const all = await Promise.all(app.parts.map(async (c) => {
    const { Config } = await docker('GET', `/containers/${c.Id}/json`)
    const raw = await dockerRaw('GET', `/containers/${c.Id}/logs?stdout=1&stderr=1&timestamps=1&tail=${lines}`)
    return (Config.Tty ? raw.toString() : unframe(raw)).split('\n').filter(Boolean).map((line) => {
      const at = line.indexOf(' ')
      return { time: line.slice(0, at), text: `${app.parts.length > 1 ? `${partName(c)}  | ` : ''}${line.slice(at + 1)}\n` }
    })
  }))
  return all.flat().sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)).slice(-lines).map((l) => l.text).join('')
}

export type Readings = Map<string, any>
/** Two readings per container, from which its load follows. Each user of this keeps its own earlier readings. */
export async function readUsage(before: Readings) {
  const running = (await listApps()).flatMap((app) => app.parts.filter((c) => c.State === 'running').map((c) => ({ c, app })))
  const ids = new Set(running.map(({ c }) => c.Id))
  for (const id of before.keys()) if (!ids.has(id)) before.delete(id)
  const rows = await Promise.all(running.map(async ({ c, app }) => {
    try {
      const { cpu_stats, memory_stats } = await docker('GET', `/containers/${c.Id}/stats?stream=false&one-shot=true`)
      const data = { cpu_stats, memory_stats }, previous = before.get(c.Id) ?? null
      before.set(c.Id, data)
      return [{ app, title: app.parts.length > 1 ? `${app.title} (${partName(c)})` : app.title, data, previous }]
    } catch { return [] } // it stopped meanwhile
  }))
  return rows.flat()
}
/** Load per app, as a share of the whole machine, since the last time this was asked. */
export function appLoads(rows: Awaited<ReturnType<typeof readUsage>>) {
  const sums = new Map<string, { name: string; cpu: number; mem: number }>()
  for (const { app, data, previous } of rows) {
    const sum = sums.get(app.name) ?? { name: app.name, cpu: 0, mem: 0 }
    const used = previous ? data.cpu_stats.cpu_usage.total_usage - previous.cpu_stats.cpu_usage.total_usage : 0, system = previous ? data.cpu_stats.system_cpu_usage - previous.cpu_stats.system_cpu_usage : 0
    if (used > 0 && system > 0) sum.cpu += (used / system) * 100
    sum.mem += Math.max(0, (data.memory_stats.usage ?? 0) - (data.memory_stats.stats?.inactive_file ?? 0))
    sums.set(app.name, sum)
  }
  return [...sums.values()]
}

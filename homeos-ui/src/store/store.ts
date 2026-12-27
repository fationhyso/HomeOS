import { Scalar, isMap, isScalar, isSeq, parseDocument } from 'yaml'
import { appTitle } from '../home/apps'

export interface StoreApp {
  id: string; title: string; tagline: string; description: string; tips: string; icon: string
  category: string; developer: string; architectures: string[]; screenshots: string[]; picture: string
}
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : [])

export function readStore(data: any, lang: string): { apps: StoreApp[]; installed: string[] } {
  const apps = Object.entries<any>(data?.list ?? {}).map(([id, app]) => {
    const screenshots = strings(app?.screenshot_link)
    return {
      id, title: appTitle(app?.title, lang, id), tagline: appTitle(app?.tagline, lang, ''), description: appTitle(app?.description, lang, ''),
      tips: appTitle(app?.tips?.before_install, lang, ''), icon: app?.icon || '', category: app?.category || '', developer: app?.developer || app?.author || '',
      architectures: strings(app?.architectures), screenshots, picture: app?.thumbnail || screenshots[0] || '',
    }
  })
  return { apps, installed: strings(data?.installed) }
}

export function findApps(apps: StoreApp[], { search, category, only }: { search: string; category: string; only?: ReadonlySet<string> }) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const has = (text: string) => { const low = text.toLowerCase(); return words.every((w) => low.includes(w)) }
  const found = apps.filter((a) => (category === 'All' || a.category === category) && (!only || only.has(a.id)) && has(`${a.title} ${a.tagline}`))
  return words.length ? [...found.filter((a) => has(a.title)), ...found.filter((a) => !has(a.title))] : found
}

/** While the processor is not known, or the store does not say, the engine decides. */
export const runsHere = (app: Pick<StoreApp, 'architectures'>, arch: string) => !arch || !app.architectures.length || app.architectures.includes(arch)
export const archName = (arch: string) => (arch === 'arm' ? 'armv7' : arch)

export const memoryNeeded = (compose: any, id: string) => parseMemory(String(compose?.services?.[id]?.deploy?.resources?.reservations?.memory ?? ''))
/** Compose sizes are bytes, or a number with K, M or G. The answer is in MB. */
export function parseMemory(size: string) {
  const found = /^([\d.]+)\s*([kmg]?)/i.exec(size)
  if (!found) return undefined
  const unit = { '': 1 / 1048576, k: 1 / 1024, m: 1, g: 1024 }[found[2]!.toLowerCase()]!
  return Math.round(Number(found[1]) * unit) || undefined
}

export interface Port { port: string; protocol: string }
export function portsInUse(body: any): Port[] {
  const used = body?.data?.ports_in_use ?? {}
  return ['TCP', 'UDP'].flatMap((kind) => (Array.isArray(used[kind]) ? used[kind] : []).map((p: unknown) => ({ port: String(p), protocol: kind.toLowerCase() })))
}

function put(node: unknown, value: string) {
  if (!isScalar(node)) return
  node.value = value; node.source = undefined
  if (!node.type || node.type === Scalar.PLAIN) node.type = Scalar.QUOTE_DOUBLE
}

export function movePorts(yaml: string, moves: (Port & { to: string })[]) {
  const doc = parseDocument(yaml), services = doc.get('services')
  const target = (port: unknown, protocol: string) => moves.find((m) => m.port === String(port) && m.protocol === protocol)?.to
  if (isMap(services)) for (const { value: service } of services.items) {
    const ports = isMap(service) ? service.get('ports') : undefined
    if (!isSeq(ports)) continue
    for (const item of ports.items) {
      if (isMap(item)) {
        const to = target(item.get('published'), String(item.get('protocol') ?? 'tcp'))
        if (to) put(item.get('published', true), to)
      } else if (isScalar(item)) {
        const [address = '', protocol = 'tcp'] = String(item.value).split('/'), parts = address.split(':')
        const to = parts.length > 1 ? target(parts.at(-2), protocol) : undefined
        if (to) { parts[parts.length - 2] = to; put(item, parts.join(':') + (String(item.value).includes('/') ? `/${protocol}` : '')) }
      }
    }
  }
  const page = target(doc.getIn(['x-casaos', 'port_map']), 'tcp')
  if (page) put(doc.getIn(['x-casaos', 'port_map'], true), page)
  return doc.toString({ lineWidth: 0 })
}

/** The list HomeOS starts with cannot be removed. */
export const isOwnSource = (url: string) => /^https?:\/\/(casaos\.app\/|github\.com\/IceWhaleTech\/)/i.test(url)
export function sourceName(url: string) {
  if (isOwnSource(url)) return 'CasaOS'
  try { const u = new URL(url); return u.hostname === 'github.com' ? u.pathname.split('/')[1] || u.hostname : u.hostname } catch { return url }
}

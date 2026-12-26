export type AppKind = 'app' | 'v1app' | 'container' | 'link'

export interface App {
  name: string
  title: string
  icon: string
  kind: AppKind
  status: string
  scheme?: string
  hostname?: string
  port?: string
  index?: string
  image?: string
  storeAppId?: string
  uncontrolled?: boolean
}

type Titles = Record<string, string> | undefined | null

export function appTitle(titles: Titles, lang: string, fallback: string) {
  // The store writes de_DE where the interface says de_de.
  const find = (code: string) => { const key = Object.keys(titles ?? {}).find((k) => k.toLowerCase().replace('-', '_') === code); return key && titles![key] }
  return titles?.custom || find(lang.toLowerCase()) || find('en_us') || fallback
}

const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')

export function readGrid(items: any[], lang = 'en_us'): { current: App[]; legacy: App[] } {
  const current: App[] = [], legacy: App[] = []
  for (const item of items) {
    const old = item.app_type === 'v1app' || item.app_type === 'container'
    const app: App = {
      name: text(item.name),
      title: appTitle(item.title, lang, text(item.name)),
      icon: text(item.icon),
      kind: old ? item.app_type : 'app',
      status: text(item.status),
      scheme: text(item.scheme),
      hostname: text(item.hostname),
      port: text(item.port),
      index: text(item.index),
      image: text(item.image),
      storeAppId: text(item.store_app_id),
      uncontrolled: Boolean(item.is_uncontrolled),
    }
    ;(old ? legacy : current).push(app)
  }
  return { current, legacy }
}

/** External links are kept as CasaOS saved them, so the old interface can still read them. */
export function readLinks(saved: unknown): App[] {
  if (!Array.isArray(saved)) return []
  const seen = new Set<string>()
  return saved.flatMap((item) => {
    const name = text(item?.name)
    if (!name || seen.has(name)) return []
    seen.add(name)
    return [{ name, title: name, icon: text(item.icon), kind: 'link' as const, status: 'running', hostname: text(item.hostname || item.host) }]
  })
}

export function sortApps(apps: App[], order: string[]) {
  const place = new Map(order.map((name, i) => [name, i]))
  const at = (app: App) => place.get(app.name) ?? order.length
  return [...apps].sort((a, b) => at(a) - at(b))
}

export function moveApp(order: string[], name: string, over: string) {
  const from = order.indexOf(name), to = order.indexOf(over)
  if (from < 0 || to < 0 || from === to) return order
  const next = order.filter((n) => n !== name)
  next.splice(to, 0, name)
  return next
}

/** Repeats one move on a list that may have changed elsewhere: the app goes after the same neighbour. */
export function repeatMove(order: string[], moved: string[], name: string) {
  const list = [...order, ...moved.filter((n) => !order.includes(n))].filter((n) => n !== name)
  const before = moved[moved.indexOf(name) - 1]
  list.splice(before === undefined ? 0 : list.indexOf(before) + 1, 0, name)
  return list
}

export function appUrl(app: App, serverHost: string) {
  let address: string
  if (app.kind === 'link') address = app.hostname?.startsWith('//') ? location.protocol + app.hostname : app.hostname ?? ''
  else {
    if (!app.hostname && !app.port && !app.index) return undefined
    const path = app.index && !app.index.startsWith('/') ? `/${app.index}` : app.index ?? ''
    address = `${app.scheme || 'http'}://${app.hostname || serverHost}${app.port ? `:${app.port}` : ''}${path}`
  }
  return /^https?:\/\//i.test(address) ? address : undefined
}

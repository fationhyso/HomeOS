import { isMap, isScalar, isSeq, parseDocument, type Document, type Node, type YAMLMap, type YAMLSeq } from 'yaml'
import { appTitle } from '../home/apps'
import { parseMemory } from '../store/store'

/** `from` is the row's place in the file. An unchanged row keeps its original text, extras included. */
interface Row { from?: number }
export interface PortRow extends Row { host: string; container: string; protocol: 'tcp' | 'udp' | 'both' }
export interface PathRow extends Row { host: string; container: string }
export interface EnvRow extends Row { key: string; value: string }
export interface ServiceForm {
  key: string; image: string; tag: string; network: string
  ports: PortRow[]; volumes: PathRow[]; env: EnvRow[]; devices: PathRow[]; command: string[]
  privileged: boolean; memory: number; cpu: number; restart: string; caps: string[]; containerName: string
}
export interface AppForm { name: string; title: string; icon: string; scheme: string; hostname: string; port: string; index: string; services: ServiceForm[] }

/** The engine doubles dollar signs when it is read, yet saves what it is given as it is. Without this, `$` in a password grows on every save. */
export const fromEngine = (yaml: string) => yaml.replace(/\$\$/g, () => '$')
/** A new install is read twice, so an escaped dollar sign has to survive both. */
export const toInstall = (yaml: string) => yaml.replace(/\$\$/g, () => '$$$$')
const escapeDollar = (value: string) => value.replace(/\$(?!\{|(?:AppID|PUID|PGID|TZ|DefaultUserName|DefaultPassword)\b)/g, () => '$$')

const text = (node: unknown): string => {
  if (!isScalar(node)) return node === undefined || node === null || typeof node === 'object' ? '' : String(node)
  return typeof node.value === 'string' ? node.value : node.value === null || node.value === undefined ? '' : node.source ?? String(node.value)
}
const at = (map: unknown, key: string) => (isMap(map) ? map.get(key, true) : undefined)
const rows = (node: unknown): unknown[] => (isSeq(node) ? node.items : isScalar(node) && node.value !== null ? [node] : [])

export function splitImage(image: string): [string, string] {
  const colon = image.lastIndexOf(':')
  return image.includes('@') || colon <= image.lastIndexOf('/') ? [image, ''] : [image.slice(0, colon), image.slice(colon + 1)]
}
const joinImage = (image: string, tag: string) => (image.includes('@') ? image : `${image}:${tag || 'latest'}`)

function readPort(item: unknown): Omit<PortRow, 'from'> {
  if (isMap(item)) {
    const ip = text(at(item, 'host_ip')), host = text(at(item, 'published'))
    return { host: ip && host ? `${ip}:${host}` : host, container: text(at(item, 'target')), protocol: text(at(item, 'protocol')) === 'udp' ? 'udp' : 'tcp' }
  }
  const [address = '', protocol] = text(item).split('/'), parts = address.split(':'), container = parts.pop() ?? ''
  return { host: parts.join(':'), container, protocol: protocol === 'udp' ? 'udp' : 'tcp' }
}
function readPath(item: unknown): Omit<PathRow, 'from'> {
  if (isMap(item)) return { host: text(at(item, 'source')), container: text(at(item, 'target')) }
  const [host = '', container] = text(item).split(':')
  return container === undefined ? { host: '', container: host } : { host, container }
}
function readNetwork(service: unknown) {
  const mode = text(at(service, 'network_mode')), networks = at(service, 'networks')
  if (mode) return mode
  return (isMap(networks) ? text(networks.items[0]?.key) : text(rows(networks)[0])) || 'default'
}
function readEnv(node: unknown): EnvRow[] {
  if (isMap(node)) return node.items.map((pair, from) => ({ from, key: text(pair.key), value: text(pair.value) }))
  return rows(node).map((item, from) => { const [key = '', ...value] = text(item).split('='); return { from, key, value: value.join('=') } })
}

export function readForm(yaml: string, lang: string): AppForm {
  const doc = parseDocument(yaml), x = doc.get('x-casaos'), all = doc.get('services')
  const main = text(at(x, 'main')), name = text(doc.get('name'))
  const services = (isMap(all) ? all.items : []).map(({ key, value: s }): ServiceForm => {
    const [image, tag] = splitImage(text(at(s, 'image')))
    return {
      key: text(key), image, tag, network: readNetwork(s),
      ports: rows(at(s, 'ports')).map((p, from) => ({ from, ...readPort(p) })), volumes: rows(at(s, 'volumes')).map((v, from) => ({ from, ...readPath(v) })),
      env: readEnv(at(s, 'environment')), devices: rows(at(s, 'devices')).map((d, from) => ({ from, ...readPath(d) })), command: rows(at(s, 'command')).map(text),
      privileged: text(at(s, 'privileged')) === 'true', memory: parseMemory(text((s as YAMLMap | null)?.getIn?.(['deploy', 'resources', 'limits', 'memory']))) ?? 0,
      cpu: Number(text(at(s, 'cpu_shares'))) || 0, restart: text(at(s, 'restart')), caps: rows(at(s, 'cap_add')).map(text), containerName: text(at(s, 'container_name')),
    }
  })
  services.sort((a, b) => Number(b.key === main) - Number(a.key === main))
  const title = at(x, 'title')
  return { name, title: isMap(title) ? appTitle(title.toJSON(), lang, name) : text(title) || name, icon: text(at(x, 'icon')), scheme: text(at(x, 'scheme')) || 'http', hostname: text(at(x, 'hostname')), port: text(at(x, 'port_map')), index: text(at(x, 'index')), services }
}

/** The app's web page is on one of its ports. When that port is moved, the page moves with it. */
export function followPort(before: AppForm, after: AppForm) {
  const outside = (p: PortRow) => p.host.split(':').pop() ?? ''
  for (const s of before.services) {
    const old = before.port && s.ports.find((p) => p.protocol === 'tcp' && outside(p) === before.port)
    const now = old && after.services.find((x) => x.key === s.key)?.ports.find((p) => p.from === old.from)
    if (now && inRange(outside(now))) return outside(now)
  }
  return after.port
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const digits = /^\d+$/

function writePort(row: PortRow, old: unknown): unknown[] {
  const cut = row.host.lastIndexOf(':'), ip = row.host.slice(0, Math.max(0, cut)), published = row.host.slice(cut + 1)
  return (row.protocol === 'both' ? ['tcp', 'udp'] : [row.protocol]).map((protocol) => {
    if (!digits.test(row.container)) return `${row.host ? `${row.host}:` : ''}${row.container}/${protocol}`
    const { host_ip: _, published: __, ...kept } = (isMap(old) ? old.toJSON() : {}) as Record<string, unknown>
    return { ...kept, target: Number(row.container), ...(published && { published }), protocol, ...(ip && { host_ip: ip }) }
  })
}
function writeVolume(row: PathRow, old: unknown): unknown {
  if (isScalar(old)) return [row.host, row.container, ...text(old).split(':').slice(2)].join(':')
  const kept = (isMap(old) ? old.toJSON() : { type: 'bind' }) as Record<string, unknown>
  return { ...kept, ...(row.host.startsWith('/') && { type: 'bind' }), source: row.host, target: row.container }
}
function writeDevice(row: PathRow, old: unknown): unknown {
  if (isMap(old)) return { ...old.toJSON(), source: row.host, target: row.container }
  return [row.host, row.container || row.host, ...text(old).split(':').slice(2)].join(':')
}

function writeList<T extends Row>(doc: Document, service: YAMLMap, key: string, before: T[], after: T[], make: (row: T, old: unknown) => unknown[]) {
  const old = rows(service.get(key, true))
  const next = after.flatMap((row): unknown[] => {
    const original = row.from === undefined ? undefined : old[row.from]
    return original !== undefined && same(row, before[row.from!]) ? [original] : make(row, original).map((v) => doc.createNode(v))
  })
  if (!next.length) { service.delete(key); return }
  const seq = doc.createNode([]) as YAMLSeq
  seq.items = next as Node[]
  service.set(key, seq)
}

export function writeForm(yaml: string, before: AppForm, after: AppForm, installing: boolean) {
  if (same(before, after)) return yaml
  const doc = parseDocument(yaml)
  const own = (key: string, was: string, now: string, path = [key]) => { if (was !== now) doc.setIn(['x-casaos', ...path], now) }
  own('title', before.title, after.title, ['title', 'custom']); own('icon', before.icon, after.icon); own('scheme', before.scheme, after.scheme)
  own('hostname', before.hostname, after.hostname); own('port_map', before.port, after.port); own('index', before.index, after.index)
  for (const now of after.services) {
    const was = before.services.find((s) => s.key === now.key), service = doc.getIn(['services', now.key])
    if (!was || !isMap(service) || same(was, now)) continue
    const s = service as YAMLMap
    const put = (key: string, value: unknown) => (value === undefined ? s.delete(key) : s.set(key, doc.createNode(value)))
    if (was.image !== now.image || was.tag !== now.tag) put('image', joinImage(now.image, now.tag))
    if (was.network !== now.network) {
      s.delete('networks'); s.delete('network_mode')
      if (['bridge', 'host', 'none'].includes(now.network)) put('network_mode', now.network)
      else if (now.network !== 'default') {
        put('networks', [now.network])
        if (!doc.hasIn(['networks', now.network])) doc.setIn(['networks', now.network], doc.createNode({ name: now.network, external: true }))
      }
    }
    if (!same(was.ports, now.ports)) writeList(doc, s, 'ports', was.ports, now.ports.filter((p) => p.host || p.container), writePort)
    if (!same(was.volumes, now.volumes)) writeList(doc, s, 'volumes', was.volumes, now.volumes.filter((v) => v.host || v.container), (r, o) => [writeVolume(r, o)])
    if (!same(was.devices, now.devices)) writeList(doc, s, 'devices', was.devices, now.devices.filter((d) => d.host || d.container), (r, o) => [writeDevice(r, o)])
    if (!same(was.env, now.env)) writeEnv(doc, s, was.env, now.env.filter((e) => e.key.trim()), installing)
    if (!same(was.command, now.command)) { const words = now.command.filter(Boolean); put('command', !words.length ? undefined : words.length === 1 && isScalar(s.get('command', true)) ? words[0] : words) }
    if (was.privileged !== now.privileged) put('privileged', now.privileged || undefined)
    if (was.cpu !== now.cpu) put('cpu_shares', now.cpu || undefined)
    if (was.restart !== now.restart) put('restart', now.restart || undefined)
    if (!same(was.caps, now.caps)) put('cap_add', now.caps.length ? now.caps : undefined)
    if (was.containerName !== now.containerName) put('container_name', now.containerName || undefined)
    if (was.memory !== now.memory) {
      const limits = ['services', now.key, 'deploy', 'resources', 'limits']
      if (now.memory) doc.setIn([...limits, 'memory'], `${now.memory}M`)
      else { doc.deleteIn([...limits, 'memory']); const left = doc.getIn(limits); if (isMap(left) && !left.items.length) doc.deleteIn(limits) }
    }
  }
  return doc.toString({ lineWidth: 0 })
}

function writeEnv(doc: Document, service: YAMLMap, before: EnvRow[], after: EnvRow[], installing: boolean) {
  const value = (row: EnvRow) => (installing ? escapeDollar(row.value) : row.value)
  if (isSeq(service.get('environment', true))) { writeList(doc, service, 'environment', before, after, (r) => [`${r.key.trim()}=${value(r)}`]); return }
  const old = service.get('environment', true), next = doc.createNode({}) as YAMLMap
  for (const row of after) {
    const pair = row.from !== undefined && isMap(old) ? old.items[row.from] : undefined
    if (pair && same(row, before[row.from!])) next.items.push(pair)
    else next.set(row.key.trim(), doc.createNode(value(row)))
  }
  if (next.items.length) service.set('environment', next); else service.delete('environment')
}

export const setTips = (yaml: string, tips: string) => { const doc = parseDocument(yaml); doc.setIn(['x-casaos', 'tips', 'custom'], tips); return doc.toString({ lineWidth: 0 }) }

const goodName = /^[a-z0-9][a-z0-9_-]*$/
export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z0-9]+|-+$/g, '') || 'app'
export const iconFor = (image: string) => `https://icon.casaos.io/main/all/${splitImage(image)[0].split('/').pop()}.png`

export const blankApp = () => 'services:\n  app:\n    image: ""\n    network_mode: bridge\n    restart: unless-stopped\nx-casaos:\n  main: app\n  author: self\n  category: self\n  scheme: http\n  index: /\n'

/** Names an app that was made by hand, and points its icon at its first port. */
export function nameNewApp(yaml: string, title: string) {
  const doc = parseDocument(yaml), services = doc.get('services')
  if (goodName.test(text(doc.get('name'))) || !isMap(services)) return yaml
  const name = slug(title), only = services.items.length === 1 ? services.items[0] : undefined
  if (only && text(only.key) === 'app') { only.key = doc.createNode(name); doc.setIn(['x-casaos', 'main'], name) }
  if (isMap(doc.contents)) doc.contents.items.unshift(doc.createPair('name', name) as never)
  doc.setIn(['x-casaos', 'title', 'en_us'], title)
  if (!text(doc.getIn(['x-casaos', 'port_map']))) { const port = firstPort(services.items[0]?.value); if (port) doc.setIn(['x-casaos', 'port_map'], port) }
  return doc.toString({ lineWidth: 0 })
}
const firstPort = (service: unknown) => rows(at(service, 'ports')).map(readPort).find((p) => p.host && p.protocol === 'tcp')?.host.split(':').pop()

const PLACES: [RegExp, string][] = [[/media/i, '/Media'], [/pictures|photo/i, '/Gallery'], [/download/i, '/Downloads'], [/music/i, '/Media/Music'], [/movie/i, '/Media/Movies'], [/tvshows|tv/i, '/Media/TV Shows']]
const placeFor = (container: string, app: string) => `/DATA${/config/i.test(container) ? undefined : PLACES.filter(([word]) => word.test(container)).at(-1)?.[1]}`.replace('undefined', `/AppData/${app}${container}`)

export function importCompose(source: string) {
  const doc = parseDocument(source), services = isMap(doc.contents) ? doc.get('services') : undefined
  if (doc.errors.length || !isMap(services) || !services.items.length) throw new Error('This is not a Compose file or a docker run command.')
  const first = services.items[0]!, key = text(first.key), named = goodName.test(text(doc.get('name')))
  if (named && isMap(doc.get('x-casaos'))) return source
  const name = named ? text(doc.get('name')) : slug(key)
  if (!named) { doc.delete('name'); (doc.contents as YAMLMap).items.unshift(doc.createPair('name', name) as never) }
  if (!isMap(doc.get('x-casaos'))) doc.set('x-casaos', doc.createNode({ main: key, author: 'self', category: 'self', icon: iconFor(text(at(first.value, 'image'))), scheme: 'http', index: '/', port_map: firstPort(first.value) ?? '', title: { en_us: key } }))
  // Folders without a full address on this server get one where CasaOS keeps such things.
  for (const { value } of services.items) for (const item of rows(at(value, 'volumes'))) {
    if (!isScalar(item)) continue
    const parts = text(item).split(':'), container = parts.length > 1 ? parts[1]! : parts[0]!
    if (parts.length > 1 && /^[/~$]/.test(parts[0]!)) continue
    item.value = [placeFor(container, name), container, ...parts.slice(2)].join(':'); item.source = undefined
  }
  return doc.toString({ lineWidth: 0 })
}

const inRange = (port: string) => digits.test(port) && Number(port) >= 1 && Number(port) <= 65535
const goodPort = (value: string) => value.includes('$') || (value.split('-').length <= 2 && value.split('-').every(inRange))
export function problems(form: AppForm) {
  const found: Record<string, string> = {}
  if (!form.title.trim()) found.title = 'Give the app a name.'
  if (form.port && !goodPort(form.port)) found.port = 'A port is a number from 1 to 65535.'
  for (const s of form.services) {
    if (!s.image.trim() || /\s/.test(s.image)) found[`${s.key}.image`] = 'Enter an image, such as nginx.'
    if (s.network !== 'host') s.ports.forEach((p, i) => {
      if (!p.host && !p.container) return
      const ip = /^(\d{1,3}(?:\.\d{1,3}){3}):(.*)$/.exec(p.host), host = ip ? ip[2]! : p.host
      if (!goodPort(p.container) || !(goodPort(host) || (!host && p.from !== undefined))) found[`${s.key}.ports.${i}`] = 'A port is a number from 1 to 65535.'
    })
    s.volumes.forEach((v, i) => { if ((v.host || v.container) && v.from === undefined && !(v.host && v.container.startsWith('/'))) found[`${s.key}.volumes.${i}`] = 'Fill in both folders. The one inside the app starts with /.' })
    if (s.containerName && !/^[a-zA-Z0-9][\w.-]+$/.test(s.containerName)) found[`${s.key}.containerName`] = 'Use letters, numbers, dots and dashes, starting with a letter or number.'
  }
  return found
}

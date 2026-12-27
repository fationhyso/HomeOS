import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createLinkServer } from 'node:https'
import { extname, join, relative } from 'node:path'
import type { Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import type { TLSSocket } from 'node:tls'
import { gzipSync } from 'node:zlib'
import { parse } from 'yaml'
import { WebSocketServer, type WebSocket } from 'ws'
import { Accounts, Refused } from './accounts.ts'
import { appLoads, findApp, findPart, gridItem, letterIcon, listApps, managedItem, partName, readLogs, readUsage, setPower, type App, type Power, type Readings } from './apps.ts'
import { Catalogue } from './catalogue.ts'
import { HOST_PROC, HOST_ROOT, Installed } from './compose.ts'
import { CasaOS } from './casaos.ts'
import { Files } from './files.ts'
import { Drives } from './drives.ts'
import { Storage } from './storage.ts'
import { Weather, readChoice } from './weather.ts'
import { docker } from './docker.ts'
import { Devices, allowedByLink } from './devices.ts'
import { Icons } from './icons.ts'
import { Monitor, RANGES, readRules, sendMessage } from './monitor.ts'
import { Meter, driveRun, hardware, hostAddresses, hostRun, onHost, utilization } from './system.ts'
import { appShell, hostShell, hostSignIn, sizeFrom } from './terminal.ts'

export const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
/** What this engine can do so far. The page hides everything else. */
export const FEATURES = { apps: true, files: true, storage: true, usb: false, updates: false }

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.bmp': 'image/bmp', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }
const PICTURES: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/svg+xml': '.svg', 'image/bmp': '.bmp', 'image/gif': '.gif' }

/** Home networks, Tailscale and this machine. A stranger on the internet gets no answer, even if a router lets them in. */
export function isPrivate(address = '') {
  const ip = address.replace(/^::ffff:/, ''), n = ip.split('.').map(Number)
  if (n.length !== 4) return ip === '::1' || /^f[cd]|^fe[89ab]/i.test(ip)
  const [a, b] = n as [number, number]
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128)
}

const notes: string[] = []
export function note(text: string) {
  const line = `${new Date().toISOString().slice(0, 19)} ${text}`
  notes.push(line); if (notes.length > 1000) notes.shift()
  console.log(line)
}

async function bodyOf(req: IncomingMessage, limit: number) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw new Refused('That is too large.', 413); chunks.push(chunk) }
  return Buffer.concat(chunks)
}

export function startServer({ dataDir, webDir, port, linkPort, name = 'HomeOS' }: { dataDir: string; webDir: string; port: number; linkPort: number; name?: string }) {
  const accounts = new Accounts(dataDir), pictures = join(dataDir, 'pictures')
  mkdirSync(pictures, { recursive: true })
  const devices = new Devices(dataDir, name), icons = new Icons(dataDir), monitor = new Monitor(dataDir), catalogue = new Catalogue(dataDir), files_ = new Files(HOST_ROOT, HOST_PROC), installed = new Installed(dataDir, files_)
  const weather = new Weather(), casaos = new CasaOS(files_), storage = new Storage(hostRun, files_, { root: HOST_ROOT, proc: HOST_PROC, dataDir })
  const drives = new Drives(driveRun, { proc: HOST_PROC, root: HOST_ROOT })
  const appsNow = async () => new Set((await listApps()).map((a) => a.name))
  /** Running apps that use a folder or something in it. */
  async function usersOf(folder: string) {
    const all = await docker<any[]>('GET', '/containers/json')
    return [...new Set(all.filter((c) => c.Mounts?.some((m: any) => m.Source === folder || m.Source?.startsWith(`${folder}/`))).map((c) => String(c.Labels['com.docker.compose.project'] ?? c.Names[0]?.slice(1))))]
  }

  const files = new Map<string, { body: Buffer; zipped?: Buffer; type: string }>()
  if (existsSync(webDir)) for (const entry of readdirSync(webDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name), body = readFileSync(path), type = TYPES[extname(path)] ?? 'application/octet-stream'
    files.set(`/${relative(webDir, path)}`, { body, type, zipped: /text|svg|json/.test(type) ? gzipSync(body) : undefined })
  }

  const live = new Map<WebSocket, string>(), listeners = new Set<WebSocket>()
  const hangUp = (session: string) => { for (const [ws, owner] of live) if (owner === session) ws.close(4401) }
  accounts.onSessionEnd = (session) => { hangUp(session); devices.endSession(session) }
  devices.onControllerGone = (id) => hangUp(`link:${id}`)
  const emit = (name: string, properties: object) => { const text = JSON.stringify({ name, properties }); for (const ws of listeners) ws.send(text) }

  const rules = () => readRules(accounts.custom('alerts')), readings: Readings = new Map()
  monitor.onAlert = (text, over) => {
    const line = over ? `Over: ${text}` : text, { send } = rules()
    note(line); emit('homeos:alert', { text, over })
    if (send) sendMessage(send, devices.name, line).catch((e: Error) => note(`The alert could not be sent: ${e.message}`))
  }
  /** The picture for an app: one that was chosen, one that matches, or its first letter. */
  function withIcon(app: App): string {
    const chosen = accounts.custom('app_icons') as Record<string, unknown> | '', slug = icons.match(app, chosen && Object.hasOwn(chosen, app.name) ? chosen[app.name] : undefined)
    if (slug && icons.has(slug)) return `/v1/icons/${slug}`
    if (slug) void icons.fetch(slug)
    return app.icon
  }
  async function grid() {
    const running = await listApps(), known = new Set(running.map((a) => a.name)), mine = new Map(installed.list().map((m) => [m.name, m]))
    const others = [...mine.values()].filter((m) => !known.has(m.name)).map((m) => managedItem(m))
    return [...running.map((app) => { const m = mine.get(app.name); return m ? managedItem(m, app) : gridItem(app) }), ...others].map((item) => {
      const own = mine.get(item.name)?.about.icon, title = String(item.title.custom || item.title.en_us || item.name), letter = letterIcon(title)
      const icon = withIcon({ name: item.name, title, icon: letter, parts: [], main: { Id: '', Names: [`/${item.name}`], Image: item.image, State: item.status, Labels: {}, Ports: [] } })
      return { ...item, icon: icon === letter && typeof own === 'string' && /^https?:\/\//.test(own) ? own : icon }
    })
  }

  const busy = new Set<string>()
  /** Runs one change to an app at a time. The checks are answered now, the slow part is reported as events. */
  async function work(name: string, kind: string, check: () => Promise<{ name: string; icon?: string; title?: unknown; run: (onProgress: (percent: number) => void) => Promise<object | void> }>) {
    if (busy.has(name)) throw new Refused(`${name} is still busy with the last change.`, 409)
    busy.add(name)
    let ready
    try { ready = await check() } catch (e) { busy.delete(name); throw e }
    const about = { 'app:name': name, 'app:icon': ready.icon ?? '', 'app:title': JSON.stringify(ready.title ?? {}) }
    emit(`app:${kind}-begin`, about)
    ready.run((percent) => emit(`app:${kind}-progress`, { ...about, 'app:progress': String(percent) })).then(
      (more) => { note(`${name}: ${kind} finished`); busy.delete(name); emit(`app:${kind}-end`, { ...about, ...more }) },
      (e: Error) => { note(`${name}: ${kind} failed: ${e.message}`); busy.delete(name); emit(`app:${kind}-error`, { ...about, message: e.message }) },
    )
  }
  async function power(name: string, state: Power) {
    if (!['start', 'stop', 'restart'].includes(state)) throw new Refused('Unknown action.')
    const app = installed.has(name) ? (await listApps()).find((a) => a.name === name) : await findApp(name)
    if (!app) {
      if (state !== 'start') throw new Refused('That app is not running.')
      return work(name, 'start', async () => ({ name, run: async () => { await installed.up(name) } }))
    }
    if (busy.has(name)) throw new Refused(`${app.title} is still busy with the last change.`, 409)
    busy.add(name)
    // Stopping can take a while, so answer now and report the end as an event.
    setPower(app, state).then(
      () => { note(`${name}: ${state} finished`); emit(`app:${state}-end`, { 'app:name': name }) },
      (e: Error) => { note(`${name}: ${state} failed: ${e.message}`); emit(`app:${state}-error`, { 'app:name': name, message: `${app.title}: ${e.message}` }) },
    ).finally(() => busy.delete(name))
  }

  type Answer = { data: unknown } | { stream: (res: ServerResponse) => void } | { file: Buffer; type: string; headers?: Record<string, string> }
  const ok = (data: unknown = ''): Answer => ({ data })

  /** `linked` names a paired device that asks on its owner's behalf. */
  async function route(req: IncomingMessage, url: URL, linked?: string): Promise<Answer> {
    const { method = 'GET' } = req, path = url.pathname, q = url.searchParams, from = req.socket.remoteAddress ?? ''
    const json = async (limit = 100_000) => { try { return JSON.parse((await bodyOf(req, limit)).toString()) } catch (e) { if (e instanceof Refused) throw e; throw new Refused('That request could not be read.') } }
    const strings = async () => { const b = await json(), of = (k: string) => (typeof b?.[k] === 'string' || typeof b?.[k] === 'number' ? String(b[k]) : ''); return of }

    if (linked && !allowedByLink(path)) throw new Refused('A paired device may not do that.', 403)
    switch (`${method} ${path}`) {
      case 'GET /v1/users/status': return ok({ initialized: accounts.ready })
      case 'POST /v1/users/register': { const b = await strings(), made = await accounts.setUp(from, b('code'), b('username'), b('password')); note('The account was created'); return ok(made) }
      case 'POST /v1/users/login': {
        const b = await strings()
        try { const made = await accounts.signIn(from, b('username'), b('password')); note(`Signed in from ${from}`); return ok(made) }
        catch (e) { note(`Refused a sign-in from ${from}`); throw e }
      }
      case 'POST /v1/users/refresh': return ok(accounts.renew((await strings())('refresh_token')))
      case 'GET /v1/users/image': {
        // Asked for by the page's style, which cannot sign in. The random name is the key.
        const name = q.get('path') ?? '', at = join(pictures, name)
        if (!/^[0-9a-f-]{36}\.[a-z]{3}$/.test(name) || !existsSync(at)) throw new Refused('Not found', 404)
        return { file: readFileSync(at), type: TYPES[extname(at)]!, headers: { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'Cache-Control': 'private, max-age=31536000, immutable' } }
      }
    }

    const ticket = /^(GET|HEAD)$/.test(method) ? path.match(/^\/v1\/files\/get\/([0-9a-f]{64})$/)?.[1] : undefined
    if (ticket) return { stream: await files_.send(ticket, q.get('save') === '1', req) }

    // Pictures on the page cannot send a sign-in along, so theirs is part of the address.
    const icon = method === 'GET' ? path.match(/^\/v1\/icons\/([a-z0-9-]{1,80})$/)?.[1] : undefined
    const session = linked ?? accounts.check(req.headers.authorization ?? (icon || (method === 'GET' && path === '/v1/users/avatar') ? q.get('token') : undefined))
    if (icon) {
      if (session) await icons.fetch(icon) // strangers only see what is here already
      const body = icons.picture(icon)
      if (!body) throw new Refused('No such picture', 404)
      return { file: body, type: 'image/svg+xml', headers: { 'Content-Security-Policy': "default-src 'none'; img-src data:; sandbox", 'Cache-Control': 'public, max-age=604800' } }
    }
    if (!session) throw new Refused('Sign in first.', 401)

    const custom = path.match(/^\/v1\/users\/current\/custom\/(\w{1,60})$/)?.[1]
    if (custom && method === 'GET') return ok(accounts.custom(custom))
    if (custom && method === 'POST') return ok(accounts.setCustom(custom, await json(500_000)))
    if (custom && method === 'DELETE') return ok(accounts.dropCustom(custom))

    const [, encoded, about] = path.match(/^\/v2\/app_management\/compose\/([^/]+)\/(status|containers|logs)$/) ?? []
    if (encoded) {
      const name = decodeURIComponent(encoded)
      if (about === 'status' && method === 'PUT') { await power(name, await json()); return ok() }
      if (about === 'logs' && method === 'GET') return ok(await readLogs(await findApp(name), Math.min(5000, Number(q.get('lines')) || 500)))
      if (about === 'containers' && method === 'GET') {
        const app = await findApp(name)
        return ok({ main: partName(app.main), containers: Object.fromEntries(app.parts.map((c) => [partName(c), { ID: c.Id, State: c.State }])) })
      }
    }

    const chosen = path.match(/^\/v2\/app_management\/compose\/([^/]+)$/)?.[1], wantsFile = /yaml/.test(String(req.headers.accept))
    const text = async () => (await bodyOf(req, 1_000_000)).toString()
    const file = (yaml: string): Answer => ({ file: Buffer.from(yaml), type: 'application/yaml; charset=utf-8', headers: { 'Cache-Control': 'no-store' } })
    if (chosen) {
      const name = decodeURIComponent(chosen), about = installed.get(name)?.about ?? {}, show = { name, title: about.title, icon: typeof about.icon === 'string' ? about.icon : '' }
      if (method === 'GET' && wantsFile) return file(installed.yaml(name))
      if (method === 'GET') { installed.yaml(name); const { services } = installed.get(name)!; return ok({ status: (await listApps()).find((a) => a.name === name)?.main.State ?? 'exited', store_info: about, compose: { name, services } }) }
      if (method === 'PUT') { const yaml = await text(); await work(name, 'apply-changes', async () => ({ ...show, run: await installed.apply(name, yaml) })); return ok() }
      if (method === 'PATCH') { await work(name, 'update', async () => { const run = await installed.update(name, catalogue.find(String(about.store_app_id ?? name))?.yaml); return { ...show, run: async (p) => ({ 'docker:image:updated': String(await run(p)) }) } }); return ok() }
      if (method === 'DELETE') { installed.yaml(name); await work(name, 'uninstall', async () => ({ ...show, run: () => installed.remove(name, q.get('delete_config_folder') === 'true') })); return ok() }
    }
    const [, offered, what, service] = path.match(/^\/v2\/app_management\/apps\/([^/]+)\/(compose|stable)(?:\/([^/]+))?$/) ?? []
    if (offered && method === 'GET') {
      const yaml = catalogue.yaml(decodeURIComponent(offered))
      if (what === 'compose' && wantsFile) return file(yaml)
      const found = parse(yaml)
      return ok(what === 'compose' ? { compose: { services: found.services } } : { tag: String(found.services?.[decodeURIComponent(service ?? '')]?.image ?? '').match(/:([^:/]+)$/)?.[1] ?? '' })
    }
    const source = path.match(/^\/v2\/app_management\/appstore\/(\d+)$/)?.[1]
    if (source && method === 'DELETE') { catalogue.remove(Number(source)); return ok() }

    const [, kind, device] = path.match(/^\/v1\/devices\/(?:(controllers)\/)?(self|[0-9a-f]{16})$/) ?? []
    if (device && kind && method === 'DELETE') { devices.removeController(device); note('A device lost its access here'); return ok() }
    if (device && !kind && method === 'DELETE') { await devices.unpair(device); note('A device was removed'); return ok() }
    if (device && !kind && method === 'PUT') { devices.rename(device, (await strings())('name')); return ok() }

    switch (`${method} ${path}`) {
      case 'GET /v1/features': return ok(FEATURES)
      case 'GET /v1/icons': return ok(icons.names())
      case 'GET /v1/monitoring/history': { const range = q.get('range') ?? '1h'; if (!Object.hasOwn(RANGES, range)) throw new Refused('Unknown time range.'); return ok(monitor.history(range, Date.now() / 1000)) }
      case 'GET /v1/monitoring/drives': {
        const range = q.get('range') ?? '1h', now = Date.now() / 1000
        if (!Object.hasOwn(RANGES, range)) throw new Refused('Unknown time range.')
        const { span, bucket } = RANGES[range]!
        return ok({ from: Math.floor((now - span) / bucket) * bucket, to: Math.floor(now), bucket, drives: (await drives.list()).map((d) => ({ ...d, health: drives.healthOf(d) ?? null, points: monitor.drive(d.id, range, now) })) })
      }
      case 'POST /v1/monitoring/drives/check': await drives.check(Date.now() / 1000); return ok()
      case 'GET /v1/monitoring/alerts': return ok({ alerts: monitor.alerts(), rules: rules() })
      case 'PUT /v1/monitoring/rules': accounts.setCustom('alerts', readRules(await json())); return ok(rules())
      case 'POST /v1/monitoring/test': {
        const { send } = readRules({ send: (await strings())('send') })
        if (!send) throw new Refused('Enter an address that starts with http:// or https://')
        try { await sendMessage(send, devices.name, 'This is a test from HomeOS. Alerts will arrive here.') } catch (e) { throw new Refused(`The message could not be sent. ${(e as Error).message}`) }
        return ok()
      }
      case 'GET /v1/devices': return ok(devices.list())
      case 'POST /v1/devices/code': { const seen = (await strings())('host'); return ok(devices.makeCode([...(/^[\w.-]{1,100}$/.test(seen) && seen !== 'localhost' && !seen.startsWith('127.') ? [seen] : []), ...(await hostAddresses())], linkPort || (link.address() as any).port)) }
      case 'POST /v1/devices': { const id = await devices.pair((await strings())('code')); note('A device was paired'); void devices.look(); return ok({ id }) }
      case 'POST /v1/users/logout': accounts.end((id) => id !== session); return ok()
      case 'GET /v1/users/current': return ok(accounts.user)
      case 'PUT /v1/users/current': return ok(accounts.rename((await strings())('username')))
      case 'PUT /v1/users/current/password': { const b = await strings(), user = await accounts.changePassword(from, session, b('old_password'), b('password')); note('The password was changed'); return ok(user) }
      case 'GET /v1/users/avatar': { const at = join(dataDir, 'avatar.png'); if (!existsSync(at)) throw new Refused('No picture yet', 404); return { file: readFileSync(at), type: 'image/png', headers: { 'Cache-Control': 'no-store' } } }
      case 'PUT /v1/users/avatar': {
        const { file } = await json(2_000_000), data = Buffer.from(String(file).match(/^data:image\/png;base64,(.+)$/)?.[1] ?? '', 'base64')
        if (data.length > 8 && data.readUInt32BE(0) === 0x89504e47) { writeFileSync(join(dataDir, 'avatar.png'), data); return ok(accounts.user) }
        throw new Refused('That is not a picture.')
      }
      case 'POST /v1/users/current/image/wallpaper': {
        const body = await bodyOf(req, 30_000_000)
        const form = await new Response(new Uint8Array(body), { headers: { 'Content-Type': req.headers['content-type'] ?? '' } }).formData().catch(() => undefined), file = form?.get('file')
        const kind = file instanceof Blob ? PICTURES[file.type] : undefined
        if (!kind || !(file instanceof Blob)) throw new Refused('That is not a picture.')
        const name = randomUUID() + kind
        writeFileSync(join(pictures, name), Buffer.from(await file.arrayBuffer()))
        return ok({ online_path: `/v1/users/image?path=${name}`, file_name: name })
      }
      case 'GET /v1/sys/utilization': return ok(await utilization(dataDir))
      case 'GET /v1/sys/hardware': return ok(await hardware())
      case 'GET /v1/sys/version': return ok({ current_version: VERSION, need_update: false })
      case 'GET /v1/sys/logs': return ok(notes.slice(-500).join('\n') + '\n')
      case 'PUT /v1/sys/state/restart': note('Restarting the server'); await onHost(['systemctl', 'reboot']); return ok()
      case 'PUT /v1/sys/state/off': note('Shutting the server down'); await onHost(['systemctl', 'poweroff']); return ok()
      case 'POST /v1/sys/ssh-login': {
        const b = await strings(), sshPort = Number(b('port'))
        if (!Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535) throw new Refused('That port is not right.')
        return ok({ ticket: await hostSignIn(session, b('username'), b('password'), sshPort) })
      }
      case 'GET /v2/app_management/web/appgrid': return ok(await grid())
      case 'GET /v2/app_management/apps': {
        if (!catalogue.ready) await catalogue.refresh(note)
        if (!catalogue.ready) throw new Refused('The list of apps could not be downloaded. Check the internet connection.', 503)
        return ok({ list: catalogue.list({ best: q.get('recommend') === 'true', maker: q.get('author_type') ?? '' }), installed: installed.list().map((m) => String(m.about.store_app_id ?? m.name)) })
      }
      case 'GET /v2/app_management/appstore': return ok(catalogue.sources)
      case 'POST /v2/app_management/appstore': {
        const address = catalogue.check(q.get('url') ?? '')
        catalogue.add(address).then(() => { note('An app source was added'); emit('app-store:register-end', {}) }, (e: Error) => emit('app-store:register-error', { message: e.message }))
        return ok()
      }
      case 'POST /v2/app_management/compose': {
        const yaml = await text()
        let head: any
        try { head = parse(yaml, { maxAliasCount: 100 }) } catch { throw new Refused('The file cannot be read. Check its spacing.') }
        const about = head?.['x-casaos'], name = String(head?.name ?? '')
        await work(name, 'install', async () => ({ ...(await installed.install(yaml, async (n) => (await listApps()).some((a) => a.name === n))), title: about?.title, icon: typeof about?.icon === 'string' ? about.icon : '' }))
        return ok()
      }
      case 'GET /v1/container/networks': return ok((await docker<any[]>('GET', '/networks')).map((n) => ({ id: n.Id, name: n.Name, driver: n.Driver })))
      case 'GET /v1/folder': return ok(await files_.list(q.get('path') ?? '/'))
      case 'GET /v1/weather': return ok(await weather.read(readChoice(accounts.custom('weather'))))
      case 'GET /v1/weather/places': return ok(await weather.search(q.get('name') ?? ''))
      case 'PUT /v1/weather': {
        const b = await json()
        if (b?.place === null) { accounts.dropCustom('weather'); return ok({ place: null }) }
        const choice = readChoice(b)
        if (!choice) throw new Refused('Choose a place from the list.')
        accounts.setCustom('weather', choice); return ok(await weather.read(choice))
      }
      case 'GET /v1/casaos': return ok(await casaos.look(await appsNow(), installed))
      case 'POST /v1/casaos': { const done = await casaos.bring(await appsNow(), installed, accounts, pictures); note(`Brought over from CasaOS: ${done.join(', ') || 'nothing'}`); return ok(done) }
      case 'GET /v1/storage': return ok(await storage.list())
      case 'POST /v1/storage/connect': { const made = await storage.connect((await strings())('path')); note(`A drive was connected at ${made.mount}`); return ok(made) }
      case 'POST /v1/storage/disconnect': await storage.disconnect((await strings())('path'), usersOf); note('A drive was disconnected'); return ok()
      case 'POST /v1/storage/format': {
        const b = await strings(), run = await storage.format(b('id'), b('typed'), b('name'), b('kind'))
        note(`Erasing the drive ${b('typed')}`)
        run().then(({ mount }) => { note(`The drive is ready at ${mount}`); emit('homeos:storage', { mount }) }, (e: Error) => { note(`Erasing failed: ${e.message}`); emit('homeos:storage', { error: e.message }) })
        return ok()
      }
      case 'GET /v1/files/places': return ok(await files_.places())
      case 'GET /v1/files/text': return ok(await files_.text(q.get('path') ?? ''))
      case 'POST /v1/files/ticket': return ok(await files_.ticket((await json()).path))
      case 'PUT /v1/files/upload': await files_.upload(q.get('path') ?? '', q.get('replace') === 'true', req); return ok()
      case 'POST /v1/files/folder': { const b = await json(); await files_.makeFolder(b.path, b.name); return ok() }
      case 'POST /v1/files/rename': { const b = await json(); await files_.rename(b.path, b.name); return ok() }
      case 'POST /v1/files/copy': case 'POST /v1/files/move': case 'POST /v1/files/delete': {
        const b = await json(5_000_000), what = path.split('/').pop()!, paths: string[] = Array.isArray(b.paths) ? b.paths : []
        if (!paths.length) throw new Refused('Nothing was chosen.')
        const run = what === 'delete' ? await files_.remove(paths) : await files_.transfer(paths, b.to, what === 'move')
        // Large folders take a while, so the end is reported as an event.
        run().then(() => emit('homeos:files', { what, count: paths.length }), (e: Error) => { note(`Files: ${what} failed: ${e.message}`); emit('homeos:files', { what, error: e.message }) })
        return ok()
      }
      case 'GET /v1/container/usage': return ok((await readUsage(readings)).map(({ app, ...row }) => ({ ...row, icon: withIcon(app) })))
      case 'GET /v2/users/events': return ok([])
    }
    throw new Refused(`HomeOS has no ${method} ${path}`, 404)
  }

  function page(req: IncomingMessage, res: ServerResponse, path: string) {
    const name = path === '/' ? '/index.html' : path, file = files.get(name)
    if (!file || req.method !== 'GET') { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found') }
    const zip = file.zipped && /\bgzip\b/.test(String(req.headers['accept-encoding']))
    res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': name.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', Vary: 'Accept-Encoding', ...(zip ? { 'Content-Encoding': 'gzip' } : {}) })
    res.end(zip ? file.zipped : file.body)
  }

  async function reply(req: IncomingMessage, res: ServerResponse, work: () => Promise<Answer | void>) {
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'SAMEORIGIN'); res.setHeader('Referrer-Policy', 'no-referrer')
    try {
      const answer = await work()
      if (!answer) return
      if ('stream' in answer) return answer.stream(res)
      if ('file' in answer) { res.writeHead(200, { 'Content-Type': answer.type, ...answer.headers }); return res.end(answer.file) }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ success: 200, message: 'ok', data: answer.data }))
    } catch (x) {
      const e = x as Error & { status?: number }, status = e instanceof URIError || (e as any).code === 'ERR_INVALID_URL' ? 400 : e.status && e.status >= 400 && e.status < 600 ? e.status : 500
      if (status === 500) note(`${req.method} ${req.url?.split('?')[0]} failed: ${e.message}`)
      if (res.headersSent) return res.destroy()
      // The rest of a refused upload is not worth reading.
      if (status === 413) res.setHeader('Connection', 'close')
      res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: status, message: e.message, data: (e as any).data ?? (status === 400 ? e.message : null) }))
    }
  }

  /** Splits /v1/d/{device}/v1/... into the device and what is asked of it, without this server's own sign-in. */
  function onward(url: URL) {
    const [, id, path] = url.pathname.match(/^\/v1\/d\/([0-9a-f]{16})(\/.*)$/) ?? []
    if (!id || !path) return undefined
    const q = new URLSearchParams(url.searchParams); q.delete('token')
    return { id, path, full: path + (q.size ? `?${q}` : '') }
  }
  const server = createServer((req, res) => {
    if (!isPrivate(req.socket.remoteAddress)) return void req.socket.destroy()
    void reply(req, res, async () => {
      const url = new URL(req.url ?? '/', 'http://homeos')
      if (!/^\/v[12]\//.test(url.pathname)) return void page(req, res, decodeURIComponent(url.pathname))
      const far = onward(url)
      if (!far) return route(req, url)
      const picture = req.method === 'GET' && far.path === '/v1/users/image'
      // The other device checks the ticket itself.
      if (!/^\/v1\/files\/get\/[0-9a-f]{64}$/.test(far.path) && !accounts.check(req.headers.authorization ?? (picture ? url.searchParams.get('token') : undefined))) throw new Refused('Sign in first.', 401)
      if (!allowedByLink(far.path)) throw new Refused('That cannot be done on another device.', 403)
      devices.forward(far.id, far.full, req, res)
    })
  })

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1_000_000 })
  const refuse = (socket: Duplex, status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`)
  async function goLive(req: IncomingMessage, url: URL, session: string, socket: Duplex, head: Buffer) {
    const q = url.searchParams, part = url.pathname.match(/^\/v1\/container\/([0-9a-f]{64})\/terminal$/)?.[1]
    if (part) await findPart(part)
    else if (!['/v1/events', '/v1/sys/wsssh'].includes(url.pathname)) return refuse(socket, '404 Not Found')
    sockets.handleUpgrade(req, socket, head, (ws) => {
      live.set(ws, session)
      ws.on('close', () => { live.delete(ws); listeners.delete(ws) }).on('error', () => ws.terminate())
      if (url.pathname === '/v1/events') return void listeners.add(ws)
      const opened = part ? appShell(ws, part, sizeFrom(q)) : hostShell(ws, q.get('ticket') ?? '', session, sizeFrom(q))
      opened.catch((e: Error) => { ws.send(`${e.message}\r\n`); ws.close(1011) })
    })
  }
  server.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    if (!isPrivate(req.socket.remoteAddress)) return void socket.destroy()
    try {
      const url = new URL(req.url ?? '/', 'http://homeos'), session = accounts.check(url.searchParams.get('token')), far = onward(url)
      if (!session) return refuse(socket, '401 Unauthorized')
      if (!far) return await goLive(req, url, session, socket, head)
      if (!allowedByLink(far.path)) return refuse(socket, '403 Forbidden')
      devices.forwardLive(far.id, far.full, session, req, socket, head)
    } catch { refuse(socket, '404 Not Found') }
  })

  // Where paired devices connect. Without the right key no connection opens at all.
  const link = createLinkServer(devices.serverOptions(), (req, res) => void reply(req, res, async () => {
    const who = devices.caller(req.socket), url = new URL(req.url ?? '/', 'http://homeos'), asked = `${req.method} ${url.pathname}`
    if (!who) return void req.socket.destroy()
    if (who.startsWith('pair:')) {
      if (asked !== 'POST /v1/link/pair') throw new Refused('Pair first.', 403)
      const { id, name } = JSON.parse((await bodyOf(req, 10_000)).toString())
      const made = devices.acceptPairing(id, name); note(`${name} may now control this device`)
      return { data: made }
    }
    if (asked === 'GET /v1/link/about') return { data: { name: devices.name, version: VERSION } }
    if (asked === 'POST /v1/link/leave') { setImmediate(() => devices.removeController(who.slice(5))); return { data: '' } }
    return route(req, url, who)
  }))
  link.on('connection', (socket: Socket) => { if (!isPrivate(socket.remoteAddress)) socket.destroy() })
  link.on('secureConnection', (socket: TLSSocket) => devices.track(socket)).on('tlsClientError', (_e, socket) => socket.destroy())
  link.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    const who = devices.caller(socket) // strangers were turned away before the handshake
    if (!who?.startsWith('link:')) return socket.destroy()
    try {
      const url = new URL(req.url ?? '/', 'http://homeos')
      if (!allowedByLink(url.pathname)) return refuse(socket, '403 Forbidden')
      await goLive(req, url, who, socket, head)
    } catch { refuse(socket, '404 Not Found') }
  })
  link.listen(linkPort)

  const meter = new Meter(), loads: Readings = new Map()
  async function measure() {
    try {
      const [sample, rows, { disks, samples }] = await Promise.all([meter.read(dataDir), readUsage(loads).catch(() => []), drives.sample(Date.now() / 1000)]), now = Date.now() / 1000
      if (!sample) return // the first reading only gives a starting point
      monitor.add(now, sample, appLoads(rows), samples); monitor.check(now, rules())
      monitor.checkDrives(now, rules(), disks.map((d) => { const h = drives.healthOf(d); return { id: d.id, name: d.name, system: d.system, problem: h && (h.state === 'failing' || h.state === 'worn') ? h.text : '' } }))
    } catch (e) { note(`The history could not be saved: ${(e as Error).message}`) }
  }
  void measure()
  const measuring = setInterval(measure, 60_000)
  const examine = () => void drives.check(Date.now() / 1000).catch((e: Error) => note(`The health of the drives could not be read: ${e.message}`))
  examine()
  const examining = setInterval(examine, 3600_000)
  async function visit() {
    await devices.look()
    const now = Date.now(), { offline } = rules()
    for (const d of devices.list().devices) {
      if (offline.on && !d.online && now - d.lastSeen > offline.minutes * 60_000) monitor.raise(`offline:${d.id}`, `${d.name} is offline`, now / 1000)
      else if (d.online || !offline.on) monitor.settle(`offline:${d.id}`, now / 1000)
    }
    const known = new Set(devices.peers.map((p) => `offline:${p.id}`))
    for (const a of monitor.alerts() as { kind: string; ended: number | null }[]) if (a.ended === null && a.kind.startsWith('offline:') && !known.has(a.kind)) monitor.settle(a.kind, now / 1000)
  }
  const reconnect = () => void storage.restore((text) => note(`A drive could not be connected again. ${text}`)).catch(() => {})
  reconnect()
  const reconnecting = setInterval(reconnect, 15_000)
  const visiting = setInterval(() => void visit().catch(() => {}), 20_000)
  void visit().catch(() => {})
  const freshen = () => void icons.refresh().catch((e: Error) => note(`App icons: ${e.message}`))
  if (process.env.ICONS !== 'off') freshen()
  const freshening = setInterval(freshen, 86400_000)
  const restock = () => void catalogue.refresh(note)
  if (process.env.ICONS !== 'off') restock()
  const restocking = setInterval(restock, 86400_000)

  const ticking = setInterval(() => { if (listeners.size) utilization(dataDir).then((u) => emit('casaos:system:utilization', u)).catch(() => {}) }, 2000)
  // Notices connections that vanished without a goodbye.
  const alive = new WeakSet<WebSocket>()
  const pinging = setInterval(() => { for (const ws of live.keys()) { if (alive.has(ws)) { ws.terminate(); continue } alive.add(ws); ws.once('pong', () => alive.delete(ws)); ws.ping() } }, 30_000)
  server.on('close', () => { for (const t of [ticking, pinging, measuring, examining, visiting, freshening, restocking, reconnecting]) clearInterval(t); for (const ws of live.keys()) ws.terminate(); devices.close(); link.close(); link.closeAllConnections(); monitor.close() })

  server.listen(port, () => {
    note(`HomeOS ${VERSION} is ready on port ${(server.address() as any).port}`)
    if (!accounts.ready) console.log(`\n  Setup code: ${accounts.setupCode}\n`) // not kept in the log the page can show
  })
  return { server, link, accounts, devices, monitor, catalogue, installed }
}

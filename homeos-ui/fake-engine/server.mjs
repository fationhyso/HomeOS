// A stand-in for the HomeOS engine, for development and tests only.
// It answers in the same formats and serves the built interface.
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'

const port = Number(process.env.PORT ?? 8099)
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff': 'font/woff', '.json': 'application/json' }
const ICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#5b7fd6"/><circle cx="32" cy="32" r="16" fill="#fff"/></svg>')

const storeApp = (title, over = {}) => ({ title: { en_US: title }, tagline: { en_US: `About ${title}` }, description: { en_US: 'One **thing** it does.' }, icon: ICON, category: 'Media', developer: 'Someone', architectures: ['amd64', 'arm64'], screenshot_link: [ICON], thumbnail: ICON, tips: { before_install: null }, port_map: '5000', scheme: 'http', index: '/', ...over })
const STORE = {
  frigate: storeApp('Frigate', { tagline: { en_US: 'Camera recorder' }, category: 'AI', tips: { before_install: { en_US: 'Plug in a camera first.' } } }),
  'pi-only': storeApp('Pi Only', { architectures: ['arm64'] }),
  ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`filler-${i + 1}`, storeApp(`Filler ${i + 1}`)])),
}
const storeYaml = (id) => `name: ${id}\nservices:\n  ${id}:\n    image: ${id}:1\n    ports:\n      - target: 5000\n        published: "5000"\n        protocol: tcp\nx-casaos:\n  port_map: "5000"\n`

// As the engine writes it: dollar signs doubled, main part not first.
const appYaml = (a) => `name: ${a.name}\nservices:\n  a-helper:\n    image: helper:1\n  ${a.name}:\n    image: ${a.image}\n    environment:\n      PASS: a$$b\n    healthcheck:\n      test: [CMD, "true"]\n    network_mode: bridge\n    ports:\n      - mode: ingress\n        target: 80\n        published: "${a.port}"\n        protocol: tcp\nx-casaos:\n  main: ${a.name}\n  port_map: "${a.port}"\n  scheme: http\n  title:\n    en_us: ${a.title.en_us}\n  tips:\n    before_install:\n      en_us: Sign in as **admin**.\n`

const events = new WebSocketServer({ noServer: true, clientTracking: true })
const io = { emit: (name, { Properties: properties }) => { for (const ws of events.clients) ws.send(JSON.stringify({ name, properties })) } }

let state
function reset() {
  state = {
    initialized: true, tree: { '/DATA': null, '/DATA/AppData': null, '/DATA/Media': null, '/DATA/Media/film 10.mkv': 'x', '/DATA/Media/film 2.mkv': 'x', '/DATA/note.txt': 'hello', '/DATA/.hidden': 'x', '/DATA/sun.png': 'x', '/etc': null, '/etc/hosts': 'x' }, features: { apps: true, files: true, storage: true, usb: true, updates: true }, token: 'access-1', refresh: 'refresh-1', serial: 1, calls: [], fail: {},
    user: { id: 1, username: 'sam', role: 'admin', nickname: '', avatar: '' }, password: 'secret123',
    custom: {
      system: { lang: 'en_us', search_engine: 'https://duckduckgo.com/?q=', search_switch: true, shortcuts_switch: true, widgets_switch: true, existing_apps_switch: true, rss_switch: false },
      app_order: { data: ['jellyfin', 'immich', 'App Store', 'Files'] },
      link: [{ name: 'Router', hostname: 'http://10.0.0.1', icon: '', app_type: 'LinkApp', status: 'running' }],
    },
    apps: ['Immich', 'Jellyfin', 'Grafana', 'Nextcloud'].map((t, i) => ({
      name: t.toLowerCase(), app_type: 'v2app', title: { en_us: t }, icon: ICON, status: t === 'Grafana' ? 'exited' : 'running',
      scheme: 'http', hostname: '', port: String(9000 + i), index: '/', image: t.toLowerCase() + ':1', store_app_id: t.toLowerCase(), is_uncontrolled: false,
    })).concat([{ name: 'oldapp', app_type: 'v1app', title: { en_us: 'Old app' }, icon: '', status: 'running', scheme: 'http', hostname: '', port: '9100', index: '/', image: 'old:1' }]),
    usbAuto: 'False', port: '80', sent: 1e6, recv: 5e6, letters: [], installs: [], installed: [], taken: [], terminals: [], extraLog: '',
    casaos: { found: false }, erased: null, checks: 0, diskHealth: 'worn',
    drives: [{ id: 'd1', path: '/dev/mmcblk0', name: 'Card', size: 6e10, usb: false, system: true, format: 'The server runs from this drive.', parts: [{ path: '/dev/mmcblk0p2', name: 'rootfs', type: 'ext4', size: 6e10, used: 3e10, mount: '/', can: '' }] }, { id: 'd2', path: '/dev/sda', name: 'Fast Stick', size: 1e12, usb: true, system: false, format: '', parts: [{ path: '/dev/sda1', name: 'Photos', type: 'ext4', size: 1e12, used: null, mount: '', can: 'connect' }] }],
    alerts: [], rules: { cpu: { on: true, limit: 90, minutes: 10 }, mem: { on: true, limit: 90, minutes: 10 }, disk: { on: true, limit: 90, minutes: 1 }, temp: { on: true, limit: 80, minutes: 5 }, drivetemp: { on: true, limit: 70, minutes: 10 }, health: { on: true, limit: 0, minutes: 1 }, offline: { on: true, limit: 0, minutes: 3 }, send: '' },
    devices: [], controllers: [], hereName: 'home', far: { calls: [], custom: {} },
    sources: [{ id: 0, url: 'https://casaos.app/store/main.zip' }],
  }
}
reset()

const now = () => Math.floor(Date.now() / 1000)
function utilization() {
  state.sent += 40_000; state.recv += 900_000
  return {
    cpu: { percent: 14, num: 4, temperature: 41, model: 'intel', power: { value: Date.now() * 9000, timestamp: Date.now() / 1000 } },
    mem: { total: 16e9, used: 7.8e9, available: 8.2e9, usedPercent: 49 },
    net: [{ name: 'eth0', bytesSent: state.sent, bytesRecv: state.recv, time: now() }, { name: 'wlan0', bytesSent: 10, bytesRecv: 10, time: now() }],
    sys_disk: { size: 4e12, used: 2.1e12, avail: 1.9e12, health: true },
    sys_usb: [{ name: 'sdb', model: 'Travel drive', size: 64e9, avail: 40e9, children: [{ name: 'sdb1', mount_point: '/media/travel', size: 64e9, avail: 40e9 }] }],
  }
}

const ok = (data) => [200, { success: 200, message: 'ok', data }]
const stats = (total, system, usage) => ({ cpu_stats: { cpu_usage: { total_usage: total }, system_cpu_usage: system }, memory_stats: { usage, stats: { inactive_file: 1e6 } } })

const NAS = 'b'.repeat(16)
function history(range) {
  const [span, bucket] = { '1h': [3600, 60], '12h': [43200, 300], '24h': [86400, 600], '1w': [604800, 3600], '30d': [2592000, 21600] }[range], to = now(), from = to - span
  const points = Array.from({ length: Math.floor(span / bucket) }, (_, i) => ({ t: from + i * bucket, cpu: 30 + 25 * Math.sin(i / 5), mem: 50, disk: 62, temp: 48, up: 3e4, down: 9e5 })).filter((_, i) => state.steady || i < 20 || i > 29)
  return { from, to, bucket, points, apps: [{ name: 'immich', cpu: 4.2, mem: 9e8, cpuTop: 40.5, memTop: 1.1e9 }, { name: 'jellyfin', cpu: 1, mem: 4e8, cpuTop: 3, memTop: 5e8 }] }
}
function driveReport(range) {
  const h = history(range), points = (k) => h.points.map(({ t }, i) => ({ t, used: 52 + k * 20, read: 4e6 * (1 + Math.sin(i / 4)) * (k + 1), write: 1.5e6 * (1 + Math.cos(i / 6)), busy: 12 + 9 * Math.sin(i / 4), rwait: k ? 7 + 3 * Math.sin(i / 3) : 0.6, wwait: i === 5 ? null : 3 + k * 6 + Math.cos(i / 5), temp: k ? 38 + 2 * Math.sin(i / 9) : null }))
  return { from: h.from, to: h.to, bucket: h.bucket, drives: [
    { id: 'c1', device: 'mmcblk0', name: 'SD card', kind: 'SD card', size: 6e10, system: true, parts: [{ mount: '/', size: 5.9e10, used: 3.1e10 }], health: { state: 'unknown', text: 'SD cards do not report their health', facts: [], readings: [], checked: now() - 600 }, points: points(0) },
    { id: 'c2', device: 'sda', name: 'WD Red Plus', kind: 'Hard drive', size: 4e12, system: false, parts: [{ mount: '/mnt/Media', size: 3.9e12, used: 2.8e12 }], points: points(1), health: { state: state.diskHealth, text: state.diskHealth === 'good' ? 'No problems reported' : '8 replaced sectors', facts: [['Powered on', '12,345 hours'], ['Times started', '80'], ['Replaced sectors', state.diskHealth === 'good' ? '0' : '8'], ['Sectors waiting to be replaced', '0'], ['Unreadable sectors', '0']], readings: [['Reallocated Sector Ct', '8 (199, limit 140)'], ['Power On Hours', '12345 (84, limit 0)']], checked: now() - 600 } }] }
}
function weather() {
  const w = state.custom.weather
  if (!w) return { place: null }
  const f = (c) => (w.unit === 'f' ? c * 1.8 + 32 : c)
  return { ...w, now: { temp: f(12.4), code: 2, day: true }, days: [2, 61, 0, 3, 95, 71].map((code, i) => ({ date: new Date(Date.UTC(2026, 11, 27 + i)).toISOString().slice(0, 10), code, max: f(15 + i), min: f(6), rain: i * 10 })) }
}
function moveTree(from, to, keep) {
  for (const p of Object.keys(state.tree)) if (p === from || p.startsWith(`${from}/`)) { if (to) state.tree[to + p.slice(from.length)] = state.tree[p]; if (!keep) delete state.tree[p] }
}
function route(method, path, query, body) {
  const device = path.match(/^\/v1\/devices\/(controllers\/)?(\w+)$/)
  if (device && device[2] !== 'code') {
    if (method === 'DELETE') { const list = device[1] ? 'controllers' : 'devices'; state[list] = state[list].filter((d) => d.id !== device[2]) }
    else if (device[2] === 'self') state.hereName = body.name
    else state.devices.find((d) => d.id === device[2]).name = body.name
    return ok('')
  }
  const inStore = path.match(/^\/v2\/app_management\/apps\/([\w-]+)\/compose$/)
  if (inStore) return query.accept === 'application/yaml' ? [200, storeYaml(inStore[1])] : ok({ compose: { services: { [inStore[1]]: { deploy: { resources: { reservations: { memory: '67108864' } } } } } } })
  const source = path.match(/^\/v2\/app_management\/appstore\/(\d+)$/)
  if (source) { state.sources = state.sources.filter((x) => x.id !== Number(source[1])); return ok('') }
  const custom = path.match(/^\/v1\/users\/current\/custom\/(\w+)$/)
  if (custom) {
    const key = custom[1]
    if (method === 'POST') state.custom[key] = body
    if (method === 'DELETE') delete state.custom[key]
    return ok(state.custom[key] ?? '')
  }
  const compose = path.match(/^\/v2\/app_management\/compose\/([\w-]+)(\/status)?$/)
  if (compose) {
    const app = state.apps.find((a) => a.name === compose[1])
    if (!app) return [404, { message: 'app not found' }]
    if (compose[2] && method === 'PUT') { if (state.background) return ok(''); app.status = body === 'stop' ? 'exited' : 'running'; io.emit(`app:${body}-end`, { Properties: { 'app:name': app.name } }); return ok('') }
    if (method === 'PATCH') { io.emit('app:update-end', { Properties: { 'app:name': app.name, 'docker:image:updated': 'false' } }); return ok('') }
    if (method === 'PUT') {
      const used = state.taken.filter((p) => body.includes(`published: "${p}"`))
      if (used.length) return [400, { message: 'there are ports in use', data: { ports_in_use: { TCP: used, UDP: [] } } }]
      state.saved = { name: app.name, yaml: body }; return ok('')
    }
    if (query.accept === 'application/yaml') return [200, state.saved?.name === app.name ? state.saved.yaml : appYaml(app)]
    if (method === 'DELETE') { state.apps = state.apps.filter((a) => a !== app); state.deletedData = query.get('delete_config_folder'); return ok('') }
    return ok({ status: app.status, store_info: { scheme: 'http', hostname: '', port_map: app.port, index: '/', tips: { before_install: { en_us: 'Sign in as **admin**.' }, custom: '' } }, compose: { name: app.name, services: { [app.name]: { image: app.image } } } })
  }
  const about = path.match(/^\/v2\/app_management\/compose\/([\w-]+)\/(containers|logs)$/)
  if (about) {
    const app = state.apps.find((a) => a.name === about[1]), up = app.status === 'running' ? 'running' : 'exited'
    if (about[2] === 'containers') return ok({ main: app.name, containers: Object.fromEntries(['a-helper', app.name].map((n) => [n, { ID: `id-${n}`, Name: n, State: up }])) })
    return ok(`${app.name}  | \x1b[32m${app.name} started\x1b[0m\n${app.name}  | <img src=x onerror=alert(1)>\n` + Array.from({ length: 80 }, (_, i) => `${app.name}  | line ${i}\n`).join('') + state.extraLog)
  }
  const container = path.match(/^\/v1\/container\/([\w-]+)(\/state|\/compose|\/archive)?$/)
  if (container && container[1] !== 'usage') {
    const app = state.apps.find((a) => a.name === container[1])
    if (container[2] === '/state') { app.status = body.state === 'stop' ? 'exited' : 'running'; return ok('') }
    if (container[2] === '/compose') return [200, 'name: oldapp\nservices: {}\n']
    if (method === 'DELETE') { state.apps = state.apps.filter((a) => a !== app); return ok('') }
  }
  switch (`${method} ${path}`) {
    case 'GET /v1/container/networks': return ok([{ driver: 'bridge', id: '1', name: 'bridge' }, { driver: 'host', id: '2', name: 'host' }, { driver: 'bridge', id: '3', name: 'lan' }])
    case 'GET /v1/folder': {
      const at = query.get('path'), up = at === '/' ? '' : at
      if (at !== '/' && state.tree[at] !== null) return [404, { message: 'This folder cannot be read.' }]
      const content = Object.keys(state.tree).filter((p) => p.startsWith(`${up}/`) && !p.slice(up.length + 1).includes('/')).map((p) => ({ name: p.split('/').pop(), path: p, is_dir: state.tree[p] === null, size: state.tree[p]?.length ?? 0, modified: 1.7e12, link: false }))
      return ok({ path: at, content, more: false, writable: at.startsWith('/DATA') })
    }
    case 'GET /v1/weather': return ok(weather())
    case 'GET /v1/weather/places': return ok(/ath/i.test(query.get('name')) ? [{ name: 'Athens', area: 'Attica, Greece', lat: 38, lon: 23.7 }] : [])
    case 'PUT /v1/weather': if (body.place) state.custom.weather = body; else delete state.custom.weather; return ok(weather())
    case 'GET /v1/casaos': return ok(state.casaos)
    case 'POST /v1/casaos': state.custom.app_order = { data: state.casaos.order }; return ok(['app order'])
    case 'GET /v1/storage': return ok(state.drives)
    case 'POST /v1/storage/connect': case 'POST /v1/storage/disconnect': {
      const on = path.endsWith('/connect'), d = state.drives[1], p = d.parts[0]
      Object.assign(p, on ? { mount: '/mnt/Photos', used: 5e11, can: 'disconnect' } : { mount: '', used: null, can: 'connect' }); d.format = on ? 'Disconnect it first.' : ''
      return ok(on ? { mount: '/mnt/Photos' } : '')
    }
    case 'POST /v1/storage/format':
      if (body.typed !== 'Fast Stick') return [400, { message: 'The name you typed is not the name of this drive.' }]
      state.erased = body; setTimeout(() => io.emit('homeos:storage', { Properties: { mount: `/mnt/${body.name}` } }), 200); return ok('')
    case 'GET /v1/files/places': return ok([{ name: 'Data', path: '/DATA' }, { name: 'Whole server', path: '/' }])
    case 'GET /v1/files/text': return ok(state.tree[query.get('path')])
    case 'POST /v1/files/ticket': return ok({ ticket: 'f'.repeat(64), view: body.path.endsWith('.png') ? 'image/png' : '', size: 1 })
    case 'POST /v1/files/folder': if (`${body.path}/${body.name}` in state.tree) return [409, { message: `${body.name} already exists there.` }]; state.tree[`${body.path}/${body.name}`] = null; return ok('')
    case 'POST /v1/files/rename': moveTree(body.path, body.path.replace(/[^/]+$/, body.name)); return ok('')
    case 'POST /v1/files/move': case 'POST /v1/files/copy': case 'POST /v1/files/delete': {
      const what = path.split('/').pop()
      setTimeout(() => { for (const p of body.paths) { if (what === 'delete') moveTree(p); else moveTree(p, `${body.to}/${p.split('/').pop()}`, what === 'copy') } io.emit('homeos:files', { Properties: { what } }) }, 100)
      return ok('')
    }
    case 'PUT /v1/files/upload': if (query.get('path') in state.tree && query.get('replace') !== 'true') return [409, { message: 'It already exists there.' }]; state.tree[query.get('path')] = String(body); return ok('')
    case 'GET /v2/app_management/apps': {
      const some = query.get('recommend') === 'true' ? ['frigate', 'filler-2'] : query.get('author_type') === 'community' ? ['frigate'] : Object.keys(STORE)
      return [200, { data: { list: Object.fromEntries(some.map((id) => [id, STORE[id]])), installed: state.installed } }]
    }
    case 'GET /v2/app_management/categories': return [200, { data: [{ id: 0, name: 'All', count: 62 }, { id: 1, name: 'AI', count: 1 }, { id: 2, name: 'Media', count: 61 }, { id: 3, name: 'Others', count: 0 }] }]
    case 'GET /v2/app_management/appstore': return [200, { data: state.sources }]
    case 'POST /v2/app_management/appstore': {
      const url = query.get('url'), good = url.includes('github.com')
      if (good) state.sources.push({ id: state.sources.length, url })
      setTimeout(() => io.emit(good ? 'app-store:register-end' : 'app-store:register-error', { Properties: { message: 'bad archive' } }), 150)
      return ok('')
    }
    case 'POST /v2/app_management/compose': {
      const used = state.taken.filter((p) => body.includes(`published: "${p}"`))
      if (used.length) return [400, { message: 'there are ports in use', data: { ports_in_use: { TCP: used, UDP: [] } } }]
      state.installs.push(body); return ok('')
    }
    case 'GET /v1/users/status': return ok({ initialized: state.initialized })
    case 'GET /v1/devices': return ok({ self: { name: state.hereName }, devices: state.devices, controllers: state.controllers })
    case 'POST /v1/devices/code': return ok({ code: 'homeos-CODE', until: Date.now() + 600_000 })
    case 'POST /v1/devices':
      if (body.code !== 'homeos-NAS') return [400, { message: 'That is not a complete pairing code. Copy it again from the other device.' }]
      state.devices.push({ id: NAS, name: 'nas', host: '10.0.0.9', online: true, refused: false, lastSeen: Date.now(), version: '0.2.0' }); return ok({ id: NAS })
    case 'GET /v1/icons': return ok(['gitea', 'grafana', 'grafana-loki', 'immich'])
    case 'GET /v1/monitoring/history': return ok(history(query.get('range')))
    case 'GET /v1/monitoring/drives': return ok(driveReport(query.get('range')))
    case 'POST /v1/monitoring/drives/check': state.checks++; state.diskHealth = 'good'; return ok('')
    case 'GET /v1/monitoring/alerts': return ok({ alerts: state.alerts, rules: state.rules })
    case 'PUT /v1/monitoring/rules': state.rules = body; return ok(body)
    case 'POST /v1/monitoring/test': return ok('')
    case 'GET /v1/features': return ok(state.features)
    case 'POST /v1/users/logout': return ok('')
    case 'GET /v1/users/current': return ok(state.user)
    case 'PUT /v1/users/current': Object.assign(state.user, body); return ok(state.user)
    case 'PUT /v1/users/current/password':
      if (body.old_password !== state.password) return [400, { success: 10011, message: 'Old password is wrong' }]
      state.password = body.password; return ok(state.user)
    case 'PUT /v1/users/avatar': state.avatar = body.file; return ok(state.user)
    case 'PUT /v1/users/current/image/wallpaper': case 'POST /v1/users/current/image/wallpaper':
      return ok({ path: '/x/wallpaper.jpg', file_name: 'wallpaper.jpg', online_path: '/v1/users/image?path=wallpaper.jpg' })
    case 'GET /v1/sys/utilization': return ok(utilization())
    case 'GET /v1/sys/hardware': return ok({ drive_model: 'Test board', arch: 'amd64' })
    case 'GET /v1/sys/version': return ok({ current_version: '0.4.15', need_update: Boolean(state.update), version: { change_log: '- Faster *everything*' } })
    case 'PUT /v1/sys/state/restart': case 'PUT /v1/sys/state/off': return ok('The operation will be completed shortly.')
    case 'GET /v1/sys/logs': return ok('2026-12-26T19:40:44 HomeOS is ready\n')
    case 'POST /v1/sys/ssh-login': return body.password === 'pa$s w&rd+1' ? ok({ ticket: 'ticket-1' }) : [400, { success: 400, message: 'Fail', data: 'Please check if the username and port are correct, and make sure that ssh server is installed.' }]
    case 'GET /v1/gateway/port': return ok(state.port)
    case 'PUT /v1/gateway/port': return ok('')
    case 'GET /v1/usb/usb-auto-mount': return ok(state.usbAuto)
    case 'PUT /v1/usb/usb-auto-mount': state.usbAuto = body.state === 'on' ? 'True' : 'False'; return ok('')
    case 'DELETE /v1/disks/usb': state.ejected = body; return ok('')
    case 'GET /v1/container/usage': return ok([{ title: 'Immich', icon: ICON, data: stats(300, 1999, 9e8), previous: stats(200, 1000, 9e8) }, { title: 'Jellyfin', icon: ICON, data: stats(210, 1999, 4e8), previous: stats(200, 1000, 4e8) }])
    case 'GET /v2/app_management/web/appgrid': return [200, { data: state.apps }]
    case 'GET /v2/users/events': return [200, state.letters]
    case 'GET /v2/app_management/compose': return [200, { data: Object.fromEntries(state.apps.map((a) => [a.name, { store_info: { store_app_id: a.name } }])) }]
  }
  return [404, { message: `The fake engine has no ${method} ${path}` }]
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x'), path = url.pathname
  const chunks = []
  req.on('data', (c) => chunks.push(c)).on('end', () => {
    const text = Buffer.concat(chunks).toString()
    let body = text; try { body = JSON.parse(text) } catch { /* plain text or a file */ }
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': typeof data === 'string' ? 'text/plain' : 'application/json' }); res.end(typeof data === 'string' ? data : JSON.stringify(data)) }

    // Test controls
    if (path === '/__reset') { reset(); return send(200, {}) }
    if (path === '/__state') { if (req.method === 'POST') Object.assign(state, body); return send(200, state) }
    if (path === '/__emit') { io.emit(body.name, { Name: body.name, Properties: body.properties }); return send(200, {}) }
    if (path === '/__drop') { for (const ws of events.clients) ws.terminate(); return send(200, {}) }
    if (path === '/__cut') { for (const ws of shells.clients) ws.terminate(); return send(200, {}) }
    if (path === '/__expire') { state.token = `access-${++state.serial}`; return send(200, {}) }

    if (path.startsWith('/v1/files/get/')) { const save = url.searchParams.get('save') === '1'; res.writeHead(200, save ? { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="note.txt"' } : { 'Content-Type': 'image/svg+xml' }); return res.end(save ? 'hello' : decodeURIComponent(ICON.slice(ICON.indexOf(',') + 1))) }
    if (path.startsWith('/v1/icons/')) { res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); return res.end(decodeURIComponent(ICON.slice(ICON.indexOf(',') + 1))) }
    const far = path.match(/^\/v1\/d\/\w+(\/.*)$/)
    if (far) {
      state.far.calls.push(`${req.method} ${far[1]}`)
      if (req.headers.authorization !== state.token) return send(401, { message: 'unauthorized' })
      const key = far[1].match(/^\/v1\/users\/current\/custom\/(\w+)$/)?.[1]
      if (key) { if (req.method === 'POST') state.far.custom[key] = body; return send(...ok(state.far.custom[key] ?? '')) }
      if (far[1] === '/v2/app_management/web/appgrid') return send(200, { data: [{ ...state.apps[1], name: 'nasfiles', title: { en_us: 'Nas Files' }, icon: '/v1/icons/gitea' }] })
      return send(...route(req.method, far[1], url.searchParams, body))
    }
    if (path.startsWith('/v1/') || path.startsWith('/v2/')) {
      state.calls.push(`${req.method} ${path}`)
      const failing = state.fail[`${req.method} ${path}`]
      if (failing) return send(failing, { success: failing, message: 'The engine refused this' })
      if (path === '/v1/users/login') return body.password === state.password && body.username === state.user.username
        ? send(200, { success: 200, data: { token: { access_token: state.token, refresh_token: state.refresh, expires_at: now() + 10800 }, user: state.user } })
        : send(400, { success: 10013, message: 'User does not exist or password is invalid' })
      if (path === '/v1/users/register') {
        if (body.code !== 'GOODCODE') return send(403, { success: 403, message: 'That setup code is not right.' })
        state.initialized = true; state.user.username = body.username; state.password = body.password
        return send(200, { success: 200, data: { token: { access_token: state.token, refresh_token: state.refresh, expires_at: now() + 10800 }, user: state.user } })
      }
      if (path === '/v1/users/refresh') return body.refresh_token === state.refresh
        ? send(200, { success: 200, data: { access_token: state.token, refresh_token: state.refresh, expires_at: now() + 10800 } })
        : send(401, { message: 'invalid' })
      if (path === '/v1/users/avatar' && req.method === 'GET') return send(404, {})
      if (path === '/v1/users/image') return createReadStream(join(dist, 'walls/mist.jpg')).pipe(res)
      if (path !== '/v1/users/status' && (req.headers.authorization ?? url.searchParams.get('token')) !== state.token) return send(401, { message: 'unauthorized' })
      url.searchParams.accept = req.headers.accept
      return send(...route(req.method, path, url.searchParams, body))
    }

    const file = join(dist, normalize(path))
    const target = file.startsWith(dist) && existsSync(file) && statSync(file).isFile() ? file : join(dist, 'index.html')
    if (extname(path) && target.endsWith('index.html') && !path.endsWith('.html')) return send(404, 'Not found')
    res.writeHead(200, { 'Content-Type': TYPES[extname(target)] ?? 'application/octet-stream' })
    createReadStream(target).pipe(res)
  })
})
// Terminals: sizes come with the address, `exit` leaves the connection open, as in CasaOS.
const shells = new WebSocketServer({ noServer: true })
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x')
  if (/^(\/v1\/d\/\w+)?\/v1\/events$/.test(url.pathname) && url.searchParams.get('token') === state.token) return events.handleUpgrade(req, socket, head, () => {})
  if (!/^\/v1\/(container\/[\w-]+\/terminal|sys\/wsssh)$/.test(url.pathname)) return
  if (url.searchParams.get('token') !== state.token) { socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return }
  shells.handleUpgrade(req, socket, head, (ws) => {
    const it = { url: req.url, typed: '', open: true }
    state.terminals.push(it)
    let line = '', over = false
    const say = (text) => ws.send(url.pathname.includes('container') ? Buffer.from(text) : text)
    say('/ # ')
    ws.on('close', () => { it.open = false })
    ws.on('message', (data) => {
      const text = String(data)
      it.typed += text
      if (over || text.startsWith('{')) return
      for (const c of text) {
        if (c === '\r') { if (line === 'exit') { over = true; say('\r\nexit\r\n'); return } say(`\r\nran: ${line}\r\n/ # `); line = '' }
        else if (c >= ' ') { line += c; say(c) }
      }
    })
  })
})
setInterval(() => {
  const u = utilization()
  io.emit('casaos:system:utilization', { Properties: { sys_cpu: u.cpu, sys_mem: u.mem, sys_net: u.net, sys_disk: u.sys_disk, sys_usb: u.sys_usb } })
}, 1000)
server.listen(port, process.env.HOST ?? '127.0.0.1', () => console.log(`Fake engine on http://127.0.0.1:${port}/`))

import { execFile } from 'node:child_process'
import { chownSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { isMap, parse, parseDocument } from 'yaml'
import { Refused } from './accounts.ts'
import type { Container } from './apps.ts'
import { docker, socketPath } from './docker.ts'
import type { Files } from './files.ts'

/** Where the server's own files are, seen from inside HomeOS. */
export const HOST_ROOT = process.env.HOST_ROOT ?? '/host'
export const HOST_PROC = process.env.HOST_PROC ?? '/proc'
export const goodName = (name: unknown): name is string => typeof name === 'string' && /^[a-z0-9][a-z0-9_-]{0,62}$/.test(name)

function timezone() {
  try { const zone = readFileSync(join(HOST_ROOT, 'etc/timezone'), 'utf8').trim(); if (/^[\w+/-]+$/.test(zone)) return zone } catch { /* not every system has it */ }
  return process.env.TZ || 'UTC'
}

/** Runs Docker's own Compose tool. It sees only the settings an app may use, never HomeOS's. */
function composeTool(name: string, file: string, args: string[], timeout = 600_000): Promise<string> {
  const env = { PATH: process.env.PATH, HOME: '/tmp', DOCKER_HOST: `unix://${socketPath}`, AppID: name, PUID: '1000', PGID: '1000', TZ: timezone() }
  return new Promise((done, fail) => {
    execFile('docker-compose', ['--progress', 'quiet', '-p', name, '-f', file, ...args], { env, timeout, maxBuffer: 20_000_000, cwd: dirname(file) }, (error, out, err) => {
      if (!error) return done(out)
      if ((error as any).code === 'ENOENT') return fail(new Error('Docker Compose is missing.'))
      const lines = err.split('\n').filter((l) => l.trim() && !/level=warning/.test(l))
      fail(new Error((lines.at(-1) ?? error.message).replaceAll(file, 'the app file').slice(0, 400)))
    })
  })
}

export interface Taken { port: number; protocol: string }
/** `writes` are the folders the app may change. The others it can only read. */
interface Plan { images: string[]; ports: Taken[]; folders: string[]; writes: string[] }

// Folders that hold much more than one app's files. Some apps empty the folder they are given when they start.
const SHARED = new Set(['/DATA/AppData', '/usr/local', '/var/lib', '/var/lib/docker'])
/** True for a whole home folder, a whole drive, or a part of the system. */
export function tooWide(folder: string, drives: Set<string>) {
  if (/^\/(dev|proc|sys|run)(\/|$)/.test(folder)) return false // devices and sockets, not files somebody keeps
  return /^\/[^/]*$/.test(folder) || /^\/home\/[^/]+$/.test(folder) || SHARED.has(folder) || drives.has(folder)
}

/** What a file would do, from Compose's own reading of it. */
export function readPlan(config: any, dir: string): Plan {
  const plan: Plan = { images: [], ports: [], folders: [], writes: [] }
  for (const [key, s] of Object.entries<any>(config?.services ?? {})) {
    if (!s.image || s.build) throw new Refused(`"${key}" has to use a ready-made image. HomeOS does not build images.`)
    plan.images.push(s.image)
    for (const p of s.ports ?? []) {
      const [first, last = first] = String(p.published ?? '').split('-').map(Number)
      if (first) for (let port = first; port <= Math.min(last!, first + 1000); port++) plan.ports.push({ port, protocol: p.protocol ?? 'tcp' })
    }
    for (const v of s.volumes ?? []) if (v.type === 'bind') {
      // Compose reads "./data" as a folder next to the file, which exists only inside HomeOS.
      if (resolve(v.source) === dir || resolve(v.source).startsWith(`${dir}/`)) throw new Refused(`"${key}" uses the folder "${v.source.slice(dir.length + 1) || '.'}". Give its full address on the server, such as /DATA/AppData/…`)
      plan.folders.push(resolve(v.source))
      if (!v.read_only) plan.writes.push(resolve(v.source))
    }
  }
  // A named volume can be a folder of the server too.
  for (const v of Object.values<any>(config?.volumes ?? {})) {
    const { device, o } = v?.driver_opts ?? {}
    if (typeof device === 'string' && device.startsWith('/') && /(^|,)r?bind(,|$)/.test(String(o ?? ''))) plan.writes.push(resolve(device))
  }
  if (!plan.images.length) throw new Refused('The file has no services.')
  plan.images = [...new Set(plan.images)]
  return plan
}

/** Ports the server itself listens on, from the kernel's list. */
export function listening(table: string, protocol: string): number[] {
  return table.split('\n').slice(1).flatMap((line) => {
    const [, local, , state] = line.trim().split(/\s+/)
    return local && (protocol === 'udp' ? state === '07' : state === '0A') ? [parseInt(local.split(':').pop()!, 16)] : []
  })
}
async function portsTaken(wanted: Taken[], own: string) {
  const all = await docker<Container[]>('GET', '/containers/json?all=false'), used = new Set<string>(), mine = new Set<string>()
  for (const c of all) for (const p of c.Ports) if (p.PublicPort) (c.Labels['com.docker.compose.project'] === own ? mine : used).add(`${p.PublicPort}/${p.Type}`)
  for (const protocol of ['tcp', 'udp']) for (const v of ['', '6']) try {
    for (const port of listening(readFileSync(join(HOST_PROC, '1/net', protocol + v), 'utf8'), protocol)) if (!mine.has(`${port}/${protocol}`)) used.add(`${port}/${protocol}`)
  } catch { /* no such table */ }
  return wanted.filter((p) => used.has(`${p.port}/${p.protocol}`))
}

/** Downloads an image and reports how far along it is, from 0 to 1. */
export function pullImage(image: string, onProgress: (part: number) => void): Promise<void> {
  const slash = image.lastIndexOf('/'), whole = image.includes('@') || image.indexOf(':', slash + 1) > 0 ? image : `${image}:latest`
  const layers = new Map<string, number>()
  return new Promise((done, fail) => {
    const req = http.request({ socketPath, method: 'POST', path: `/images/create?fromImage=${encodeURIComponent(whole)}`, timeout: 300_000 }, (res) => {
      let rest = '', problem = ''
      res.setEncoding('utf8').on('error', fail).on('data', (text: string) => {
        const lines = (rest + text).split('\n'); rest = lines.pop()!
        for (const line of lines) {
          let step: any
          try { step = JSON.parse(line) } catch { continue }
          if (step.error || (step.message && !step.status)) { problem = step.error ?? step.message; continue }
          if (!step.id || /^Pulling from/.test(step.status)) continue
          const part = step.progressDetail?.total ? step.progressDetail.current / step.progressDetail.total : 0
          const at = /^(Pull complete|Already exists)/.test(step.status) ? 1 : /^Extracting/.test(step.status) ? 0.7 + 0.3 * part : /^(Download complete|Verifying)/.test(step.status) ? 0.7 : /^Downloading/.test(step.status) ? 0.7 * part : 0
          layers.set(step.id, Math.max(layers.get(step.id) ?? 0, Math.min(1, at)))
          onProgress([...layers.values()].reduce((a, b) => a + b, 0) / layers.size)
        }
      }).on('end', () => {
        if (rest.trim()) try { const last = JSON.parse(rest); problem ||= last.error ?? (res.statusCode! >= 400 ? last.message : '') } catch { /* cut off */ }
        if (problem || res.statusCode! >= 400) fail(new Error(`${image} could not be downloaded: ${problem || res.statusCode}`)); else done()
      })
    })
    req.on('timeout', () => req.destroy(new Error('The download stopped moving.'))).on('error', fail).end()
  })
}
const imageId = async (image: string) => (await docker('GET', `/images/${encodeURIComponent(image)}/json`).catch(() => undefined))?.Id as string | undefined

const numbers = (tag: string) => tag.match(/^v?(\d+(?:\.\d+)*)(.*)$/)
/** True only when both are plain version numbers of the same style and the second is higher. */
export function isNewer(now: string, next: string) {
  const a = numbers(now), b = numbers(next)
  if (!a || !b || a[2] !== b[2]) return false
  const x = a[1]!.split('.').map(Number), y = b[1]!.split('.').map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) > (x[i] ?? 0)
  return false
}
const cutImage = (image: string): [string, string] => { const at = image.lastIndexOf(':'); return image.includes('@') || at <= image.lastIndexOf('/') ? [image, ''] : [image.slice(0, at), image.slice(at + 1)] }
/** The installed file with the store's newer versions in it. Everything the owner changed stays. */
export function withNewerImages(yaml: string, store: string) {
  const doc = parseDocument(yaml), theirs = parse(store)?.services ?? {}, services = doc.get('services')
  let changed = false
  if (isMap(services)) for (const { key } of services.items) {
    const name = String(key), [image, tag] = cutImage(String(doc.getIn(['services', name, 'image']) ?? '')), [other, next] = cutImage(String(theirs[name]?.image ?? ''))
    if (image && image === other && isNewer(tag, next)) { doc.setIn(['services', name, 'image'], `${image}:${next}`); changed = true }
  }
  return changed ? doc.toString({ lineWidth: 0 }) : yaml
}

export interface Managed { name: string; about: Record<string, any>; services: Record<string, any> }

/** The apps HomeOS installed. Each one is a folder with its Compose file. */
export class Installed {
  private dir: string
  private files: Files
  constructor(dataDir: string, files: Files) { this.files = files; this.dir = resolve(dataDir, 'apps'); mkdirSync(this.dir, { recursive: true, mode: 0o700 }) }
  private folder(name: string) { if (!goodName(name)) throw new Refused('That app name cannot be used.'); return join(this.dir, name) }
  private file(name: string) { return join(this.folder(name), 'docker-compose.yml') }
  has(name: string) { return goodName(name) && existsSync(this.file(name)) }
  yaml(name: string) { if (!this.has(name)) throw new Refused('HomeOS did not install that app, so its settings are not here.', 404); return readFileSync(this.file(name), 'utf8') }
  get(name: string): Managed | undefined {
    if (!this.has(name)) return undefined
    try { const file = parse(this.yaml(name)), x = file?.['x-casaos']; return { name, about: x && typeof x === 'object' ? x : {}, services: file?.services ?? {} } } catch { return { name, about: {}, services: {} } }
  }
  list(): Managed[] { return readdirSync(this.dir).flatMap((name) => this.get(name) ?? []) }

  private write(name: string, yaml: string) {
    mkdirSync(this.folder(name), { recursive: true, mode: 0o700 })
    writeFileSync(`${this.file(name)}.new`, yaml, { mode: 0o600 }); renameSync(`${this.file(name)}.new`, this.file(name))
  }
  /** Takes over an app that is already there. Its containers keep running as they are. */
  adopt(name: string, yaml: string) {
    if (!goodName(name) || name === 'homeos' || this.has(name)) return false
    try { if (parse(yaml, { maxAliasCount: 100 })?.name !== name) return false } catch { return false }
    this.write(name, yaml); return true
  }
  /** Reads a file the way Compose will, before anything is changed. */
  private async plan(name: string, yaml: string) {
    const dir = join(this.folder(name), 'check'), file = join(dir, 'docker-compose.yml')
    mkdirSync(dir, { recursive: true, mode: 0o700 }); writeFileSync(file, yaml, { mode: 0o600 })
    try { return readPlan(JSON.parse(await composeTool(name, file, ['config', '--format', 'json'], 30_000).catch((e: Error) => { throw new Refused(e.message) })), dir) }
    finally { rmSync(dir, { recursive: true, force: true }); if (!this.has(name)) rmSync(this.folder(name), { recursive: true, force: true }) }
  }
  private async free(name: string, plan: Plan) {
    const taken = await portsTaken(plan.ports, name), of = (k: string) => [...new Set(taken.filter((p) => p.protocol === k).map((p) => String(p.port)))]
    if (taken.length) throw Object.assign(new Refused(`Already in use: port ${[...new Set(taken.map((p) => p.port))].join(', ')}`), { data: { ports_in_use: { TCP: of('tcp'), UDP: of('udp') } } })
  }
  /** An app may not change a folder that holds more than its own files. Folders it already had are left as they are. */
  private async guard(name: string, plan: Plan, had: string[] = []) {
    let drives = new Set<string>()
    try { drives = new Set(readFileSync(join(HOST_PROC, '1/mountinfo'), 'utf8').split('\n').map((l) => (l.split(' ')[4] ?? '').replace(/\\(\d{3})/g, (_, n) => String.fromCharCode(parseInt(n, 8)))).filter(Boolean)) } catch { /* no such table */ }
    for (const wanted of plan.writes) {
      if (had.includes(wanted)) continue
      const folder = await this.files.real(wanted)
      if (tooWide(folder, drives)) throw new Refused(`${name} may not use all of ${wanted}, because it could delete everything in there. Choose a folder just for this app, such as ${join(wanted, name)}`)
    }
  }
  /** App folders under /DATA are made ahead, owned by the first user. Elsewhere a missing folder may be a drive that is not plugged in. */
  private async makeFolders(folders: string[]) {
    for (const wanted of folders) if (wanted.startsWith('/DATA/')) {
      const folder = await this.files.real(wanted)
      const missing: string[] = []
      for (let at = folder; at !== '/' && !existsSync(HOST_ROOT + at); at = dirname(at)) missing.unshift(at)
      for (const at of missing) { mkdirSync(HOST_ROOT + at); try { chownSync(HOST_ROOT + at, 1000, 1000) } catch { /* not every drive keeps owners */ } }
    }
  }
  private async pull(images: string[], onProgress: (percent: number) => void, onlyMissing: boolean) {
    let last = -1
    for (const [i, image] of images.entries()) {
      if (onlyMissing && await imageId(image)) continue
      await pullImage(image, (part) => { const now = Math.floor(((i + part) / images.length) * 95); if (now > last) { last = now; onProgress(now) } })
    }
  }
  up(name: string) { return composeTool(name, this.file(name), ['up', '-d', '--remove-orphans', '--quiet-pull']) }

  /** Checks everything that can be checked now. The answer does the slow part. */
  async install(yaml: string, taken: (name: string) => Promise<boolean>) {
    let file: any
    try { file = parse(yaml, { maxAliasCount: 100 }) } catch (e) { throw new Refused(`The file cannot be read: ${(e as Error).message.split('\n')[0]}`) }
    const name = file?.name
    if (!goodName(name) || name === 'homeos') throw new Refused('The app needs a name of small letters, digits and dashes.')
    if (this.has(name) || await taken(name)) throw new Refused(`There already is an app called ${name}.`, 409)
    const plan = await this.plan(name, yaml)
    await this.guard(name, plan)
    await this.free(name, plan)
    return { name, run: async (onProgress: (percent: number) => void) => {
      try {
        await this.pull(plan.images, onProgress, true)
        await this.makeFolders(plan.folders); this.write(name, yaml)
        await this.up(name)
      } catch (e) {
        if (this.has(name)) await composeTool(name, this.file(name), ['down', '--remove-orphans'], 120_000).catch(() => {})
        rmSync(this.folder(name), { recursive: true, force: true })
        throw e
      }
    } }
  }
  /** Changes an app. If the new version does not start, the old one comes back. */
  private async change(name: string, yaml: string, plan: Plan, onProgress: (percent: number) => void, onlyMissing: boolean) {
    const old = this.yaml(name)
    await this.pull(plan.images, onProgress, onlyMissing)
    await this.makeFolders(plan.folders); this.write(name, yaml)
    try { await this.up(name) } catch (e) {
      this.write(name, old); await this.up(name).catch(() => {})
      throw new Error(`${(e as Error).message} The earlier settings are back.`)
    }
  }
  async apply(name: string, yaml: string) {
    const old = this.yaml(name)
    if (parseDocument(yaml).get('name') !== name) throw new Refused('The name of an app cannot be changed.')
    const plan = await this.plan(name, yaml)
    await this.guard(name, plan, (await this.plan(name, old).catch(() => undefined))?.writes)
    await this.free(name, plan)
    return (onProgress: (percent: number) => void) => this.change(name, yaml, plan, onProgress, true)
  }
  async update(name: string, store: string | undefined) {
    const old = this.yaml(name), next = store ? withNewerImages(old, store) : old, plan = await this.plan(name, next)
    return async (onProgress: (percent: number) => void) => {
      const before = await Promise.all(plan.images.map(imageId))
      await this.change(name, next, plan, onProgress, false)
      const after = await Promise.all(plan.images.map(imageId))
      return next !== old || before.some((id, i) => id !== after[i])
    }
  }
  async remove(name: string, withData: boolean) {
    this.yaml(name)
    if (withData) await this.mayDelete(name)
    await composeTool(name, this.file(name), ['down', '--remove-orphans', ...(withData ? ['--volumes'] : [])])
    if (withData) await this.deleteData(name)
    rmSync(this.folder(name), { recursive: true, force: true })
  }
  /** The app's folder is only deleted when no other app uses it. */
  private async mayDelete(name: string) {
    const folder = `/DATA/AppData/${name}`
    for (const c of await docker<(Container & { Mounts?: { Source?: string }[] })[]>('GET', '/containers/json?all=true')) {
      if (c.Labels['com.docker.compose.project'] === name) continue
      const other = c.Mounts?.find((m) => m.Source === folder || m.Source?.startsWith(`${folder}/`))
      if (other) throw new Refused(`Another app uses ${other.Source}. Uninstall ${name} without deleting its data.`, 409)
    }
  }
  private async deleteData(name: string) {
    if (!goodName(name)) return
    const folder = await this.files.inside(`/DATA/AppData/${name}`, false)
    if (existsSync(folder) && lstatSync(folder).isDirectory()) rmSync(folder, { recursive: true, force: true })
  }
}

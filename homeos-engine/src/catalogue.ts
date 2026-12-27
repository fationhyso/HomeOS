import { createWriteStream, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { parse, parseDocument } from 'yaml'
import { Refused } from './accounts.ts'
import { goodName } from './compose.ts'
import { readZip } from './zip.ts'

export interface Source { id: number; url: string }
interface Entry { yaml: string; about: Record<string, any> }
interface Shelf { apps: Record<string, Entry>; best: string[]; read: number }

const FIRST = 'https://casaos.app/store/main.zip'
const LIMIT = 600_000_000
const SHOWN = ['title', 'tagline', 'description', 'tips', 'icon', 'category', 'developer', 'author', 'architectures', 'screenshot_link', 'thumbnail', 'port_map', 'scheme', 'index', 'hostname', 'main']

/** Reads the apps out of a downloaded list. One broken app never spoils the rest. */
export function readShelf(zip: string): Shelf {
  const files = readZip(zip, (n) => /(^|\/)Apps\/[^/]+\/docker-compose\.ya?ml$/.test(n) || /(^|\/)recommend-list\.json$/.test(n))
  const apps: Record<string, Entry> = {}
  let best: string[] = []
  for (const [name, body] of files) {
    try {
      if (name.endsWith('.json')) { best = (JSON.parse(body.toString()) as any[]).map((x) => String(x?.appid ?? '')).filter(Boolean); continue }
      const yaml = body.toString(), file = parse(yaml, { maxAliasCount: 100 }), x = file?.['x-casaos'], id = String(file?.name ?? '').toLowerCase()
      if (!goodName(id) || !x || typeof x !== 'object' || !file.services) continue
      apps[id] = { yaml, about: Object.fromEntries(SHOWN.filter((k) => x[k] !== undefined).map((k) => [k, x[k]])) }
    } catch { /* left out */ }
  }
  if (!Object.keys(apps).length) throw new Error('No apps were found there.')
  return { apps, best, read: Date.now() }
}

/** The lists of apps that can be installed. They are kept here, so the store opens without waiting for the internet. */
export class Catalogue {
  private dir: string
  sources: Source[]
  private shelves = new Map<number, Shelf>()
  private working: Promise<void> | undefined
  constructor(dataDir: string) {
    this.dir = join(dataDir, 'store'); mkdirSync(this.dir, { recursive: true })
    try { this.sources = JSON.parse(readFileSync(join(this.dir, 'sources.json'), 'utf8')) } catch { this.sources = [{ id: 0, url: FIRST }] }
    for (const { id } of this.sources) try { this.shelves.set(id, JSON.parse(readFileSync(join(this.dir, `${id}.json`), 'utf8'))) } catch { /* fetched soon */ }
  }
  private keep(file: string, value: unknown) { const at = join(this.dir, file); writeFileSync(`${at}.new`, JSON.stringify(value)); renameSync(`${at}.new`, at) }
  private async fetch(source: Source) {
    const zip = join(this.dir, `${source.id}.zip`)
    try {
      const res = await fetch(source.url, { signal: AbortSignal.timeout(300_000), headers: { 'User-Agent': 'HomeOS' } })
      if (!res.ok || !res.body) throw new Error(`The address answered with ${res.status}.`)
      let size = 0
      await pipeline(Readable.fromWeb(res.body as any), async function* (parts) { for await (const p of parts) { size += p.length; if (size > LIMIT) throw new Error('That list is too large.'); yield p } }, createWriteStream(zip))
      const shelf = readShelf(zip)
      this.shelves.set(source.id, shelf); this.keep(`${source.id}.json`, shelf)
    } finally { rmSync(zip, { force: true }) }
  }
  /** Fetches lists that are missing or older than a day. */
  refresh(onProblem: (text: string) => void = () => {}) {
    return this.working ??= (async () => {
      for (const s of this.sources) if (Date.now() - (this.shelves.get(s.id)?.read ?? 0) > 86_000_000) await this.fetch(s).catch((e: Error) => onProblem(`The app list ${s.url} could not be read: ${e.message}`))
    })().finally(() => { this.working = undefined })
  }
  check(url: string) {
    let clean
    try { clean = new URL(url) } catch { throw new Refused('That is not a web address.') }
    if (!/^https?:$/.test(clean.protocol)) throw new Refused('The address has to start with http:// or https://')
    if (this.sources.some((s) => s.url === clean.href)) throw new Refused('That source was added before.')
    return clean.href
  }
  async add(url: string) {
    const source = { id: Math.max(0, ...this.sources.map((s) => s.id)) + 1, url }
    await this.fetch(source)
    this.sources = [...this.sources, source]; this.keep('sources.json', this.sources)
  }
  remove(id: number) {
    if (id === 0) throw new Refused('The first source cannot be removed.')
    this.sources = this.sources.filter((s) => s.id !== id); this.shelves.delete(id)
    this.keep('sources.json', this.sources); rmSync(join(this.dir, `${id}.json`), { force: true })
  }
  find(id: string): Entry | undefined {
    for (const s of this.sources) { const apps = this.shelves.get(s.id)?.apps; if (apps && Object.hasOwn(apps, id)) return apps[id] }
    return undefined
  }
  get ready() { return this.shelves.size > 0 }
  list({ best = false, maker = '' } = {}) {
    const all: Record<string, any> = {}, first = new Set(this.sources.flatMap((s) => this.shelves.get(s.id)?.best ?? []))
    for (const s of this.sources) for (const [id, { about }] of Object.entries(this.shelves.get(s.id)?.apps ?? {})) {
      if (Object.hasOwn(all, id) || (best && !first.has(id)) || (maker && makerOf(about) !== maker)) continue
      all[id] = about
    }
    return all
  }
  /** The file to install, marked with where it came from so updates can be found later. */
  yaml(id: string) {
    const entry = this.find(id)
    if (!entry) throw new Refused('The store no longer has that app.', 404)
    const doc = parseDocument(entry.yaml)
    if (doc.getIn(['x-casaos', 'store_app_id']) === id && doc.get('name') === id) return entry.yaml
    doc.set('name', id); doc.setIn(['x-casaos', 'store_app_id'], id)
    return doc.toString({ lineWidth: 0 })
  }
}
const makerOf = (x: Record<string, any>) => (x.author === 'CasaOS Team' ? 'by_casaos' : x.author && x.author === x.developer ? 'official' : 'community')

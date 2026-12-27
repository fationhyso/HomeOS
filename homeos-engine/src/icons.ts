import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { App } from './apps.ts'

const LIST = 'https://raw.githubusercontent.com/homarr-labs/dashboard-icons/main/tree.json'
const FILES = 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons'
// These say what an app is built with, not what it is.
const GENERIC = new Set(['nginx', 'httpd', 'apache', 'caddy', 'alpine', 'debian', 'ubuntu', 'busybox', 'node', 'python', 'php', 'golang', 'docker'])
const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')
const short = (name: string) => name.replace(/[-_](server|app|agent|web|ce|docker)$/i, '')

export const imageName = (image: string) => image.split('@')[0]!.split('/').pop()!.split(':')[0]!

/**
 * App pictures from the open dashboard-icons collection. The whole list is fetched and matched here,
 * so the names of a person's own projects never leave the server. Only pictures that match are asked for.
 */
export class Icons {
  private dir: string
  private kinds = new Map<string, 'svg' | 'png'>()
  private byName = new Map<string, string>()
  private pending = new Map<string, Promise<void>>()
  private failed = new Map<string, number>()
  constructor(dir: string) { this.dir = join(dir, 'icons'); mkdirSync(this.dir, { recursive: true }); this.read() }

  private read() {
    try {
      const tree = JSON.parse(readFileSync(join(this.dir, 'list.json'), 'utf8'))
      for (const kind of ['png', 'svg'] as const) for (const file of tree[kind] ?? []) {
        const slug = String(file).replace(/\.\w+$/, '')
        if (/^[a-z0-9-]{1,80}$/.test(slug)) this.kinds.set(slug, kind)
      }
      for (const slug of this.kinds.keys()) this.byName.set(plain(slug), slug)
    } catch { /* fetched below */ }
  }
  /** Asks for a newer list once a week. */
  async refresh() {
    const at = join(this.dir, 'list.json')
    if (existsSync(at) && Date.now() - statSync(at).mtimeMs < 7 * 86400_000) return
    const response = await fetch(LIST, { signal: AbortSignal.timeout(30_000) })
    const text = await response.text()
    if (!response.ok || text.length > 5e6 || !Array.isArray(JSON.parse(text).svg)) throw new Error('The icon list could not be read.')
    writeFileSync(at, text); this.read()
  }
  names() { return [...this.kinds.keys()].sort() }

  match(app: Pick<App, 'name' | 'main'>, chosen?: unknown): string | undefined {
    if (chosen === '') return undefined
    if (typeof chosen === 'string' && this.kinds.has(chosen)) return chosen
    const image = imageName(app.main.Image), tries = [app.name, short(app.name)]
    if (!GENERIC.has(image)) tries.push(image, short(image))
    for (const name of tries) { const slug = this.byName.get(plain(name)); if (slug && !GENERIC.has(plain(name))) return slug }
    return undefined
  }
  has(slug: string) { return this.kinds.has(slug) && existsSync(join(this.dir, `${slug}.svg`)) }
  picture(slug: string) { return this.has(slug) ? readFileSync(join(this.dir, `${slug}.svg`)) : undefined }
  /** Fetches one picture and keeps it on a light tile, so dark logos stay visible. */
  fetch(slug: string): Promise<void> {
    const kind = this.kinds.get(slug)
    if (!kind || this.has(slug) || Date.now() - (this.failed.get(slug) ?? 0) < 600_000) return Promise.resolve()
    const running = this.pending.get(slug) ?? (async () => {
      try {
        const response = await fetch(`${FILES}/${kind}/${slug}.${kind}`, { signal: AbortSignal.timeout(15_000) }), body = Buffer.from(await response.arrayBuffer())
        if (!response.ok || !body.length || body.length > 1_000_000) throw new Error('No picture')
        writeFileSync(join(this.dir, `${slug}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#f3f3f6"/><image x="11" y="11" width="42" height="42" href="data:image/${kind === 'svg' ? 'svg+xml' : 'png'};base64,${body.toString('base64')}"/></svg>`)
      } catch { this.failed.set(slug, Date.now()) } finally { this.pending.delete(slug) }
    })()
    this.pending.set(slug, running)
    return running
  }
}

import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, type Stats } from 'node:fs'
import { chmod, chown, link, lstat, mkdir, readFile, readdir, readlink, rename, rm, stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Refused } from './accounts.ts'

/** Where things may be changed. Everything else on the server can only be looked at. */
const AREAS = ['/DATA', '/home', '/mnt', '/media', '/srv']
const FIXED = new Set(['/DATA/AppData'])
const VIEW: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/mp4', '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.pdf': 'application/pdf' }

export interface Entry { name: string; path: string; is_dir: boolean; size: number; modified: number; link: boolean }

export class Files {
  private root: string
  private proc: string
  private tickets = new Map<string, { path: string; until: number }>()
  constructor(root: string, proc: string) { this.root = root; this.proc = proc }

  clean(path: unknown) {
    if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\0')) throw new Refused('Give the full address of the file or folder.')
    return resolve(path)
  }
  /** Follows links the way the server itself would. Followed from in here, they could lead into HomeOS instead. */
  async real(path: string, last = true): Promise<string> {
    let rest = this.clean(path).split('/').filter(Boolean), at = '/'
    for (let links = 0; rest.length;) {
      const next = join(at, rest.shift()!)
      if (!rest.length && !last) return next
      const found = await lstat(this.root + next).catch(() => undefined)
      if (!found?.isSymbolicLink()) { at = next; continue }
      if (++links > 40) throw new Refused('That link leads in circles.')
      rest = [...resolve(dirname(next), await readlink(this.root + next)).split('/').filter(Boolean), ...rest]; at = '/'
    }
    return at
  }
  /** The place inside HomeOS where a file of the server can be reached. */
  async inside(path: string, last = true) { return this.root + await this.real(path, last) }
  private async info(path: string, last = true): Promise<Stats> {
    try { return await lstat(await this.inside(path, last)) } catch (e) { if (e instanceof Refused) throw e; throw new Refused('That file or folder is no longer there.', 404) }
  }

  async list(path: string) {
    const clean = this.clean(path), at = await this.inside(clean)
    let names: string[]
    try { names = await readdir(at) } catch { throw new Refused('This folder cannot be read.', 404) }
    const content = (await Promise.all(names.slice(0, 5000).map(async (name): Promise<Entry[]> => {
      try {
        const own = await lstat(join(at, name)), link = own.isSymbolicLink(), s = link ? await this.info(join(clean, name)).catch(() => own) : own
        return [{ name, path: join(clean, name), is_dir: s.isDirectory(), size: s.isFile() ? s.size : 0, modified: s.mtimeMs, link }]
      } catch { return [] } // gone meanwhile
    }))).flat()
    return { path: clean, content, more: names.length > 5000, writable: this.isOpen(await this.real(clean)) }
  }
  async places() {
    const found: { name: string; path: string }[] = []
    for (const path of ['/DATA', ...AREAS.slice(1)]) {
      const names = await readdir(await this.inside(path)).catch(() => undefined)
      if (!names) continue
      if (path === '/DATA' || path === '/srv') { if (path === '/DATA' || names.length) found.push({ name: path === '/DATA' ? 'Data' : 'srv', path }) }
      else for (const name of names.slice(0, 20)) if ((await this.info(join(path, name)).catch(() => undefined))?.isDirectory()) found.push({ name, path: join(path, name) })
    }
    return [...found, { name: 'Whole server', path: '/' }]
  }

  private isOpen(real: string) { return AREAS.some((a) => real === a || real.startsWith(`${a}/`)) }
  /** A folder something may be put into. */
  private async into(path: string) {
    const real = await this.real(path)
    if (!this.isOpen(real) || ['/home', '/mnt', '/media'].includes(real)) throw new Refused('This part of the server can only be looked at.', 403)
    if (!(await this.info(real)).isDirectory()) throw new Refused('That is not a folder.')
    return real
  }
  /** Something that may be moved, renamed or deleted. */
  private async loose(path: string) {
    const real = await this.real(path, false)
    if (!this.isOpen(real) || AREAS.includes(real) || FIXED.has(real) || /^\/(home|mnt|media)\/[^/]+$/.test(real)) throw new Refused(`${basename(real) || '/'} is needed by the server and has to stay.`, 403)
    await this.info(real, false)
    const mounts = await readFile(join(this.proc, '1/mountinfo'), 'utf8').catch(() => '')
    for (const line of mounts.split('\n')) {
      const at = (line.split(' ')[4] ?? '').replace(/\\(\d{3})/g, (_, n) => String.fromCharCode(parseInt(n, 8)))
      if (at === real || at.startsWith(`${real}/`)) throw new Refused(`A drive is connected at ${at}. Disconnect it first.`, 409)
    }
    return real
  }
  private name(name: unknown) {
    if (typeof name !== 'string' || !name.trim() || name === '.' || name === '..' || /[/\0]/.test(name) || Buffer.byteLength(name) > 240) throw new Refused('That name cannot be used.')
    return name
  }
  private async unused(path: string) { if (await lstat(this.root + path).catch(() => undefined)) throw new Refused(`${basename(path)} already exists there.`, 409); return path }
  private async sameOwner(path: string, like: Stats) { await chown(this.root + path, like.uid, like.gid).catch(() => {}) }

  async makeFolder(parent: string, name: unknown) {
    const at = await this.into(parent), path = await this.unused(join(at, this.name(name)))
    await mkdir(this.root + path); await this.sameOwner(path, await this.info(at))
  }
  async rename(path: string, name: unknown) {
    const from = await this.loose(path), to = await this.unused(join(dirname(from), this.name(name)))
    await rename(this.root + from, this.root + to)
  }
  /** Checks a copy or a move, and hands back the slow part. */
  async transfer(paths: string[], target: string, move: boolean) {
    const to = await this.into(target), steps: [string, string][] = []
    for (const path of paths) {
      const from = move ? await this.loose(path) : await this.real(path, false)
      await this.info(from, false)
      if (to === from || to.startsWith(`${from}/`)) throw new Refused(`${basename(from)} cannot be put inside itself.`)
      const s = await this.info(from, false)
      if (!s.isFile() && !s.isDirectory() && !s.isSymbolicLink()) throw new Refused(`${basename(from)} is not a normal file.`)
      if (!move && dirname(from) === to) { steps.push([from, await this.free(from)]); continue }
      steps.push([from, await this.unused(join(to, basename(from)))])
    }
    return async () => { for (const [from, end] of steps) await tool(move ? 'mv' : 'cp', [...(move ? ['-n'] : ['-a', '--one-file-system']), '-T', '--', this.root + from, this.root + end]) }
  }
  private async free(path: string) {
    const ext = extname(path), stem = path.slice(0, path.length - ext.length)
    for (let i = 1; ; i++) { const next = `${stem} copy${i > 1 ? ` ${i}` : ''}${ext}`; if (!(await lstat(this.root + next).catch(() => undefined))) return next }
  }
  async remove(paths: string[]) {
    const all = await Promise.all(paths.map((p) => this.loose(p)))
    return async () => { for (const path of all) await tool('rm', ['-rf', '--one-file-system', '--', this.root + path]) }
  }

  /** Written beside the target first, so a broken upload never leaves half a file under the real name. */
  async upload(path: string, replace: boolean, req: IncomingMessage) {
    const clean = this.clean(path), at = await this.into(dirname(clean)), end = join(at, this.name(basename(clean)))
    const old = await lstat(this.root + end).catch(() => undefined)
    if (old && !replace) throw new Refused(`${basename(end)} already exists there.`, 409)
    if (old && !old.isFile()) throw new Refused(`${basename(end)} is not a normal file.`, 409)
    const part = this.root + join(at, `.homeos-${randomBytes(6).toString('hex')}.part`)
    try {
      await pipeline(req, createWriteStream(part, { flags: 'wx', mode: 0o644 }))
      const like = old ?? await this.info(at)
      await chown(part, like.uid, like.gid).catch(() => {})
      if (old) { await chmod(part, old.mode & 0o7777).catch(() => {}); await rename(part, this.root + end) }
      else await link(part, this.root + end).catch(async (e) => { if (e.code === 'EEXIST') throw new Refused(`${basename(end)} already exists there.`, 409); await rename(part, this.root + end) }) // some drives have no hard links
    } catch (e) { if ((e as any).code === 'ENOSPC') throw new Refused('The drive is full.', 507); throw e }
    finally { await rm(part, { force: true }) }
  }

  /** The browser fetches files by itself and cannot sign in then, so it gets an address that works for one file, for a while. */
  async ticket(path: unknown) {
    const clean = this.clean(path), s = await this.info(clean)
    if (!s.isFile() && !s.isDirectory()) throw new Refused('That is not a normal file.')
    for (const [k, t] of this.tickets) if (t.until < Date.now()) this.tickets.delete(k)
    const id = randomBytes(32).toString('hex')
    this.tickets.set(id, { path: clean, until: Date.now() + 4 * 3600_000 })
    return { ticket: id, view: s.isFile() ? VIEW[extname(clean).toLowerCase()] ?? '' : '', size: s.size }
  }
  async send(id: string, save: boolean, req: IncomingMessage): Promise<(res: ServerResponse) => void> {
    const ticket = this.tickets.get(id)
    if (!ticket || ticket.until < Date.now()) throw new Refused('This address has run out. Open the file again.', 404)
    const real = await this.real(ticket.path), s = await this.info(real), name = basename(ticket.path) || 'server'
    const as = (file: string) => `attachment; filename*=UTF-8''${encodeURIComponent(file).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`
    if (s.isDirectory()) {
      if (real === '/') throw new Refused('Choose a folder.')
      return (res) => {
        const tar = spawn('tar', ['-C', this.root + dirname(real), '--one-file-system', '-cf', '-', '--', basename(real)], { stdio: ['ignore', 'pipe', 'ignore'] })
        res.writeHead(200, { 'Content-Type': 'application/x-tar', 'Content-Disposition': as(`${name}.tar`), 'Cache-Control': 'no-store' })
        tar.on('error', () => res.destroy()).on('close', (code) => (code && code > 1 ? res.destroy() : res.end())); tar.stdout.pipe(res, { end: false }); res.on('close', () => tar.kill())
      }
    }
    if (!s.isFile()) throw new Refused('That is not a normal file.')
    const type = VIEW[extname(name).toLowerCase()], shown = !save && type
    const [, a, b] = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? '')) ?? [], ranged = Boolean(a || b)
    const start = a ? Number(a) : ranged ? Math.max(0, s.size - Number(b)) : 0, end = a && b ? Math.min(Number(b), s.size - 1) : s.size - 1
    return (res) => {
      if (ranged && (start >= s.size || end < start)) { res.writeHead(416, { 'Content-Range': `bytes */${s.size}` }); return void res.end() }
      res.writeHead(ranged ? 206 : 200, { 'Content-Type': shown || 'application/octet-stream', 'Content-Length': s.size ? end - start + 1 : 0, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', ...(ranged && { 'Content-Range': `bytes ${start}-${end}/${s.size}` }), ...(shown ? {} : { 'Content-Disposition': as(name) }), ...(shown !== 'application/pdf' && { 'Content-Security-Policy': "default-src 'none'; media-src 'self'; img-src 'self'; style-src 'unsafe-inline'; sandbox" }) })
      if (!s.size || req.method === 'HEAD') return void res.end()
      const file = createReadStream(this.root + real, { start, end })
      file.on('error', () => res.destroy()).pipe(res); res.on('close', () => file.destroy())
    }
  }
  /** Text for the small editor. */
  async text(path: string) {
    const at = await this.inside(path), s = await stat(at).catch(() => undefined)
    if (!s?.isFile()) throw new Refused('That is not a normal file.')
    if (s.size > 1_000_000) throw new Refused('This file is too large to show here. Download it instead.', 413)
    const body = await readFile(at)
    try { if (body.includes(0)) throw 0; return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body) } catch { throw new Refused('HomeOS cannot show this kind of file. Download it instead.', 415) }
  }
}

function tool(command: string, args: string[]): Promise<void> {
  return new Promise((done, fail) => execFile(command, args, { env: { PATH: process.env.PATH, LC_ALL: 'C' }, maxBuffer: 5_000_000 }, (e, _out, err) => {
    if (!e) return done()
    fail(new Error(/No space left/.test(err) ? 'The drive is full.' : err.split('\n')[0]?.replace(/^\w+: /, '').slice(0, 300) || e.message))
  }))
}

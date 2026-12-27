import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const derive = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const same = (a: string, b: string) => timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)))
const ACCESS = 3 * 3600_000, REFRESH = 30 * 86400_000

export class Refused extends Error {
  readonly status: number
  constructor(message: string, status = 400) { super(message); this.status = status }
}
interface User { id: number; username: string; nickname: string; role: string; avatar: string }
interface Saved { user?: User; salt?: string; hash?: string; sessions: { id: string; refresh: string; until: number }[]; custom: Record<string, unknown> }

/** The one owner of this HomeOS, their sign-ins and their choices, kept in one private file. */
export class Accounts {
  private file: string
  private state: Saved = { sessions: [], custom: {} }
  private access = new Map<string, { session: string; until: number }>()
  private misses = new Map<string, { count: number; until: number }>()
  /** Whoever can read the server's log may create the account. Nobody else on the network can. */
  readonly setupCode = Array.from({ length: 8 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(32)]).join('')
  onSessionEnd: (session: string) => void = () => {}

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true })
    this.file = join(dir, 'homeos.json')
    try { this.state = JSON.parse(readFileSync(this.file, 'utf8')) }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e } // a damaged file must not reopen setup
  }
  private save() {
    writeFileSync(`${this.file}.new`, JSON.stringify(this.state), { mode: 0o600 })
    chmodSync(`${this.file}.new`, 0o600)
    renameSync(`${this.file}.new`, this.file)
  }
  get ready() { return Boolean(this.state.user) }
  get user() { return this.state.user }

  /** Five wrong tries from one address, then a minute's wait. */
  private async guarded<T>(from: string, work: () => Promise<T>): Promise<T> {
    const now = Date.now(), miss = this.misses.get(from)
    if (miss && miss.until <= now) this.misses.delete(from)
    else if (miss && miss.count >= 5) throw new Refused('Too many wrong tries. Wait a minute, then try again.', 429)
    // Counted before the slow check, so many tries at once cannot slip through.
    const entry = this.misses.get(from) ?? { count: 0, until: 0 }
    entry.count++; entry.until = now + 60_000
    this.misses.set(from, entry)
    const result = await work()
    this.misses.delete(from)
    return result
  }
  private async setPassword(password: string) {
    if (password.length < 8 || password.length > 200) throw new Refused('The password must have at least 8 characters.')
    const salt = randomBytes(16).toString('hex')
    return { salt, hash: (await derive(password, salt, 32)).toString('hex') }
  }
  private async matches(password: string) {
    const { salt, hash } = this.state
    // Spend the same time when there is nothing to compare with.
    const made = (await derive(password.slice(0, 200), salt ?? 'none', 32)).toString('hex')
    return Boolean(hash) && same(made, hash!)
  }
  private name(username: string) {
    const name = username.trim()
    if (!name || name.length > 60) throw new Refused('Choose a username of up to 60 characters.')
    return name
  }

  setUp(from: string, code: string, username: string, password: string) {
    return this.guarded(from, async () => {
      if (this.ready) throw new Refused('HomeOS is already set up.', 403)
      if (!same(code.trim().toUpperCase(), this.setupCode)) throw new Refused('That setup code is not right.', 403)
      const name = this.name(username), secret = await this.setPassword(password)
      if (this.ready) throw new Refused('HomeOS is already set up.', 403)
      Object.assign(this.state, secret, { user: { id: 1, username: name, nickname: '', role: 'admin', avatar: '' } })
      return this.open()
    })
  }
  signIn(from: string, username: string, password: string) {
    return this.guarded(from, async () => {
      const right = await this.matches(password)
      if (!right || !this.state.user || !same(username.trim(), this.state.user.username)) throw new Refused('User does not exist or password is invalid')
      return this.open()
    })
  }
  private open() {
    const refresh = randomBytes(32).toString('base64url'), id = randomBytes(8).toString('hex')
    this.state.sessions = [...this.state.sessions.filter((s) => s.until > Date.now()), { id, refresh: digest(refresh), until: Date.now() + REFRESH }].slice(-50)
    this.save()
    return { token: this.issue(id, refresh), user: this.state.user! }
  }
  private issue(session: string, refresh_token: string) {
    const access_token = randomBytes(32).toString('base64url'), until = Date.now() + ACCESS
    for (const [key, a] of this.access) if (a.until < Date.now()) this.access.delete(key)
    this.access.set(digest(access_token), { session, until })
    return { access_token, refresh_token, expires_at: Math.floor(until / 1000) }
  }
  renew(refresh: string) {
    const key = digest(refresh), session = this.state.sessions.find((s) => s.refresh === key && s.until > Date.now())
    if (!session) throw new Refused('Sign in again.', 401)
    session.until = Date.now() + REFRESH
    this.save()
    return this.issue(session.id, refresh)
  }
  /** The session a request belongs to, or undefined. */
  check(token: string | null | undefined) {
    const found = token ? this.access.get(digest(token)) : undefined
    return found && found.until > Date.now() ? found.session : undefined
  }
  end(keep: (session: string) => boolean) {
    const gone = this.state.sessions.filter((s) => !keep(s.id)).map((s) => s.id)
    this.state.sessions = this.state.sessions.filter((s) => keep(s.id))
    for (const [key, a] of this.access) if (!keep(a.session)) this.access.delete(key)
    this.save()
    gone.forEach((id) => this.onSessionEnd(id))
  }
  async changePassword(from: string, session: string, old: string, next: string) {
    await this.guarded(from, async () => { if (!(await this.matches(old))) throw new Refused('Old password is wrong') })
    Object.assign(this.state, await this.setPassword(next))
    this.end((id) => id === session)
    return this.state.user
  }
  rename(username: string) { this.state.user!.username = this.name(username); this.save(); return this.state.user }

  custom(key: string) { return Object.hasOwn(this.state.custom, key) ? this.state.custom[key] : '' }
  setCustom(key: string, value: unknown) {
    if (key === '__proto__' || (!Object.hasOwn(this.state.custom, key) && Object.keys(this.state.custom).length >= 50)) throw new Refused('That choice cannot be saved.')
    this.state.custom[key] = value; this.save(); return value
  }
  dropCustom(key: string) { delete this.state.custom[key]; this.save(); return '' }
}

import { constants, randomBytes } from 'node:crypto'
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import https from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import type { TLSSocket } from 'node:tls'
import { Refused } from './accounts.ts'

/** Another HomeOS this one may control. */
interface Peer { id: string; name: string; hosts: string[]; host: string; port: number; key: string; lastSeen: number }
/** Another HomeOS that may control this one. */
interface Controller { id: string; name: string; key: string; since: number }
interface Saved { id: string; name: string; peers: Peer[]; controllers: Controller[] }

/**
 * Both sides must hold the same 256-bit key for a connection to open at all, and each connection
 * gets fresh encryption keys. No certificates, and nothing on the network can sit in between.
 */
const LINK = { ciphers: 'ECDHE-PSK-CHACHA20-POLY1305', minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', secureOptions: constants.SSL_OP_NO_TICKET } as const
const PAIR_TIME = 10 * 60_000

export function readCode(code: string): { hosts: string[]; port: number; id: string; secret: string } {
  try {
    const [hosts, port, id, secret] = JSON.parse(Buffer.from(code.trim().replace(/^homeos-/, ''), 'base64url').toString())
    if (Array.isArray(hosts) && hosts.length && hosts.length <= 8 && hosts.every((h) => typeof h === 'string' && /^[\w.:-]{1,100}$/.test(h)) && Number.isInteger(port) && port > 0 && port < 65536 && /^[0-9a-f]{16}$/.test(id) && /^[0-9a-f]{64}$/.test(secret)) return { hosts, port, id, secret }
  } catch { /* explained below */ }
  throw new Refused('That is not a complete pairing code. Copy it again from the other device.')
}

/** What a controlling device may ask for. Accounts and further devices stay out of its reach. */
export const allowedByLink = (path: string) => /^\/v[12]\//.test(path) && !/^\/v1\/(d|devices)(\/|$)/.test(path) && (!/^\/v1\/users\//.test(path) || /^\/v1\/users\/(current\/(custom\/|image\/wallpaper$)|image$)/.test(path))

export class Devices {
  private file: string
  private state: Saved
  private code: { id: string; secret: string; until: number } | undefined
  private agents = new Map<string, https.Agent>()
  private who = new WeakMap<object, string>()
  private open = new Map<TLSSocket, string>()
  private tunnels = new Map<Duplex, { session: string; peer: string }>()
  readonly online = new Map<string, { ok: boolean; version?: string; refused?: boolean }>()
  onControllerGone: (id: string) => void = () => {}

  constructor(dir: string, name: string) {
    this.file = join(dir, 'devices.json')
    try { this.state = JSON.parse(readFileSync(this.file, 'utf8')) }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      this.state = { id: randomBytes(8).toString('hex'), name, peers: [], controllers: [] }; this.save()
    }
  }
  private save() {
    writeFileSync(`${this.file}.new`, JSON.stringify(this.state), { mode: 0o600 }); chmodSync(`${this.file}.new`, 0o600); renameSync(`${this.file}.new`, this.file)
  }
  get name() { return this.state.name }
  get peers(): readonly Peer[] { return this.state.peers }
  list() {
    return {
      self: { name: this.state.name },
      devices: this.state.peers.map(({ id, name, host, lastSeen }) => { const o = this.online.get(id); return { id, name, host, lastSeen, online: o?.ok ?? false, refused: o?.refused ?? false, version: o?.version ?? '' } }),
      controllers: this.state.controllers.map(({ id, name, since }) => ({ id, name, since })),
    }
  }
  private title(name: string) { const clean = name.trim().slice(0, 40); if (!clean) throw new Refused('Give the device a name.'); return clean }
  rename(id: string, name: string) {
    const clean = this.title(name)
    if (id === 'self') this.state.name = clean
    else this.peer(id).name = clean
    this.save()
  }
  private peer(id: string) { const peer = this.state.peers.find((p) => p.id === id); if (!peer) throw new Refused('That device is no longer paired.', 404); return peer }

  // ---- The device being controlled
  makeCode(hosts: string[], port: number) {
    this.code = { id: randomBytes(8).toString('hex'), secret: randomBytes(32).toString('hex'), until: Date.now() + PAIR_TIME }
    return { code: 'homeos-' + Buffer.from(JSON.stringify([[...new Set(hosts)].slice(0, 8), port, this.code.id, this.code.secret])).toString('base64url'), until: this.code.until }
  }
  /** Options for the server other devices connect to. */
  serverOptions(): https.ServerOptions {
    return { ...LINK, pskCallback: (socket: TLSSocket, identity: string) => {
      const key = this.code && this.code.until > Date.now() && identity === `pair:${this.code.id}` ? this.code.secret : this.state.controllers.find((c) => identity === `link:${c.id}`)?.key
      if (!key) return null
      this.who.set(socket, identity)
      return Buffer.from(key, 'hex')
    } } as https.ServerOptions
  }
  track(socket: TLSSocket) { this.open.set(socket, this.who.get(socket) ?? ''); socket.on('close', () => this.open.delete(socket)).on('error', () => socket.destroy()) }
  /** Who is at the other end. Asked again for every request, so removing a device works at once. */
  caller(socket: object): string | undefined {
    const identity = this.who.get(socket)
    if (identity?.startsWith('pair:')) return this.code && this.code.until > Date.now() && identity === `pair:${this.code.id}` ? identity : undefined
    return this.state.controllers.some((c) => identity === `link:${c.id}`) ? identity : undefined
  }
  acceptPairing(id: unknown, name: unknown) {
    if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id) || typeof name !== 'string') throw new Refused('That pairing request is not complete.')
    if (id === this.state.id) throw new Refused('This is the same device. Make the code on the other one.')
    this.code = undefined
    const key = randomBytes(32).toString('hex')
    this.state.controllers = [...this.state.controllers.filter((c) => c.id !== id), { id, name: this.title(name), key, since: Date.now() }]
    this.save()
    return { id: this.state.id, name: this.state.name, key }
  }
  removeController(id: string) {
    this.state.controllers = this.state.controllers.filter((c) => c.id !== id); this.save()
    for (const [socket, identity] of this.open) if (identity === `link:${id}`) socket.destroy()
    this.onControllerGone(id)
  }

  // ---- The device in control
  private secure(identity: string, key: string) { return { ...LINK, checkServerIdentity: () => undefined, pskCallback: () => ({ psk: Buffer.from(key, 'hex'), identity }) } as https.AgentOptions }
  private agent(name: string, identity: string, key: string) {
    const known = this.agents.get(name)
    if (known) return known
    const made = new https.Agent({ ...this.secure(identity, key), keepAlive: true, maxCachedSessions: 0 })
    this.agents.set(name, made)
    return made
  }
  private agentFor(peer: Peer) { return this.agent(peer.id, `link:${this.state.id}`, peer.key) }
  private call(host: string, port: number, identity: string, key: string, method: string, path: string, body?: unknown): Promise<any> {
    return new Promise((resolve, reject) => {
      const text = body === undefined ? '' : JSON.stringify(body)
      const req = https.request({ host, port, method, path, agent: this.agent(identity, identity, key), timeout: 6000, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) } }, (res) => {
        let all = ''
        res.setEncoding('utf8').on('data', (d) => { all += d; if (all.length > 1e6) req.destroy() }).on('error', reject).on('end', () => {
          try { const answer = JSON.parse(all); if (res.statusCode === 200) resolve(answer.data); else reject(new Refused(answer.message)) } catch { reject(new Error('Unreadable answer')) }
        })
      })
      req.on('timeout', () => req.destroy(new Error('No answer'))).on('error', reject).end(text)
    })
  }
  async pair(text: string) {
    const { hosts, port, id, secret } = readCode(text), identity = `pair:${id}`
    try {
      for (const host of hosts) {
        let made
        try { made = await this.call(host, port, identity, secret, 'POST', '/v1/link/pair', { id: this.state.id, name: this.state.name }) }
        catch (e) { if (e instanceof Refused) throw e; continue }
        const peer: Peer = { id: String(made.id), name: this.title(String(made.name)), hosts, host, port, key: String(made.key), lastSeen: Date.now() }
        if (!/^[0-9a-f]{16}$/.test(peer.id) || !/^[0-9a-f]{64}$/.test(peer.key)) throw new Refused('The other device gave an unreadable answer.')
        this.forget(peer.id)
        this.state.peers.push(peer); this.save()
        this.online.set(peer.id, { ok: true })
        return peer.id
      }
    } finally { this.agents.get(identity)?.destroy(); this.agents.delete(identity) }
    throw new Refused('The other device did not answer. Check that it is on, that this device can reach it, and that the code is less than 10 minutes old.')
  }
  private forget(id: string) {
    this.state.peers = this.state.peers.filter((p) => p.id !== id); this.online.delete(id)
    this.agents.get(id)?.destroy(); this.agents.delete(id)
    for (const [socket, t] of this.tunnels) if (t.peer === id) socket.destroy()
  }
  async unpair(id: string) {
    const peer = this.peer(id)
    // Asked nicely first, so the other side forgets the key too. If it is off, it can be removed there later.
    await this.ask(peer, 'POST', '/v1/link/leave').catch(() => {})
    this.forget(id); this.save()
  }
  private ask(peer: Peer, method: string, path: string): Promise<any> {
    return new Promise((resolve, reject) => {
      const req = https.request({ host: peer.host, port: peer.port, method, path, agent: this.agentFor(peer), timeout: 6000 }, (res) => {
        let all = ''
        res.setEncoding('utf8').on('data', (d) => { all += d }).on('error', reject).on('end', () => { try { resolve(JSON.parse(all).data) } catch (e) { reject(e) } })
      })
      req.on('timeout', () => req.destroy(new Error('No answer'))).on('error', reject).end()
    })
  }
  /** Looks at every device. One that does not answer never holds up the others. */
  async look() {
    await Promise.all(this.state.peers.map(async (peer) => {
      let refused = false
      for (const host of [peer.host, ...peer.hosts.filter((h) => h !== peer.host)]) {
        try {
          const about = await this.ask({ ...peer, host }, 'GET', '/v1/link/about')
          if (!this.state.peers.includes(peer)) return
          const moved = peer.host !== host
          peer.host = host; peer.lastSeen = Date.now()
          if (moved) this.save()
          this.online.set(peer.id, { ok: true, version: String(about?.version ?? '') })
          return
        } catch (e) { if ((e as any).code === 'EPROTO' || /PSK|handshake|alert/i.test(String((e as Error).message))) refused = true }
      }
      if (this.state.peers.includes(peer)) this.online.set(peer.id, { ok: false, refused })
    }))
  }

  /** Passes one request on, as it is, except that the sign-in for this device stays here. */
  forward(id: string, path: string, req: IncomingMessage, res: ServerResponse) {
    const peer = this.peer(id), headers: Record<string, string> = {}
    for (const name of ['content-type', 'content-length', 'accept', 'range']) { const v = req.headers[name]; if (typeof v === 'string') headers[name] = v }
    const fail = () => { if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: 502, message: `${peer.name} is not answering.` })) } else res.destroy() }
    const out = https.request({ host: peer.host, port: peer.port, method: req.method, path, agent: this.agentFor(peer), headers, timeout: 130_000 }, (answer) => {
      const status = answer.statusCode === 401 ? 502 : answer.statusCode ?? 502 // a 401 would sign the person out here
      const keep: Record<string, string> = {}
      for (const name of ['content-type', 'content-length', 'cache-control', 'content-security-policy', 'content-disposition', 'content-range', 'accept-ranges']) { const v = answer.headers[name]; if (typeof v === 'string') keep[name] = v }
      res.writeHead(status, keep); answer.on('error', () => res.destroy()).pipe(res)
    })
    out.on('timeout', () => out.destroy(new Error('No answer'))).on('error', fail)
    res.on('close', () => { if (!res.writableFinished) out.destroy() })
    req.pipe(out)
  }
  /** The same for a live connection. */
  forwardLive(id: string, path: string, session: string, req: IncomingMessage, socket: Duplex, head: Buffer) {
    const peer = this.peer(id), headers: Record<string, string> = { Connection: 'Upgrade', Upgrade: 'websocket' }
    for (const name of ['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-extensions']) { const v = req.headers[name]; if (typeof v === 'string') headers[name] = v }
    const out = https.request({ host: peer.host, port: peer.port, path, agent: false, headers, ...this.secure(`link:${this.state.id}`, peer.key) } as https.RequestOptions)
    const refuse = () => socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n')
    out.on('response', (r) => { r.resume(); refuse() }).on('error', refuse).on('upgrade', (answer, far, first) => {
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(answer.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`)
      if (first.length) socket.write(first)
      if (head.length) far.write(head)
      this.tunnels.set(socket, { session, peer: id })
      const end = () => { this.tunnels.delete(socket); socket.destroy(); far.destroy() }
      far.on('error', end).on('close', end); socket.on('error', end).on('close', end)
      far.pipe(socket); socket.pipe(far)
    })
    out.end()
  }
  endSession(session: string) { for (const [socket, t] of this.tunnels) if (t.session === session) socket.destroy() }
  close() { for (const s of this.open.keys()) s.destroy(); for (const s of this.tunnels.keys()) s.destroy(); for (const a of this.agents.values()) a.destroy() }
}

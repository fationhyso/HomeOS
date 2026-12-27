import { randomBytes } from 'node:crypto'
import type { Duplex } from 'node:stream'
import { Client } from 'ssh2'
import type { RawData, WebSocket } from 'ws'
import { docker, dockerAttach } from './docker.ts'
import { Refused } from './accounts.ts'

export interface Size { cols: number; rows: number }
export function sizeFrom(query: URLSearchParams): Size {
  const of = (key: string, normal: number) => Math.min(500, Math.max(1, Math.floor(Number(query.get(key))) || normal))
  return { cols: of('cols', 80), rows: of('rows', 24) }
}
export function asResize(text: string): Size | undefined {
  if (!text.startsWith('{"type":"resize"')) return undefined
  try { const { cols, rows } = JSON.parse(text); return sizeFrom(new URLSearchParams({ cols, rows })) } catch { return undefined }
}

function join(ws: WebSocket, shell: Duplex, resize: (size: Size) => void, close: () => void) {
  shell.on('data', (data: Buffer) => { ws.send(data); if (ws.bufferedAmount > 1e6) { shell.pause(); setTimeout(() => shell.resume(), 50) } })
  shell.on('error', () => ws.close(1011)).on('end', () => ws.close(1000)).on('close', () => ws.close(1000))
  ws.on('message', (data: RawData) => { const text = data.toString(), size = asResize(text); if (size) resize(size); else shell.write(text) })
  ws.on('close', close).on('error', close)
}

/** A shell inside one part of an app. */
export async function appShell(ws: WebSocket, id: string, size: Size) {
  const { Id } = await docker('POST', `/containers/${id}/exec`, {
    AttachStdin: true, AttachStdout: true, AttachStderr: true, Tty: true, Env: ['TERM=xterm-256color'], ConsoleSize: [size.rows, size.cols],
    Cmd: ['/bin/sh', '-c', 'if command -v bash >/dev/null 2>&1; then exec bash; else exec sh; fi'],
  })
  const shell = await dockerAttach(`/exec/${Id}/start`, { Detach: false, Tty: true, ConsoleSize: [size.rows, size.cols] })
  // Docker leaves the shell running when the connection drops, so end it by closing its input the way a person would.
  join(ws, shell, ({ cols, rows }) => { docker('POST', `/exec/${Id}/resize?h=${rows}&w=${cols}`).catch(() => {}) }, () => { if (shell.writable) shell.write('\x03\x04'); setTimeout(() => shell.destroy(), 500) })
}

const waiting = new Map<string, { client: Client; session: string; timer: NodeJS.Timeout }>()
/** Signs in to the server over SSH. The password goes no further: the page gets a ticket that works once, for a minute. */
export function hostSignIn(session: string, username: string, password: string, port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const client = new Client()
    const refuse = () => reject(new Refused('Check the username, password and port, and that the server accepts SSH sign-ins with a password.'))
    client.on('error', refuse).on('ready', () => {
      const ticket = randomBytes(24).toString('base64url')
      waiting.set(ticket, { client, session, timer: setTimeout(() => { waiting.delete(ticket); client.end() }, 60_000) })
      resolve(ticket)
    })
    client.on('keyboard-interactive', (_name, _text, _lang, prompts, answer) => answer(prompts.map(() => password)))
    client.connect({ host: process.env.HOST_ADDRESS ?? '127.0.0.1', port, username, password, tryKeyboard: true, readyTimeout: 15_000, keepaliveInterval: 30_000 })
  })
}
export async function hostShell(ws: WebSocket, ticket: string, session: string, size: Size) {
  const found = waiting.get(ticket)
  if (!found || found.session !== session) return ws.close(4403)
  waiting.delete(ticket); clearTimeout(found.timer)
  const { client } = found
  client.on('close', () => ws.close(1000))
  client.shell({ ...size, term: 'xterm-256color' }, (error, shell) => {
    if (error) { client.end(); return ws.close(1011) }
    join(ws, shell, ({ cols, rows }) => shell.setWindow(rows, cols, 0, 0), () => client.end())
    if (ws.readyState !== ws.OPEN) client.end()
  })
}

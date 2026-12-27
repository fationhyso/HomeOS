import http from 'node:http'
import type { Duplex } from 'node:stream'

export const socketPath = process.env.DOCKER_SOCKET ?? '/var/run/docker.sock'

export class DockerError extends Error {
  readonly status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

/** One request to Docker. Returns the raw answer. */
export function dockerRaw(method: string, path: string, body?: unknown, timeout = 30_000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : JSON.stringify(body)
    const req = http.request({ socketPath, method, path, timeout, headers: text ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) } : {} }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c)).on('error', reject).on('end', () => {
        const all = Buffer.concat(chunks), status = res.statusCode ?? 0
        if (status < 400) return resolve(all) // 304 means it already was in that state
        let message = all.toString()
        try { message = JSON.parse(message).message ?? message } catch { /* plain text */ }
        reject(new DockerError(message, status))
      })
    })
    req.on('timeout', () => req.destroy(new Error('Docker did not answer in time.'))).on('error', reject).end(text)
  })
}
export async function docker<T = any>(method: string, path: string, body?: unknown, timeout?: number): Promise<T> {
  const text = (await dockerRaw(method, path, body, timeout)).toString()
  return (text ? JSON.parse(text) : undefined) as T
}

/** Starts a prepared command and hands back its live connection. */
export function dockerAttach(path: string, body: unknown): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const text = JSON.stringify(body)
    const req = http.request({ socketPath, method: 'POST', path, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), Connection: 'Upgrade', Upgrade: 'tcp' } })
    req.on('upgrade', (_res, socket, head) => { if (head.length) socket.unshift(head); resolve(socket) })
    req.on('response', (res) => { res.resume(); reject(new DockerError('Docker refused the terminal.', res.statusCode ?? 0)) })
    req.on('error', reject).end(text)
  })
}

/** Without a terminal, Docker puts an 8-byte header before each piece of output. */
export function unframe(raw: Buffer): string {
  const parts: Buffer[] = []
  for (let at = 0; at + 8 <= raw.length;) {
    const size = raw.readUInt32BE(at + 4)
    parts.push(raw.subarray(at + 8, at + 8 + size)); at += 8 + size
  }
  return Buffer.concat(parts).toString()
}

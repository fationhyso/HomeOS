import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export interface Sample { cpu: number; mem: number; disk: number; temp: number | null; up: number; down: number }
export interface AppSample { name: string; cpu: number; mem: number }
export interface Rule { on: boolean; limit: number; minutes: number }
export type Metric = 'cpu' | 'mem' | 'disk' | 'temp'
export interface Rules { cpu: Rule; mem: Rule; disk: Rule; temp: Rule; offline: Rule; send: string }

const METRICS: Record<Metric, [string, string]> = { cpu: ['Processor use', '%'], mem: ['Memory use', '%'], disk: ['Storage use', '%'], temp: ['Temperature', '°C'] }
const NORMAL: Rules = { cpu: { on: true, limit: 90, minutes: 10 }, mem: { on: true, limit: 90, minutes: 10 }, disk: { on: true, limit: 90, minutes: 1 }, temp: { on: true, limit: 80, minutes: 5 }, offline: { on: true, limit: 0, minutes: 3 }, send: '' }

/** How far back each choice looks, which readings it uses, and how much time one point stands for. */
export const RANGES: Record<string, { span: number; step: number; bucket: number }> = {
  '1h': { span: 3600, step: 60, bucket: 60 }, '12h': { span: 43200, step: 60, bucket: 300 }, '24h': { span: 86400, step: 600, bucket: 600 },
  '1w': { span: 604800, step: 600, bucket: 3600 }, '30d': { span: 2592000, step: 600, bucket: 21600 },
}

export function readRules(saved: any): Rules {
  const number = (v: unknown, normal: number, low: number, high: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(high, Math.max(low, v)) : normal)
  const rule = (key: Exclude<keyof Rules, 'send'>): Rule => { const r = saved?.[key], n = NORMAL[key]; return { on: typeof r?.on === 'boolean' ? r.on : n.on, limit: number(r?.limit, n.limit, 0, 150), minutes: Math.round(number(r?.minutes, n.minutes, 1, 60)) } }
  const send = typeof saved?.send === 'string' && /^https?:\/\/[^\s]+$/.test(saved.send) ? saved.send : ''
  return { cpu: rule('cpu'), mem: rule('mem'), disk: rule('disk'), temp: rule('temp'), offline: rule('offline'), send }
}

/** Keeps a reading a minute for a day, and ten-minute averages for a month. */
export class Monitor {
  private db: DatabaseSync
  onAlert: (text: string, over: boolean) => void = () => {}
  constructor(dir: string) {
    mkdirSync(dir, { recursive: true })
    this.db = new DatabaseSync(dir === ':memory:' ? dir : join(dir, 'history.db'))
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS samples(step INTEGER, t INTEGER, cpu REAL, mem REAL, disk REAL, temp REAL, up REAL, down REAL, PRIMARY KEY(step, t)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS apps(step INTEGER, t INTEGER, name TEXT, cpu REAL, mem REAL, PRIMARY KEY(step, t, name)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS alerts(id INTEGER PRIMARY KEY, kind TEXT, text TEXT, began INTEGER, ended INTEGER);`)
  }
  close() { this.db.close() }

  add(now: number, s: Sample, apps: AppSample[]) {
    const t = Math.floor(now / 60) * 60
    this.db.exec('BEGIN')
    try {
      this.db.prepare('INSERT OR REPLACE INTO samples VALUES(60,?,?,?,?,?,?,?)').run(t, s.cpu, s.mem, s.disk, s.temp, s.up, s.down)
      const one = this.db.prepare('INSERT OR REPLACE INTO apps VALUES(60,?,?,?,?)')
      for (const a of apps) one.run(t, a.name, a.cpu, a.mem)
      // The last two finished blocks, so a restart in between loses nothing.
      const end = Math.floor(t / 600) * 600, from = end - 1200
      this.db.prepare('INSERT OR REPLACE INTO samples SELECT 600, t/600*600, avg(cpu), avg(mem), avg(disk), avg(temp), avg(up), avg(down) FROM samples WHERE step=60 AND t>=? AND t<? GROUP BY t/600').run(from, end)
      this.db.prepare('INSERT OR REPLACE INTO apps SELECT 600, t/600*600, name, avg(cpu), avg(mem) FROM apps WHERE step=60 AND t>=? AND t<? GROUP BY t/600, name').run(from, end)
      for (const table of ['samples', 'apps']) this.db.prepare(`DELETE FROM ${table} WHERE (step=60 AND t<?) OR (step=600 AND t<?)`).run(t - 90_000, t - 2_700_000)
      this.db.prepare('DELETE FROM alerts WHERE ended IS NOT NULL AND ended<?').run(t - 2_592_000)
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }

  history(range: string, now: number) {
    const { span, step, bucket } = RANGES[range] ?? RANGES['1h']!, from = Math.floor((now - span) / bucket) * bucket
    const points = this.db.prepare('SELECT t/?*? AS t, avg(cpu) cpu, avg(mem) mem, avg(disk) disk, avg(temp) temp, avg(up) up, avg(down) down FROM samples WHERE step=? AND t>=? GROUP BY 1 ORDER BY 1').all(bucket, bucket, step, from)
    const apps = this.db.prepare('SELECT name, avg(cpu) cpu, avg(mem) mem, max(cpu) cpuTop, max(mem) memTop FROM apps WHERE step=? AND t>=? GROUP BY name ORDER BY avg(cpu) DESC, name').all(step, from)
    return { from, to: Math.floor(now), bucket, points, apps }
  }

  check(now: number, rules: Rules) {
    for (const key of Object.keys(METRICS) as Metric[]) {
      const rule = rules[key], [name, unit] = METRICS[key]
      if (!rule.on) { this.settle(key, now); continue }
      const { n, value } = this.db.prepare(`SELECT count(${key}) n, avg(${key}) value FROM samples WHERE step=60 AND t>?`).get(Math.floor(now / 60) * 60 - rule.minutes * 60) as { n: number; value: number | null }
      if (value === null || n < Math.ceil(rule.minutes * 0.8)) continue // too little to judge by
      if (value > rule.limit) this.raise(key, `${name} is at ${Math.round(value)}${unit} (limit ${rule.limit}${unit})`, now)
      else this.settle(key, now)
    }
  }
  raise(kind: string, text: string, now: number) {
    if (this.db.prepare('SELECT 1 FROM alerts WHERE kind=? AND ended IS NULL').get(kind)) return
    this.db.prepare('INSERT INTO alerts(kind, text, began) VALUES(?,?,?)').run(kind, text, Math.floor(now))
    this.onAlert(text, false)
  }
  settle(kind: string, now: number) {
    const open = this.db.prepare('SELECT id, text FROM alerts WHERE kind=? AND ended IS NULL').get(kind) as { id: number; text: string } | undefined
    if (!open) return
    this.db.prepare('UPDATE alerts SET ended=? WHERE id=?').run(Math.floor(now), open.id)
    this.onAlert(open.text, true)
  }
  alerts() { return this.db.prepare('SELECT id, kind, text, began, ended FROM alerts ORDER BY ended IS NOT NULL, began DESC LIMIT 50').all() }
}

/** Sends one message to an ntfy address, or anything else that takes plain text. */
export async function sendMessage(url: string, title: string, text: string) {
  const response = await fetch(url, { method: 'POST', body: text, headers: { Title: title.replace(/[^\x20-\x7e]/g, '?') }, signal: AbortSignal.timeout(10_000), redirect: 'error' })
  await response.body?.cancel()
  if (!response.ok) throw new Error(`The address answered with ${response.status}.`)
}

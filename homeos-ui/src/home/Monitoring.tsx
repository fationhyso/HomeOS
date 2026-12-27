import { useCallback, useEffect, useState } from 'react'
import { api, listen, onReconnect, read } from '../api/engine'
import { t } from '../i18n'
import { Icon } from '../ui/Icon'
import { toast } from '../ui/toast'
import type { App } from './apps'
import { Chart } from './Chart'
import type { Point } from './chartMath'
import { DriveMonitoring } from './DriveHealth'
import { size } from './Widgets'

const RANGES = [['1h', '1 hour'], ['12h', '12 hours'], ['24h', '24 hours'], ['1w', '1 week'], ['30d', '30 days']] as const
type Range = (typeof RANGES)[number][0]
interface Rule { on: boolean; limit: number; minutes: number }
interface Rules { cpu: Rule; mem: Rule; disk: Rule; temp: Rule; drivetemp?: Rule; health?: Rule; offline: Rule; send: string }
export interface Alert { id: number; text: string; began: number; ended: number | null }
interface History { from: number; to: number; bucket: number; points: Point[]; apps: { name: string; cpu: number; mem: number; cpuTop: number; memTop: number }[] }

const BLUE = '#3987e5', ORANGE = '#d95926'
const percent = (v: number) => `${Math.round(v)}%`, degrees = (v: number) => `${Math.round(v)}°C`, rate = (v: number) => `${size(v)}/s`

export function ago(seconds: number) {
  const s = Math.max(0, Date.now() / 1000 - seconds)
  const [n, unit] = s < 90 ? [1, 'minute'] : s < 5400 ? [Math.round(s / 60), 'minute'] : s < 129_600 ? [Math.round(s / 3600), 'hour'] : [Math.round(s / 86400), 'day']
  return new Intl.RelativeTimeFormat(document.documentElement.lang || 'en', { numeric: 'always' }).format(-(n as number), unit as Intl.RelativeTimeFormatUnit)
}

export function useAlerts() {
  const [alerts, setAlerts] = useState<Alert[]>([]), [closed, setClosed] = useState<ReadonlySet<number>>(new Set())
  useEffect(() => {
    const load = () => void read('/v1/monitoring/alerts').then((d) => { if (Array.isArray(d?.alerts)) setAlerts(d.alerts) }).catch(() => {})
    load()
    const stops = [listen('homeos:alert', load), onReconnect(load)]
    return () => stops.forEach((s) => s())
  }, [])
  return { open: alerts.filter((a) => a.ended === null && !closed.has(a.id)), close: (id: number) => setClosed((c) => new Set(c).add(id)) }
}
export function AlertCards({ state, onOpen }: { state: ReturnType<typeof useAlerts>; onOpen: (from: Element) => void }) {
  if (!state.open.length) return null
  return <div className="cards">{state.open.map((a) => <section key={a.id} className="card glass alert" role="alert" aria-label="Alert"><span className="alert-mark"><Icon name="warning" /></span><div><h3>{a.text}</h3><p>Started {ago(a.began)}</p><button className="pill" onClick={(e) => onOpen(e.currentTarget)}>Open monitoring</button></div><button className="round" aria-label={t('Close')} onClick={() => state.close(a.id)}><Icon name="close" /></button></section>)}</div>
}

export function MonitoringPanel({ apps }: { apps: App[] }) {
  const [range, setRange] = useState<Range>('1h'), [data, setData] = useState<History & { range: Range }>(), [failed, setFailed] = useState(false), [table, setTable] = useState(false)
  const [alerts, setAlerts] = useState<Alert[]>([]), [rules, setRules] = useState<Rules>(), [editing, setEditing] = useState(false)
  const loadAlerts = useCallback(() => void read('/v1/monitoring/alerts').then((d) => { setAlerts(d?.alerts ?? []); setRules(d?.rules) }).catch(() => {}), [])
  useEffect(() => { loadAlerts(); return listen('homeos:alert', loadAlerts) }, [loadAlerts])
  useEffect(() => {
    let on = true
    const load = () => void read(`/v1/monitoring/history?range=${range}`).then((d) => { if (on) { setData({ ...d, range }); setFailed(false) } }).catch(() => { if (on) setFailed(true) })
    load()
    const timer = setInterval(load, 30_000)
    return () => { on = false; clearInterval(timer) }
  }, [range])
  const lang = document.documentElement.lang || 'en', span = data ? data.to - data.from : 0
  const time = (at: number, full?: boolean) => new Intl.DateTimeFormat(lang, full ? { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : span > 100_000 ? { day: 'numeric', month: 'short' } : span > 80_000 ? { weekday: 'short', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' }).format(at * 1000)
  const titleOf = (name: string) => apps.find((a) => a.name === name)
  const limit = (r?: Rule) => (r?.on ? r.limit : undefined)
  const shared = data && { points: data.points, from: data.from, to: data.to, bucket: data.bucket, time }
  return <div className="monitoring">
    <div className="chips" role="group" aria-label="Time range">{RANGES.map(([k, name]) => <button key={k} aria-pressed={range === k} onClick={() => setRange(k)}>{name}</button>)}</div>
    {failed && <p role="alert" className="error">The history cannot be read right now. HomeOS keeps trying.</p>}
    {shared && <div className="charts" style={{ opacity: data.range === range ? 1 : 0.5 }}>
      <Chart {...shared} title={t('CPU')} series={[{ key: 'cpu', name: t('CPU'), color: BLUE }]} show={percent} max={100} limit={limit(rules?.cpu)} />
      <Chart {...shared} title={t('RAM')} series={[{ key: 'mem', name: t('RAM'), color: BLUE }]} show={percent} max={100} limit={limit(rules?.mem)} />
      <Chart {...shared} title="Temperature" series={[{ key: 'temp', name: 'Temperature', color: BLUE }]} show={degrees} max={100} limit={limit(rules?.temp)} />
      <Chart {...shared} title={t('Storage')} series={[{ key: 'disk', name: t('Storage'), color: BLUE }]} show={percent} max={100} limit={limit(rules?.disk)} />
      <Chart {...shared} wide title={t('Network Status')} series={[{ key: 'down', name: t('Down'), color: BLUE }, { key: 'up', name: t('Up'), color: ORANGE }]} show={rate} />
    </div>}
    {data && <button className="value" aria-expanded={table} onClick={() => setTable(!table)}>{table ? 'Hide the numbers' : 'Show the numbers as a table'}</button>}
    {data && table && <div className="numbers" tabIndex={0} role="region" aria-label="Readings"><table><thead><tr>{['Time', t('CPU'), t('RAM'), 'Temperature', t('Storage'), t('Down'), t('Up')].map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{[...data.points].reverse().map((p) => <tr key={p.t}><th>{time(p.t, true)}</th>{([['cpu', percent], ['mem', percent], ['temp', degrees], ['disk', percent], ['down', rate], ['up', rate]] as const).map(([k, f]) => <td key={k}>{typeof p[k] === 'number' ? f(p[k]!) : '–'}</td>)}</tr>)}</tbody></table></div>}
    <DriveMonitoring range={range} time={time} limits={{ disk: limit(rules?.disk), heat: limit(rules?.drivetemp) }} />
    {data && data.apps.length > 0 && <section><h3>{t('Apps')}</h3><div className="numbers"><table><thead><tr><th>Name</th><th>{t('CPU')}, average</th><th>{t('CPU')}, highest</th><th>{t('RAM')}, average</th><th>{t('RAM')}, highest</th></tr></thead>
      <tbody>{data.apps.map((a) => <tr key={a.name}><th>{titleOf(a.name)?.title ?? a.name}</th><td>{a.cpu.toFixed(1)}%</td><td>{a.cpuTop.toFixed(1)}%</td><td>{size(a.mem)}</td><td>{size(a.memTop)}</td></tr>)}</tbody></table></div></section>}
    <section><div className="apps-head"><h3>Alerts</h3>{rules && !editing && <button className="value" onClick={() => setEditing(true)}>Change alerts</button>}</div>
      {editing && rules && <RulesForm rules={rules} onDone={(r) => { if (r) setRules(r); setEditing(false); loadAlerts() }} />}
      {alerts.map((a) => <div className="setting" key={a.id}><span>{a.text}<small>{a.ended === null ? `Still going on, started ${ago(a.began)}` : `${time(a.began, true)}, over ${ago(a.ended)}`}</small></span><span className={a.ended === null ? 'bad' : 'good'}>{a.ended === null ? 'Active' : 'Over'}</span></div>)}
      {!alerts.length && <p className="quiet">Nothing has needed your attention.</p>}
    </section>
  </div>
}

const NAMES = [['cpu', 'CPU above', '%'], ['mem', 'Memory above', '%'], ['disk', 'Storage above', '%'], ['temp', 'Temperature above', '°C'], ['drivetemp', 'Drive temperature above', '°C'], ['health', 'A drive is wearing out or failing', ''], ['offline', 'A paired device is offline', '']] as const
function RulesForm({ rules, onDone }: { rules: Rules; onDone: (saved?: Rules) => void }) {
  const [now, setNow] = useState(rules), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const change = (key: (typeof NAMES)[number][0], part: Partial<Rule>) => setNow({ ...now, [key]: { ...now[key], ...part } as Rule })
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(''); try { await work() } catch (e) { setError((e as Error).message) } finally { setBusy(false) } }
  return <form className="inline rules" onSubmit={(e) => { e.preventDefault(); void run(async () => onDone((await api.put('/v1/monitoring/rules', now)).data)) }}>
    {NAMES.flatMap(([key, name, unit]) => { const rule = now[key]; return rule ? [{ key, name, unit, rule }] : [] }).map(({ key, name, unit, rule }) => <div className="rule" key={key}><label><input type="checkbox" className="switch" role="switch" checked={rule.on} onChange={(e) => change(key, { on: e.target.checked })} /> {name}</label>
      <span>{unit && <label><input type="number" aria-label={`${name} (${unit})`} min={1} max={150} required disabled={!rule.on} value={rule.limit} onChange={(e) => change(key, { limit: e.target.valueAsNumber })} /> {unit}</label>}
        {key !== 'health' && <label>for <input type="number" aria-label={`${name}: minutes`} min={1} max={60} required disabled={!rule.on} value={rule.minutes} onChange={(e) => change(key, { minutes: e.target.valueAsNumber })} /> min</label>}</span></div>)}
    <label className="field">Also send alerts to (optional)<input type="url" placeholder="https://ntfy.sh/your-secret-topic" value={now.send} onChange={(e) => setNow({ ...now, send: e.target.value.trim() })} /></label>
    <small>Works with the free ntfy app for phones. Anyone who knows the address can read the alerts, so pick a name nobody can guess.</small>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="actions">{now.send && <button type="button" className="value" disabled={busy} onClick={() => void run(async () => { await api.post('/v1/monitoring/test', { send: now.send }); toast('A test message was sent.') })}>Send a test</button>}<button type="button" className="pill quiet-pill" onClick={() => onDone()}>{t('Cancel')}</button><button className="pill" disabled={busy}>{t('Save')}</button></div>
  </form>
}

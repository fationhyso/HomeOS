import { useCallback, useEffect, useState } from 'react'
import { api, read } from '../api/engine'
import { Icon } from '../ui/Icon'
import { Chart } from './Chart'
import { niceTop, type Point } from './chartMath'
import { ago } from './Monitoring'
import { size } from './Widgets'

interface Health { state: 'good' | 'worn' | 'failing' | 'unknown'; text: string; facts: [string, string][]; readings: [string, string][]; checked: number }
interface Drive { id: string; device: string; name: string; kind: string; size: number; system: boolean; parts: { mount: string; size: number; used: number }[]; health: Health | null; points: Point[] }
interface Report { from: number; to: number; bucket: number; drives: Drive[] }

const BLUE = '#3987e5', ORANGE = '#d95926'
const percent = (v: number) => `${v > 0 && v < 10 ? v.toFixed(1) : Math.round(v)}%`, degrees = (v: number) => `${Math.round(v)}°C`, rate = (v: number) => `${size(v)}/s`
const wait = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`)
const STATES = { good: ['good', 'check', 'Healthy'], worn: ['warn', 'warning', 'Wearing out'], failing: ['bad', 'warning', 'Failing'], unknown: ['quiet-ink', 'drive', 'Health unknown'] } as const

/** Speed, activity, space, heat and the health report of every drive in the server. */
export function DriveMonitoring({ range, time, limits }: { range: string; time: (at: number, full?: boolean) => string; limits: { disk?: number; heat?: number } }) {
  const [data, setData] = useState<Report & { range: string }>(), [failed, setFailed] = useState(false), [busy, setBusy] = useState(false), [open, setOpen] = useState<Record<string, boolean>>({})
  const load = useCallback(async () => { try { setData({ ...(await read(`/v1/monitoring/drives?range=${range}`)), range }); setFailed(false) } catch { setFailed(true) } }, [range])
  useEffect(() => { void load(); const timer = setInterval(load, 30_000); return () => clearInterval(timer) }, [load])
  async function check() { setBusy(true); try { await api.post('/v1/monitoring/drives/check', {}); await load() } catch { setFailed(true) } finally { setBusy(false) } }
  return <section aria-label="Drives"><div className="apps-head"><h3>Drives</h3><button className="value" disabled={busy} onClick={() => void check()}>{busy ? 'Checking…' : 'Check health now'}</button></div>
    {failed && <p role="alert" className="error">The drives cannot be read right now.</p>}
    {data && !data.drives.length && <p className="quiet">No drives were found.</p>}
    {data?.drives.map((d) => {
      const [tone, icon, word] = STATES[d.health?.state ?? 'unknown'], shown = open[d.id] ?? data.drives.length === 1, last = d.points.at(-1)
      const shared = { points: d.points, from: data.from, to: data.to, bucket: data.bucket, time }, has = (key: string) => d.points.some((p) => typeof p[key] === 'number')
      return <div className="drive-card" key={d.id} role="group" aria-label={d.name}>
        <button className="drive-head" aria-expanded={shown} onClick={() => setOpen({ ...open, [d.id]: !shown })}><span className="drive-icon"><Icon name="drive" /></span>
          <span><b>{d.name}</b><small>{[d.kind !== d.name && d.kind, size(d.size), last && typeof last.temp === 'number' && degrees(last.temp), d.system && 'the server runs from it'].filter(Boolean).join(', ')}</small></span>
          <span className={`badge ${tone}`}><Icon name={icon} />{word}</span></button>
        {shown && <div className="drive-body" style={{ opacity: data.range === range ? 1 : 0.5 }}>
          <p className="quiet small">{d.health ? `${d.health.text}. Checked ${ago(d.health.checked)}.` : 'The health report has not arrived yet. A sleeping drive is not woken for it.'}</p>
          {d.parts.map((p) => <div className="space" key={p.mount}><span>{p.mount}</span><small>{size(p.used)} of {size(p.size)} used</small><div className="bar" role="meter" aria-label={`Space used at ${p.mount}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((p.used / p.size) * 100)}><i style={{ width: `${(p.used / p.size) * 100}%` }} /></div></div>)}
          {d.health && d.health.facts.length > 0 && <dl className="facts">{d.health.facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
          <div className="charts">
            <Chart {...shared} wide title="Speed" series={[{ key: 'read', name: 'Reading', color: BLUE }, { key: 'write', name: 'Writing', color: ORANGE }]} show={rate} />
            <Chart {...shared} title="Busy" series={[{ key: 'busy', name: 'Busy', color: BLUE }]} show={percent} max={100} />
            <Chart {...shared} title="Response time" series={[{ key: 'rwait', name: 'Reading', color: BLUE }, { key: 'wwait', name: 'Writing', color: ORANGE }]} show={wait} scale={niceTop} />
            {has('used') && <Chart {...shared} title={d.parts.length > 1 ? 'Space used, fullest part' : 'Space used'} series={[{ key: 'used', name: 'Space used', color: BLUE }]} show={percent} max={100} limit={limits.disk} />}
            {has('temp') && <Chart {...shared} title="Drive temperature" series={[{ key: 'temp', name: 'Drive temperature', color: BLUE }]} show={degrees} max={100} limit={limits.heat} />}
          </div>
          {d.health && d.health.readings.length > 0 && <details className="about"><summary>Everything the drive reports</summary><div className="numbers" tabIndex={0} role="region" aria-label={`Health readings of ${d.name}`}><table><thead><tr><th>Reading</th><th>Value</th></tr></thead><tbody>{d.health.readings.map(([k, v], i) => <tr key={i}><th>{k}</th><td>{v}</td></tr>)}</tbody></table></div></details>}
        </div>}
      </div>
    })}
  </section>
}

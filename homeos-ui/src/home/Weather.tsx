import { useCallback, useEffect, useState } from 'react'
import { api, read } from '../api/engine'
import { t } from '../i18n'
import { cityOfZone, sky, type Sky } from './weatherCodes'

interface Place { name: string; area: string; lat: number; lon: number }
interface Report { place: Place | null; unit?: 'c' | 'f'; now?: { temp: number; code: number; day: boolean } | null; days?: { date: string; code: number; max: number; min: number; rain: number | null }[] }

const CLOUD = 'M14 35a8 8 0 0 1 .6-16A11 11 0 0 1 35.500 21.500 7 7 0 0 1 35 35z'
export function SkyIcon({ kind, day = true }: { kind: Sky; day?: boolean }) {
  const light = day ? <><circle cx="24" cy="24" r="9" fill="#ffc94d" /><path d="M24 5v5M24 38v5M5 24h5M38 24h5M10.600 10.600l3.500 3.500M33.900 33.900l3.500 3.500M10.600 37.400l3.500-3.500M33.900 14.100l3.500-3.500" stroke="#ffc94d" strokeWidth="3" strokeLinecap="round" /></> : <path d="M33.500 29A14 14 0 0 1 19 11a14 14 0 1 0 14.500 18z" fill="#dfe6ff" />
  const cloud = (color: string, y = 0) => <path d={CLOUD} fill={color} transform={`translate(0 ${y})`} />
  return <svg className="sky" viewBox="0 0 48 48" aria-hidden="true">
    {kind === 'clear' && light}
    {kind === 'partly' && <><g transform="translate(13 -3) scale(.72)">{light}</g>{cloud('#f1f4fa', 4)}</>}
    {kind === 'cloudy' && <><g transform="translate(9 -5) scale(.85)">{cloud('#aab4c6')}</g>{cloud('#f1f4fa', 3)}</>}
    {kind === 'fog' && <>{cloud('#d5dbe6', -5)}<path d="M9 36h30M14 42h20" stroke="#d5dbe6" strokeWidth="3" strokeLinecap="round" /></>}
    {kind === 'rain' && <>{cloud('#d5dbe6', -5)}<path d="m17 35-2 6M25 35l-2 6M33 35l-2 6" stroke="#6cb4ff" strokeWidth="3" strokeLinecap="round" /></>}
    {kind === 'snow' && <>{cloud('#e6ebf4', -5)}<g fill="#fff"><circle cx="16" cy="36" r="2" /><circle cx="24" cy="40" r="2" /><circle cx="32" cy="36" r="2" /></g></>}
    {kind === 'storm' && <>{cloud('#aab4c6', -5)}<path d="m26 28-7 9h5l-2 7 8-10h-5l3-6z" fill="#ffc94d" /></>}
  </svg>
}

export function useWeather() {
  const [report, setReport] = useState<Report>()
  const reload = useCallback(() => read('/v1/weather').then((r) => { if (r && 'place' in r) setReport(r) }).catch(() => {}), [])
  useEffect(() => { void reload(); const timer = setInterval(reload, 10 * 60_000); return () => clearInterval(timer) }, [reload])
  return { report, setReport }
}
export type WeatherState = ReturnType<typeof useWeather>
const degrees = (n: number) => `${Math.round(n)}°`

/** Next to the clock. Until a place is chosen it is a quiet way to choose one. */
export function WeatherButton({ state: { report }, onOpen }: { state: WeatherState; onOpen: (from: Element) => void }) {
  if (!report) return null
  const { place, now } = report, s = now ? sky(now.code) : undefined
  if (place && !s) return <button className="weather" aria-label={`Weather for ${place.name} is not available right now`} onClick={(e) => onOpen(e.currentTarget)}><span className="weather-off"><SkyIcon kind="cloudy" /></span>–</button>
  if (!place) return <button className="weather" aria-label="Set up the weather" title="Set up the weather" onClick={(e) => onOpen(e.currentTarget)}><span className="weather-off"><SkyIcon kind="partly" /></span></button>
  return <button className="weather" title={`${s!.name} in ${place.name}`} aria-label={`${s!.name}, ${degrees(now!.temp)} in ${place.name}`} onClick={(e) => onOpen(e.currentTarget)}><SkyIcon kind={s!.sky} day={now!.day} />{degrees(now!.temp)}</button>
}

export function WeatherPanel({ state: { report, setReport } }: { state: WeatherState }) {
  const place = report?.place, unit = report?.unit ?? 'c'
  const [choosing, setChoosing] = useState(!place), [found, setFound] = useState<Place[]>(), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(''); try { await work() } catch (e) { setError((e as Error).message) } finally { setBusy(false) } }
  const choose = (next: Place | null, u = unit) => run(async () => { setReport((await api.put('/v1/weather', { place: next, unit: u })).data); setFound(undefined); setChoosing(!next) })
  const lang = document.documentElement.lang || 'en'
  return <div className="weather-panel">
    {place && !choosing && <>
      <div className="weather-now">{report!.now ? <><SkyIcon kind={sky(report!.now.code).sky} day={report!.now.day} /><div><b>{degrees(report!.now.temp)}</b><span>{sky(report!.now.code).name}, {place.name}</span></div></> : <p className="quiet">The weather for {place.name} is not available right now. HomeOS keeps trying.</p>}</div>
      <ul className="weather-days">{report!.days?.map((d, i) => <li key={d.date}><span>{i === 0 ? 'Today' : new Intl.DateTimeFormat(lang, { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${d.date}T00:00Z`))}</span><SkyIcon kind={sky(d.code).sky} /><small>{sky(d.code).name}{d.rain ? `, ${d.rain}% rain` : ''}</small><b>{degrees(d.max)}</b><i>{degrees(d.min)}</i></li>)}</ul>
      <div className="setting"><span>Temperature in</span><span className="chips inline-chips" role="group" aria-label="Unit">{(['c', 'f'] as const).map((u) => <button key={u} aria-pressed={unit === u} disabled={busy} onClick={() => void choose(place, u)}>°{u.toUpperCase()}</button>)}</span></div>
      <div className="actions"><button className="value danger" disabled={busy} onClick={() => void choose(null)}>Turn off</button><button className="value" onClick={() => setChoosing(true)}>Change place</button></div></>}
    {choosing && <>
      <form className="weather-search" onSubmit={(e) => { e.preventDefault(); const name = String(new FormData(e.currentTarget).get('name')); void run(async () => setFound(await read(`/v1/weather/places?name=${encodeURIComponent(name)}`))) }}>
        <input name="name" type="search" aria-label="Town or city" placeholder="Town or city" required minLength={2} autoFocus defaultValue={cityOfZone(Intl.DateTimeFormat().resolvedOptions().timeZone)} /><button className="pill" disabled={busy}>Search</button></form>
      {found?.map((p) => <button key={`${p.name}${p.area}${p.lat}${p.lon}`} className="weather-place" disabled={busy} onClick={() => void choose(p)}>{p.name}<small>{p.area}</small></button>)}
      {found && !found.length && <p className="quiet">No place has that name.</p>}
      {place && <div className="actions"><button className="value" onClick={() => setChoosing(false)}>{t('Cancel')}</button></div>}</>}
    {error && <p role="alert" className="error">{error}</p>}
    <small className="quiet">Weather from <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>. It gets the place rounded to about 10 km, and nothing until you search.</small>
  </div>
}

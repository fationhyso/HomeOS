import { Refused } from './accounts.ts'

export interface Place { name: string; area: string; lat: number; lon: number }
export interface WeatherChoice { place: Place; unit: 'c' | 'f' }

/** One decimal is about 10 km: enough for the weather, and the service never learns where the home is. */
const near = (n: unknown) => Math.round(Number(n) * 10) / 10

export function readChoice(saved: any): WeatherChoice | undefined {
  const p = saved?.place, lat = near(p?.lat), lon = near(p?.lon)
  if (!p || typeof p.name !== 'string' || !p.name || p.lat === null || p.lon === null || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return undefined
  return { place: { name: p.name.slice(0, 80), area: String(p.area ?? '').slice(0, 120), lat, lon }, unit: saved.unit === 'f' ? 'f' : 'c' }
}

const FRESH = 15 * 60_000, STALE = 3 * 3600_000
/** Asks open-meteo.com, which needs no account. Nothing is asked before a place was chosen. */
export class Weather {
  private kept = new Map<string, { at: number; tried: number; data: any }>()
  private ask: (url: string) => Promise<any>
  constructor(ask = async (url: string) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'HomeOS' } })
    if (!res.ok) throw new Error(`status ${res.status}`)
    return res.json()
  }) { this.ask = ask }

  async search(name: string): Promise<Place[]> {
    const text = name.trim().slice(0, 80)
    if (text.length < 2) return []
    const found = await this.ask(`https://geocoding-api.open-meteo.com/v1/search?count=6&name=${encodeURIComponent(text)}`).catch(() => { throw new Refused('Places cannot be searched right now. Check the internet connection.', 503) })
    return (found?.results ?? []).map((r: any) => ({ name: String(r.name), area: [r.admin1, r.country].filter(Boolean).join(', '), lat: near(r.latitude), lon: near(r.longitude) }))
  }
  async read(choice: WeatherChoice | undefined) {
    if (!choice) return { place: null }
    const { place, unit } = choice, key = `${place.lat},${place.lon},${unit}`, now = Date.now()
    let kept = this.kept.get(key)
    if (!kept || now - kept.tried > FRESH) {
      const entry = kept ??= { at: 0, tried: 0, data: undefined }
      entry.tried = now; this.kept.set(key, entry)
      try {
        const d = await this.ask(`https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,weather_code,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=6&temperature_unit=${unit === 'f' ? 'fahrenheit' : 'celsius'}`)
        entry.data = { now: { temp: d.current.temperature_2m, code: d.current.weather_code, day: d.current.is_day === 1 }, days: d.daily.time.map((date: string, i: number) => ({ date, code: d.daily.weather_code[i], max: d.daily.temperature_2m_max[i], min: d.daily.temperature_2m_min[i], rain: d.daily.precipitation_probability_max?.[i] ?? null })) }
        entry.at = now
      } catch { entry.tried = now - FRESH + 60_000 } // again in a minute
    }
    return { place, unit, ...(kept.data && now - kept.at < STALE ? kept.data : { now: null, days: [] }) }
  }
}

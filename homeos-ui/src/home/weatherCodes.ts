export type Sky = 'clear' | 'partly' | 'cloudy' | 'fog' | 'rain' | 'snow' | 'storm'
/** The numbers weather services use (WMO), as one of seven pictures and a word. */
export function sky(code: number): { sky: Sky; name: string } {
  if (code === 0) return { sky: 'clear', name: 'Clear' }
  if (code <= 2) return { sky: 'partly', name: 'Partly cloudy' }
  if (code === 3) return { sky: 'cloudy', name: 'Cloudy' }
  if (code === 45 || code === 48) return { sky: 'fog', name: 'Fog' }
  if (code >= 95) return { sky: 'storm', name: 'Thunderstorm' }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { sky: 'snow', name: 'Snow' }
  if (code >= 51 && code <= 57) return { sky: 'rain', name: 'Drizzle' }
  if (code >= 61 && code <= 82) return { sky: 'rain', name: code >= 80 ? 'Showers' : 'Rain' }
  return { sky: 'cloudy', name: 'Cloudy' }
}
/** "Europe/Athens" makes a good first guess for the search field. It is only sent when the person searches. */
export function cityOfZone(zone: string) { const city = zone.split('/').pop()!.replace(/_/g, ' '); return zone.includes('/') && !/^(GMT|UTC)/.test(city) ? city : '' }

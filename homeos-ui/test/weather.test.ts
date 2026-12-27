import { expect, test } from 'vitest'
import { cityOfZone, sky } from '../src/home/weatherCodes'

test('weather numbers become pictures', () => {
  expect([0, 1, 2, 3, 45, 53, 65, 75, 81, 86, 96, 1000, 40].map((c) => sky(c).sky)).toEqual(['clear', 'partly', 'partly', 'cloudy', 'fog', 'rain', 'rain', 'snow', 'rain', 'snow', 'storm', 'storm', 'cloudy'])
})
test('guesses a city from the time zone', () => { expect(['Europe/Athens', 'America/New_York', 'UTC', 'Etc/GMT+2'].map(cityOfZone)).toEqual(['Athens', 'New York', '', '']) })

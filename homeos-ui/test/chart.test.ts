import { expect, test } from 'vitest'
import { nearest, niceBytes, niceTop, segments } from '../src/home/chartMath'
import { onDevice, showDevice } from '../src/api/device'

test('a gap in the readings splits the line, and missing values are left out', () => {
  const p = (t: number, cpu: number | null) => ({ t, cpu })
  expect(segments([p(0, 1), p(60, 2), p(120, null), p(240, 3), p(300, 4)], 'cpu', 60).map((s) => s.map((x) => x.t))).toEqual([[0, 60], [240, 300]])
})
test('the scale ends on a round number', () => {
  expect([0, 0.4, 7, 99, 100, 1500].map(niceTop)).toEqual([1, 0.5, 10, 100, 100, 2000])
})
test('amounts of data end on a round number in their own unit', () => {
  expect([0, 800, 3 * 1024, 488 * 1024, 900 * 1024].map(niceBytes)).toEqual([1, 1024, 5 * 1024, 500 * 1024, 1024 * 1024])
})
test('finds the closest reading', () => {
  expect(nearest([{ t: 0 }, { t: 60 }, { t: 120 }], 80)).toBe(1); expect(nearest([], 5)).toBe(-1)
})
test('only what belongs to the other device is asked there', () => {
  const id = 'b'.repeat(16)
  showDevice({ id, name: 'nas', host: 'x' })
  for (const url of ['/v2/app_management/web/appgrid', '/v1/users/current/custom/app_order', '/v1/users/current/image/wallpaper', '/v1/monitoring/history?range=1h', '/v1/events']) expect(onDevice(url)).toBe(`/v1/d/${id}${url}`)
  for (const url of ['/v1/users/refresh', '/v1/users/current', '/v1/users/avatar?token=x', '/v1/users/current/password', '/v1/users/current/custom/system', '/v1/devices', '/v1/devices/code', '/v1/icons']) expect(onDevice(url)).toBe(url)
  showDevice(); expect(onDevice('/v1/events')).toBe('/v1/events')
})

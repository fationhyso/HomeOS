import { expect, test } from 'vitest'
import { applyAppEvent, driveNotices, type Notices } from '../src/home/notices'

const ev = (name: string, more = {}) => ({ name, properties: { 'app:name': 'plex', 'app:title': '{"en_us":"Plex"}', 'app:icon': 'p.png', ...more } })

test('an install shows progress and disappears when it ends', () => {
  let n: Notices = applyAppEvent({}, ev('app:install-begin'))
  expect(n.plex).toMatchObject({ title: 'Plex', progress: 0 })
  n = applyAppEvent(n, ev('app:install-progress', { 'app:progress': '42' }))
  expect(n.plex).toMatchObject({ progress: 42 })
  n = applyAppEvent(n, ev('app:install-progress', { 'app:progress': '-1' }))
  expect(n.plex).toMatchObject({ progress: 0 })
  expect(applyAppEvent(n, ev('app:install-end'))).toEqual({})
})

test('progress still shows when the page opened halfway through an install', () => {
  expect(applyAppEvent({}, ev('app:install-progress', { 'app:progress': '70' })).plex).toMatchObject({ title: 'Plex', progress: 70 })
})

test('a failed install replaces the progress with the reason', () => {
  const n = applyAppEvent(applyAppEvent({}, ev('app:install-begin')), ev('app:install-error', { message: 'no space left' }))
  expect(Object.values(n)).toEqual([expect.objectContaining({ title: 'Plex', error: 'no space left' })])
})

test('a damaged title falls back to the app name', () => {
  expect(applyAppEvent({}, ev('app:install-begin', { 'app:title': '{' })).plex).toMatchObject({ title: 'plex' })
})

const letter = (uuid: string, name: string, properties: object, timestamp = 1) => ({ uuid, name, timestamp, properties: JSON.stringify(properties) })

test('shows drives that were added and still attached, and names the letters to clear', () => {
  const { drives, clear } = driveNotices([
    letter('4', 'local-storage:disk:removed', { serial: 'B', size: 5 }, 4),
    letter('1', 'local-storage:disk:added', { serial: 'A', size: 100, avail: 40, model: 'Barracuda' }, 1),
    letter('2', 'local-storage:disk:added', { serial: 'B', size: 5, avail: 1 }, 2),
    letter('3', 'local-storage:partition:added', { size: 5 }, 3),
    letter('5', 'local-storage:disk:added', { serial: 'L', size: 5, path: '/dev/loop3' }, 5),
    letter('6', 'local-storage:disk:added', { serial: 'U', size: 5, tran: 'usb' }, 6),
  ])
  expect(drives).toEqual([{ id: 'A', uuid: '1', model: 'Barracuda', size: 100, used: 60 }])
  expect(clear.sort()).toEqual(['2', '3', '4', '5'])
})

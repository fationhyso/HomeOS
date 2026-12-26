import { expect, test } from 'vitest'
import { appTitle, appUrl, moveApp, repeatMove, readGrid, readLinks, sortApps, type App } from '../src/home/apps'

const app = (name: string, more: Partial<App> = {}): App => ({ name, title: name, icon: '', kind: 'app', status: 'running', ...more })
const names = (list: App[]) => list.map((a) => a.name)

test('uses the saved order, puts new apps last and ignores removed ones', () => {
  expect(names(sortApps([app('a'), app('b'), app('c')], ['c', 'gone', 'a']))).toEqual(['c', 'a', 'b'])
})

test('moves an app to a new place and leaves the list alone when either is missing', () => {
  expect(moveApp(['a', 'b', 'c', 'd'], 'a', 'c')).toEqual(['b', 'c', 'a', 'd'])
  expect(moveApp(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['a', 'd', 'b', 'c'])
  expect(moveApp(['a', 'b'], 'gone', 'b')).toEqual(['a', 'b'])
  expect(moveApp(['a', 'b'], 'a', 'gone')).toEqual(['a', 'b'])
})

test('separates current apps from older ones that need rebuilding', () => {
  const grid = readGrid([
    { name: 'plex', app_type: 'v2app', title: { en_us: 'Plex' }, status: 'running', port: '32400', index: '/web' },
    { name: 'old', app_type: 'v1app', title: { en_us: 'Old' }, status: 'exited' },
    { name: 'loose', app_type: 'container', title: { en_us: 'loose' }, status: 'running' },
  ])
  expect(names(grid.current)).toEqual(['plex'])
  expect(names(grid.legacy)).toEqual(['old', 'loose'])
})

test('picks the title in the chosen language, then English, then the name', () => {
  expect(appTitle({ en_us: 'Files', de_de: 'Dateien' }, 'de_de', 'f')).toBe('Dateien')
  expect(appTitle({ en_us: 'Files', de_de: '' }, 'de_de', 'f')).toBe('Files')
  expect(appTitle({ custom: 'Mine', en_us: 'Files' }, 'de_de', 'f')).toBe('Mine')
  expect(appTitle(undefined, 'de_de', 'f')).toBe('f')
})

test('builds an app address from its parts, using this server when no host is set', () => {
  expect(appUrl(app('p', { port: '32400', index: '/web' }), 'nas.local')).toBe('http://nas.local:32400/web')
  expect(appUrl(app('p', { scheme: 'https', hostname: 'x.org', port: '', index: '' }), 'nas.local')).toBe('https://x.org')
})

test('an app with no web page has no address', () => {
  expect(appUrl(app('p', { port: '', index: '', hostname: '' }), 'nas.local')).toBeUndefined()
})

test('refuses an address that would run code', () => {
  expect(appUrl(app('p', { scheme: 'javascript', hostname: 'alert(1)', port: '1' }), 'nas.local')).toBeUndefined()
})

test('reads saved links in both the current and the older form, once each', () => {
  const links = readLinks([
    { name: 'Router', hostname: 'http://10.0.0.1', icon: 'r.png', app_type: 'LinkApp', status: 'running' },
    { name: 'Router', hostname: 'http://dup', app_type: 'LinkApp' },
    { name: 'Older', host: 'http://10.0.0.2', type: 'LinkApp', state: 'running' },
  ])
  expect(links.map((l) => [l.name, l.hostname, l.kind])).toEqual([['Router', 'http://10.0.0.1', 'link'], ['Older', 'http://10.0.0.2', 'link']])
  expect(appUrl(links[0]!, 'nas.local')).toBe('http://10.0.0.1')
  expect(readLinks('')).toEqual([])
})

test('repeats a move on an order that changed elsewhere, keeping the other changes', () => {
  expect(repeatMove(['a', 'b', 'c'], ['b', 'a', 'c'], 'a')).toEqual(['b', 'a', 'c'])
  expect(repeatMove(['c', 'b', 'a', 'Files'], ['b', 'a', 'c'], 'a')).toEqual(['c', 'b', 'a', 'Files'])
  expect(repeatMove(['b', 'c'], ['a', 'b', 'c'], 'a')).toEqual(['a', 'b', 'c'])
})

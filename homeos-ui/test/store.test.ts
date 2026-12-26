import { expect, test } from 'vitest'
import { parse } from 'yaml'
import { appTitle } from '../src/home/apps'
import { findApps, memoryNeeded, movePorts, portsInUse, readStore, runsHere, sourceName } from '../src/store/store'

const item = (over = {}) => ({ title: { en_US: 'Jellyfin', de_DE: 'Jellyfin DE' }, tagline: { en_US: 'Stream films' }, description: null, icon: 'i.png', category: 'Media', developer: 'J', architectures: ['amd64'], screenshot_link: ['a.png'], tips: { before_install: null }, ...over })
const read = (list: object, lang = 'en_us') => readStore({ list, installed: ['jellyfin'] }, lang)

test('store text is found whichever way the language code is written', () => {
  expect(appTitle({ de_DE: 'Dateien', en_US: 'Files' }, 'de_de', 'x')).toBe('Dateien')
  expect(read({ jellyfin: item() }, 'de_de').apps[0]).toMatchObject({ id: 'jellyfin', title: 'Jellyfin DE', tagline: 'Stream films', description: '', tips: '' })
})

test('an app with almost nothing filled in still shows', () => {
  expect(read({ odd: { title: null, tips: null } }).apps[0]).toMatchObject({ id: 'odd', title: 'odd', tagline: '', screenshots: [], architectures: [] })
  expect(readStore({ list: null, installed: null }, 'en_us')).toEqual({ apps: [], installed: [] })
})

test('searching needs every word, ignores case, and works with a category', () => {
  const { apps } = read({ a: item(), b: item({ title: { en_US: 'Immich' }, tagline: { en_US: 'Photos and films' } }), c: item({ title: { en_US: 'Films' }, category: 'AI' }) })
  const names = (search: string, category = 'All') => findApps(apps, { search, category }).map((a) => a.id)
  expect(names('')).toEqual(['a', 'b', 'c'])
  expect(names('  FILMS ')).toEqual(['c', 'a', 'b']) // a match in the name comes first
  expect(names('films photos')).toEqual(['b'])
  expect(names('films', 'Media')).toEqual(['a', 'b'])
  expect(findApps(apps, { search: '', category: 'All', only: new Set(['b']) }).map((a) => a.id)).toEqual(['b'])
})

test('knows whether an app runs on this processor', () => {
  expect(runsHere({ architectures: ['amd64', 'arm64'] }, 'arm64')).toBe(true)
  expect(runsHere({ architectures: ['amd64'] }, 'arm64')).toBe(false)
  expect(runsHere({ architectures: ['amd64'] }, '')).toBe(true) // not known yet
  expect(runsHere({ architectures: [] }, 'arm64')).toBe(true)
})

test('reads the memory an app asks for, in MB', () => {
  const need = (memory?: string) => memoryNeeded({ services: { x: { deploy: { resources: { reservations: { memory } } } } } }, 'x')
  expect([need('67108864'), need('512MB'), need('2GB'), need('256M'), need(undefined)]).toEqual([64, 512, 2048, 256, undefined])
})

test('moves a used port everywhere it appears, and nothing else', () => {
  expect(portsInUse({ data: { ports_in_use: { TCP: ['8096'], UDP: ['53'] } } })).toEqual([{ port: '8096', protocol: 'tcp' }, { port: '53', protocol: 'udp' }])
  expect(portsInUse({ message: 'other' })).toEqual([])
  const yaml = 'name: j\nservices:\n  j:\n    environment:\n      SECRET: $AppID-08\n    ports:\n      - target: 8096\n        published: "8096"\n        protocol: tcp\n      - target: 1900\n        published: "8096"\n        protocol: udp\n  k:\n    ports:\n      - "8096:80"\n      - "127.0.0.1:8096:81/tcp"\nx-casaos:\n  port_map: "8096"\n'
  const next = parse(movePorts(yaml, [{ port: '8096', protocol: 'tcp', to: '8097' }]))
  expect(next.services.j.ports.map((p: any) => [p.target, p.published])).toEqual([[8096, '8097'], [1900, '8096']])
  expect(next.services.k.ports).toEqual(['8097:80', '127.0.0.1:8097:81/tcp'])
  expect(next['x-casaos'].port_map).toBe('8097')
  expect(next.services.j.environment.SECRET).toBe('$AppID-08')
})

test('names store sources by who makes them', () => {
  expect(sourceName('https://github.com/bigbeartechworld/big-bear-casaos/archive/refs/heads/master.zip')).toBe('bigbeartechworld')
  expect(sourceName('https://casaos.app/store/main.zip')).toBe('CasaOS')
  expect(sourceName('https://play.example.org/a.zip')).toBe('play.example.org')
  expect(sourceName('not a url')).toBe('not a url')
})

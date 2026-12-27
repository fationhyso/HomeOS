import { expect, test } from 'vitest'
import { arrange, crumbs, inFolder, parentOf, type Entry } from '../src/files/files'

const e = (name: string, over: Partial<Entry> = {}): Entry => ({ name, path: `/${name}`, is_dir: false, size: 1, modified: 1, link: false, ...over })
test('folders come first, numbers count as numbers, hidden files stay hidden', () => {
  const all = [e('b10'), e('b2', { size: 9 }), e('.x'), e('Z', { is_dir: true }), e('a', { modified: 9 })]
  expect(arrange(all).map((x) => x.name)).toEqual(['Z', 'a', 'b2', 'b10'])
  expect(arrange(all, { order: 'size', hidden: true })[1]!.name).toBe('b2'); expect(arrange(all, { order: 'modified' })[1]!.name).toBe('a')
  expect(arrange(all, { search: 'B1' }).map((x) => x.name)).toEqual(['b10'])
})
test('walks up and down paths', () => {
  expect(crumbs('/DATA/a b')).toEqual([{ name: 'DATA', path: '/DATA' }, { name: 'a b', path: '/DATA/a b' }]); expect(crumbs('/')).toEqual([])
  expect([parentOf('/DATA/x'), parentOf('/DATA'), parentOf('/'), inFolder('/', 'a'), inFolder('/b', 'a')]).toEqual(['/DATA', '/', '/', '/a', '/b/a'])
})

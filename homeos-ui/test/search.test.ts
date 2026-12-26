import { expect, test } from 'vitest'
import { formatClock } from '../src/home/clock'
import { searchUrl } from '../src/home/search'

test.each([
  ['https://duckduckgo.com/?q=', 'https://duckduckgo.com/?q=a%26b%20c'],
  ['https://www.google.com/search?q=', 'https://www.google.com/search?q=a%26b%20c'],
  ['https://www.bing.com/search?q=', 'https://www.bing.com/search?q=a%26b%20c'],
  ['https://www.startpage.com/do/search?cat=web&pl=chrome&query=', 'https://www.startpage.com/do/search?cat=web&pl=chrome&query=a%26b%20c'],
  ['https://search.brave.com/search?source=web&q=', 'https://search.brave.com/search?source=web&q=a%26b%20c'],
])('builds the address for %s and keeps special characters', (engine, url) => {
  expect(searchUrl(engine, ' a&b c ')).toBe(url)
})

test('falls back to DuckDuckGo when the saved engine is empty or not a web address', () => {
  expect(searchUrl('', 'x')).toBe('https://duckduckgo.com/?q=x')
  expect(searchUrl('javascript:alert(1)//', 'x')).toBe('https://duckduckgo.com/?q=x')
})

test('shows the time in 24-hour and 12-hour form', () => {
  const evening = new Date(2026, 11, 26, 18, 5), midnight = new Date(2026, 11, 26, 0, 7)
  expect(formatClock(evening, false)).toBe('18:05')
  expect(formatClock(evening, true)).toBe('6:05')
  expect(formatClock(midnight, true)).toBe('12:07')
})

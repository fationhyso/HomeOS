export const SEARCH_ENGINES = [
  { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  { name: 'Google', url: 'https://www.google.com/search?q=' },
  { name: 'Bing', url: 'https://www.bing.com/search?q=' },
  { name: 'StartPage', url: 'https://www.startpage.com/do/search?cat=web&pl=chrome&query=' },
  { name: 'Brave', url: 'https://search.brave.com/search?source=web&q=' },
] as const

export function searchUrl(engine: string | undefined, text: string) {
  const base = engine && /^https?:\/\//i.test(engine) ? engine : SEARCH_ENGINES[0].url
  return base + encodeURIComponent(text.trim())
}

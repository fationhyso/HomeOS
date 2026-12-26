import { useSyncExternalStore } from 'react'

type Words = Record<string, string>
const files = import.meta.glob<Words>('./lang/*.json', { import: 'default' })
const loaders = Object.fromEntries(Object.entries(files).map(([path, load]) => [path.replace(/^.*\/|\.json$/g, '').toLowerCase(), load]))

/** Names are written out so the menu does not need to load every language. */
const own = new Intl.DisplayNames(['en'], { type: 'language' })
export const LANGUAGES = Object.keys(loaders).sort().map((code) => {
  const tag = code.replace('_', '-')
  let name: string | undefined
  try { name = new Intl.DisplayNames([tag], { type: 'language' }).of(tag) } catch { name = own.of(tag) }
  return { code, name: name ?? code }
})

/** Wrong or unclear in CasaOS's English file: "App" above the whole list, "More apps" for adding a source. */
const CORRECTIONS: Record<string, Words> = { en_us: { Apps: 'Apps', 'Add Source': 'Add source', 'App Name': 'App Name', Ports: 'Ports', Privileged: 'Privileged' } }

let words: Words = {}, lang = 'en_us'
const listeners = new Set<() => void>()

/** The language itself, or another form of it: British English gives American English. */
export const closest = (code: string) => (code in loaders ? code : Object.keys(loaders).find((c) => c.startsWith(code.slice(0, 2) + '_')))

function initial() {
  const saved = localStorage.getItem('lang') ?? navigator.language.toLowerCase().replace('-', '_')
  return closest(saved) ?? 'en_us'
}

export async function setLanguage(code: string = initial()) {
  const next = closest(code) ?? 'en_us'
  const loaded = await loaders[next]!()
  words = { ...loaded, ...CORRECTIONS[next] }; lang = next
  localStorage.setItem('lang', next)
  document.documentElement.lang = next.replace('_', '-')
  listeners.forEach((l) => l())
}
export const language = () => lang

export function t(key: string, values: Record<string, string | number> = {}) {
  return (words[key] || key).replace(/\{(\w+)\}/g, (all, name) => String(values[name] ?? all))
}
/** Redraws the calling component when the language changes. */
export const useLanguage = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => lang)

import { useEffect, useState } from 'react'
import { accessToken } from '../api/client'
import { changeCustom, read } from '../api/engine'
import type { App } from './apps'

/** Chooses another picture for an app. Nothing is fetched until something is searched for. */
export function IconPicker({ app, onDone }: { app: App; onDone: () => void }) {
  const [names, setNames] = useState<string[]>(), [search, setSearch] = useState(''), [error, setError] = useState(''), [token] = useState(() => encodeURIComponent(accessToken() ?? ''))
  useEffect(() => { void read('/v1/icons').then((n) => setNames(Array.isArray(n) ? n : [])).catch((e) => setError((e as Error).message)) }, [])
  const [words, setWords] = useState('')
  useEffect(() => { const timer = setTimeout(() => setWords(search.trim().toLowerCase().replace(/\s+/g, '-')), 300); return () => clearTimeout(timer) }, [search])
  const found = words.length < 2 ? [] : (names ?? []).filter((n) => n.includes(words)).sort((a, b) => Number(b.startsWith(words)) - Number(a.startsWith(words)) || a.length - b.length).slice(0, 40)
  async function choose(icon?: string) {
    setError('')
    try {
      await changeCustom('app_icons', (saved) => { const { [app.name]: _, ...rest } = saved && typeof saved === 'object' ? saved : {}; return icon === undefined ? rest : { ...rest, [app.name]: icon } })
      onDone()
    } catch (e) { setError((e as Error).message) }
  }
  return <>
    <label className="field">Search for an icon<input type="search" autoFocus value={search} placeholder={app.title} onChange={(e) => setSearch(e.target.value)} /></label>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="icon-list">{found.map((n) => <button key={n} title={n} aria-label={n} onClick={() => void choose(n)}><img loading="lazy" src={`/v1/icons/${n}?token=${token}`} alt="" /><small>{n}</small></button>)}</div>
    {names && words.length >= 2 && !found.length && <p className="quiet">No icon has that name.</p>}
    <div className="actions"><button className="value" onClick={() => void choose('')}>Use the first letter</button><button className="value" onClick={() => void choose()}>Choose automatically</button></div>
  </>
}

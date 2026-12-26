import { useCallback, useEffect, useRef, useState } from 'react'
import { api, listen, onReconnect, read } from '../api/engine'
import { t } from '../i18n'
import { isOwnSource, sourceName } from './store'

const URL_ = '/v2/app_management/appstore'

export function Sources({ onChanged }: { onChanged: () => void }) {
  const [all, setAll] = useState<{ id: number; url: string }[]>([]), [url, setUrl] = useState(''), [busy, setBusy] = useState(false)
  const [sure, setSure] = useState<number>(), [error, setError] = useState('')
  const changed = useRef(onChanged); changed.current = onChanged
  const load = useCallback(() => read(URL_).then((s) => setAll(Array.isArray(s) ? s : [])).catch(() => {}), [])
  useEffect(() => {
    void load()
    const stops = [
      listen('app-store:register-end', () => { setBusy(false); setUrl(''); void load(); changed.current() }),
      listen('app-store:register-error', (p) => { setBusy(false); setError(`That source could not be added${p.message ? `: ${p.message}` : '. Check the address.'}`) }),
      onReconnect(() => { setBusy(false); void load() }),
    ]
    return () => stops.forEach((stop) => stop())
  }, [load])
  async function add(e: React.FormEvent) {
    e.preventDefault(); setError(''); setBusy(true)
    try { await api.post(`${URL_}?url=${encodeURIComponent(url.trim())}`) } catch (x) { setBusy(false); setError(`That source could not be added: ${(x as Error).message}`) }
  }
  async function remove(id: number) {
    if (sure !== id) { setSure(id); return }
    setSure(undefined); setError('')
    try { await api.delete(`${URL_}/${id}`); await load(); changed.current() } catch (x) { setError((x as Error).message) }
  }
  return (
    <section className="inline sources" aria-label="Sources">
      {all.map((s) => <div key={s.id} className="setting"><span>{sourceName(s.url)}<small>{s.url}</small></span>
        {!isOwnSource(s.url) && <button className="value danger" aria-label={sure === s.id ? undefined : `Remove ${sourceName(s.url)}`} onClick={() => void remove(s.id)}>{sure === s.id ? t('Are you sure?') : 'Remove'}</button>}</div>)}
      <form onSubmit={add}><label className="field">Source address<input type="url" required value={url} disabled={busy} placeholder="https://" onChange={(e) => setUrl(e.target.value)} /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <p className="quiet small">Apps from other sources are not checked by CasaOS. Only add ones you trust.</p>
        <div className="actions"><a className="value" href="https://awesome.casaos.io/content/3rd-party-app-stores/list.html" target="_blank" rel="noreferrer">Find more sources</a><button className="pill" disabled={busy}>{busy ? 'Adding…' : t('Add Source')}</button></div></form>
    </section>
  )
}

import { useCallback, useEffect, useState } from 'react'
import { api, listen, onReconnect, read } from '../api/engine'
import { t } from '../i18n'
import { toast } from '../ui/toast'
import { size } from './Widgets'

interface Part { path: string; name: string; type: string; size: number; used: number | null; mount: string; can: '' | 'connect' | 'disconnect' }
interface Drive { id: string; path: string; name: string; size: number; usb: boolean; system: boolean; format: string; parts: Part[] }

export function StoragePanel({ onFiles }: { onFiles: (path: string) => void }) {
  const [drives, setDrives] = useState<Drive[]>(), [error, setError] = useState(''), [busy, setBusy] = useState(''), [erasing, setErasing] = useState<string>()
  const load = useCallback(async () => { try { setDrives(await read('/v1/storage')); setError('') } catch (e) { setError((e as Error).message) } }, [])
  useEffect(() => {
    void load()
    const stops = [listen('homeos:storage', (p) => { setBusy(''); toast(p.error || `The drive is ready at ${p.mount}.`); void load() }), onReconnect(() => { setBusy(''); void load() })]
    return () => stops.forEach((stop) => stop())
  }, [load])
  async function change(part: Part) {
    setBusy(part.path); setError('')
    try { const done = (await api.post(`/v1/storage/${part.can}`, { path: part.path })).data; toast(part.can === 'connect' ? `The drive is at ${done.mount}.` : 'The drive is safe to remove.'); await load() } catch (e) { setError((e as Error).message) } finally { setBusy('') }
  }
  async function erase(drive: Drive, form: FormData) {
    setBusy(drive.path); setError('')
    try { await api.post('/v1/storage/format', { id: drive.id, typed: form.get('typed'), name: form.get('name'), kind: form.get('kind') }); setErasing(undefined) } catch (e) { setBusy(''); setError((e as Error).message) }
  }
  return <div className="drives">
    {error && <p role="alert" className="error">{error}</p>}
    {!drives && !error && <p className="quiet">Looking at the drives…</p>}
    {drives?.map((d) => <section key={d.id} aria-label={d.name}>
      <h3>{d.name} <small>{size(d.size)}{d.usb ? ', USB' : ''}{d.system ? ', the server runs from this drive' : ''}</small></h3>
      {d.parts.map((p) => <div className="setting" key={p.path}><span>{p.name}<small>{p.mount ? `At ${p.mount}` : 'Not connected'}{p.used !== null ? `, ${size(p.used)} of ${size(p.size)} used` : `, ${size(p.size)}`}{p.type && `, ${p.type}`}</small></span>
        <span className="buttons">{p.mount && !d.system && <button className="value" onClick={() => onFiles(p.mount)}>Open</button>}{p.can && <button className="value" disabled={Boolean(busy)} onClick={() => void change(p)}>{busy === p.path ? '…' : p.can === 'connect' ? 'Connect' : 'Disconnect'}</button>}</span></div>)}
      {!d.parts.length && <p className="quiet small">Nothing on this drive can be read. Erase it to use it here.</p>}
      {busy === d.path && <p className="quiet small" role="status">Erasing. Do not unplug the drive…</p>}
      {!d.system && busy !== d.path && (erasing === d.id
        ? <form className="inline erase" onSubmit={(e) => { e.preventDefault(); void erase(d, new FormData(e.currentTarget)) }}>
            <p><b>This erases everything on {d.name} ({size(d.size)}).</b> Nobody can bring it back.</p>
            <label className="field">New name<input name="name" required maxLength={11} pattern="[A-Za-z0-9][A-Za-z0-9 _\-]*" defaultValue="Data" /></label>
            <label className="field">Used for<select name="kind"><option value="ext4">This server only (ext4, best for apps)</option><option value="exfat">Also Windows and Mac (exFAT)</option></select></label>
            <label className="field">Type “{d.name}” to confirm<input name="typed" required autoComplete="off" spellCheck={false} /></label>
            <div className="actions"><button type="button" className="value" onClick={() => setErasing(undefined)}>{t('Cancel')}</button><button className="pill danger-pill">Erase the drive</button></div></form>
        : <button className="value danger" disabled={Boolean(d.format) || Boolean(busy)} title={d.format || undefined} onClick={() => setErasing(d.id)}>Erase…{d.format && <small> {d.format}</small>}</button>)}
    </section>)}
    {drives && drives.every((d) => d.system) && <p className="quiet">No other drive is plugged in. Connect one and open this window again.</p>}
  </div>
}

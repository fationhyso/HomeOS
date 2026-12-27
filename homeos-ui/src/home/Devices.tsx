import { useCallback, useEffect, useState } from 'react'
import { api, read } from '../api/engine'
import { showDevice, useShownDevice, type Device } from '../api/device'
import { t } from '../i18n'
import { Icon } from '../ui/Icon'
import { toast } from '../ui/toast'
import { ago } from './Monitoring'

export interface DeviceList { self: { name: string }; devices: Device[]; controllers: { id: string; name: string; since: number }[] }

export function useDevices() {
  const [list, setList] = useState<DeviceList>()
  const reload = useCallback(async () => { try { const got = await read('/v1/devices'); if (Array.isArray(got?.devices)) setList(got) } catch { /* tried again soon */ } }, [])
  useEffect(() => { void reload(); const timer = setInterval(reload, 10_000); return () => clearInterval(timer) }, [reload])
  return { list, reload }
}
export type DevicesState = ReturnType<typeof useDevices>

/** One button per device, above the clock. */
export function Switcher({ list, onManage }: { list?: DeviceList; onManage: (from: Element) => void }) {
  const shown = useShownDevice(), here = list?.self.name || location.hostname
  return <nav className="devices" aria-label="Devices">
    <button className="device glass" aria-pressed={!shown.id} onClick={() => showDevice()}><i />{here}</button>
    {list?.devices.map((d) => <button key={d.id} className="device glass" aria-pressed={shown.id === d.id} title={d.online ? undefined : lastSeen(d)}
      onClick={(e) => { if (d.online || shown.id === d.id) showDevice(d); else { toast(`${d.name}: ${lastSeen(d)}`); onManage(e.currentTarget) } }}><i className={d.online ? undefined : 'away'} />{d.name}{!d.online && <span className="sr">, offline</span>}</button>)}
    <button className="device glass add-device" aria-label="Add a device" onClick={(e) => onManage(e.currentTarget)}><Icon name="plus" /></button>
  </nav>
}
const lastSeen = (d: Device) => (d.refused ? 'No longer allows this HomeOS. Remove it, then pair again.' : `Offline. Last seen ${ago(d.lastSeen / 1000)}.`)

export function DevicesPanel({ state: { list, reload } }: { state: DevicesState }) {
  const shown = useShownDevice()
  const [code, setCode] = useState(''), [mine, setMine] = useState<{ code: string; until: number }>(), [busy, setBusy] = useState(false), [error, setError] = useState(''), [sure, setSure] = useState(''), [naming, setNaming] = useState('')
  const run = async (work: () => Promise<unknown>) => { setBusy(true); setError(''); try { await work(); await reload(); return true } catch (e) { setError((e as Error).message); return false } finally { setBusy(false) } }
  const rename = (id: string) => async (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const name = String(new FormData(e.currentTarget).get('name')); if (await run(() => api.put(`/v1/devices/${id}`, { name }))) setNaming('') }
  const nameForm = (id: string, now: string) => <form className="row" onSubmit={rename(id)}><input name="name" aria-label="Device name" defaultValue={now} maxLength={40} required autoFocus /><button className="pill" disabled={busy}>{t('Save')}</button></form>
  async function remove(id: string, address: string) {
    if (sure !== id) { setSure(id); return }
    if (await run(() => api.delete(address))) { setSure(''); if (shown.id === id) showDevice() }
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); toast('The code is copied.') }
    catch { (document.getElementById('my-code') as HTMLTextAreaElement | null)?.select(); toast('Select the code and copy it.') }
  }
  if (!list) return <p className="quiet">{t('Loading')}…</p>
  return <div className="manage">
    {error && <p role="alert" className="error">{error}</p>}
    <section><h3>Your devices</h3>
      {naming === 'self' ? nameForm('self', list.self.name) : <div className="setting"><span>{list.self.name}<small>This device</small></span><button className="value" onClick={() => setNaming('self')}>Rename</button></div>}
      {list.devices.map((d) => naming === d.id ? <div key={d.id}>{nameForm(d.id, d.name)}</div> : <div className="setting" key={d.id}><span>{d.name}<small>{d.online ? `Online at ${d.host}${d.version ? `, HomeOS ${d.version}` : ''}` : lastSeen(d)}</small></span>
        <span className="buttons"><button className="value" onClick={() => setNaming(d.id)}>Rename</button><button className="value danger" disabled={busy} onClick={() => void remove(d.id, `/v1/devices/${d.id}`)}>{t(sure === d.id ? 'Are you sure?' : 'Remove')}</button></span></div>)}
    </section>
    <section><h3>Add a device</h3><p className="quiet small">Open HomeOS on the other device, choose Devices, then “Let another device control this one”. Paste its code here.</p>
      <form onSubmit={(e) => { e.preventDefault(); void run(() => api.post('/v1/devices', { code })).then((ok) => { if (ok) { setCode(''); toast('The device was added.') } }) }}>
        <label className="field">Pairing code<textarea rows={3} value={code} required spellCheck={false} onChange={(e) => setCode(e.target.value)} /></label>
        <div className="actions"><button className="pill" disabled={busy || !code.trim()}>{busy ? 'Connecting…' : 'Add device'}</button></div></form></section>
    <section><h3>Let another device control this one</h3><p className="quiet small">Whoever uses the code gets full control of {list.self.name}: its apps, its terminal and its power. It works once, for 10 minutes.</p>
      {mine ? <><textarea id="my-code" aria-label="Code for the other device" readOnly rows={4} value={mine.code} onFocus={(e) => e.currentTarget.select()} /><div className="actions"><button className="pill" onClick={() => void copy(mine.code)}>Copy the code</button></div></>
        : <div className="actions"><button className="value" disabled={busy} onClick={() => void run(async () => setMine((await api.post('/v1/devices/code', { host: location.hostname })).data))}>Make a code</button></div>}
      {list.controllers.map((c) => <div className="setting" key={c.id}><span>{c.name}<small>May control this device since {new Date(c.since).toLocaleDateString()}</small></span><button className="value danger" disabled={busy} onClick={() => void remove(c.id, `/v1/devices/controllers/${c.id}`)}>{t(sure === c.id ? 'Are you sure?' : 'Remove')}</button></div>)}
    </section>
  </div>
}

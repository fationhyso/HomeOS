import { useEffect, useRef, useState } from 'react'
import { api, avatarUrl, read } from '../api/engine'
import { LANGUAGES, closest, t } from '../i18n'
import { Icon } from '../ui/Icon'
import { Switch } from '../ui/Switch'
import { toast } from '../ui/toast'
import { SEARCH_ENGINES } from './search'
import { cannotSave, changeSetting, useSettings } from './settings'
import { BUILT_IN, PHOTOS, chooseWallpaper, uploadWallpaper, useWallpaper, wallpaperUrl } from './wallpaper'
import { size, type Live } from './Widgets'

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function PowerScreen({ kind }: { kind: 'restart' | 'off' }) {
  useEffect(() => {
    if (kind === 'off') return
    // The engine keeps answering briefly before it goes down, so wait before checking.
    let timer = window.setTimeout(function check() {
      api.get('/v1/users/status').then(() => location.reload()).catch(() => { timer = window.setTimeout(check, 4000) })
    }, 25_000)
    return () => clearTimeout(timer)
  }, [kind])
  return <div className="power" role="alertdialog" aria-label={t(kind === 'off' ? 'Now shutting down' : 'Restarting now')}><h1>{t(kind === 'off' ? 'Now shutting down' : 'Restarting now')}</h1><p>{t(kind === 'off' ? 'Please wait for about 30 seconds before cutting off the power.' : 'Please wait for about 90 seconds.')}</p></div>
}

function Port() {
  const [port, setPort] = useState(''), [draft, setDraft] = useState<string>(), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { void read('/v1/gateway/port').then((p) => setPort(String(p ?? ''))).catch(() => {}) }, [])
  async function save(e: React.FormEvent) {
    e.preventDefault()
    const value = Number(draft)
    if (!Number.isInteger(value) || value < 80 || value > 65535) { setError(t('Port range is 80-65535')); return }
    setBusy(true); setError('')
    try {
      await api.put('/v1/gateway/port', { port: String(value) })
      const next = `${location.protocol}//${location.hostname}:${value}`
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 1000))
        try { await fetch(`${next}/v1/gateway/port`, { mode: 'no-cors' }); location.assign(next + location.pathname); return } catch { /* not up yet */ }
      }
      setError(`The server did not answer on port ${value}.`)
    } catch (x) { setError(reason(x)) }
    setBusy(false)
  }
  if (draft === undefined) return <div className="setting"><span>{t('WebUI Port')}</span><button className="value" onClick={() => setDraft(port)}>{port || t('Change')}</button></div>
  return <form className="inline" onSubmit={save}><label className="field">{t('WebUI Port')}<input inputMode="numeric" value={draft} autoFocus onChange={(e) => setDraft(e.target.value)} /></label>{error && <p role="alert" className="error">{error}</p>}<div className="actions"><button type="button" className="pill quiet-pill" onClick={() => { setDraft(undefined); setError('') }}>{t('Cancel')}</button><button className="pill" disabled={busy}>{t('Save')}</button></div></form>
}

function Update() {
  const [info, setInfo] = useState<any>(), [open, setOpen] = useState(false), [log, setLog] = useState<string>()
  useEffect(() => { void read('/v1/sys/version').then(setInfo).catch(() => {}) }, [])
  const running = log !== undefined
  useEffect(() => {
    if (!running) return
    const timer = setInterval(async () => {
      try {
        const text = String((await read(`/v1/file/content?path=${encodeURIComponent('/var/log/casaos/upgrade.log')}`)) ?? '')
        setLog(text)
        if (text.includes('CasaOS upgrade successfully')) { clearInterval(timer); location.reload() }
        if (text.includes('CasaOS upgrade failed')) { clearInterval(timer); setLog(undefined); toast(t('There seems to be a problem with the upgrade process, please try again!')) }
      } catch { /* the engine restarts during an update */ }
    }, 1000)
    return () => clearInterval(timer)
  }, [running])
  async function start() {
    setLog('')
    try { await api.post('/v1/sys/update') } catch (e) { setLog(undefined); toast(reason(e)) }
  }
  return <>
    <div className="setting"><span>{t('Update')}<small>{info ? (info.need_update ? t('A new version is available!') : `${t('Currently at the latest version')} (${info.current_version})`) : ''}</small></span>{info?.need_update && <button className="value" onClick={() => setOpen(true)}>{t('Update')}</button>}</div>
    {open && <div className="inline"><pre>{running ? log || 'Starting the update…' : info.version?.change_log}</pre>{!running && <div className="actions"><button className="pill quiet-pill" onClick={() => setOpen(false)}>{t('Cancel')}</button><button className="pill" onClick={start}>{t('Update')}</button></div>}</div>}
  </>
}

export function SettingsPanel({ hasLegacy, onWallpaper, onPower }: { hasLegacy: boolean; onWallpaper: () => void; onPower: (kind: 'restart' | 'off') => void }) {
  const s = useSettings()
  const [usb, setUsb] = useState(false), [board, setBoard] = useState(''), [askNews, setAskNews] = useState(false), [sure, setSure] = useState<'restart' | 'off'>()
  useEffect(() => {
    void read('/v1/usb/usb-auto-mount').then((v) => setUsb(v === 'True')).catch(() => {})
    void read('/v1/sys/hardware').then((h) => setBoard(h?.drive_model ?? '')).catch(() => {})
  }, [])
  async function autoMount(on: boolean) {
    setUsb(on)
    try { await api.put('/v1/usb/usb-auto-mount', { state: on ? 'on' : 'off' }) } catch { setUsb(!on); cannotSave(t('Automount USB Drive')) }
  }
  async function power(kind: 'restart' | 'off') {
    if (sure !== kind) { setSure(kind); return }
    try { await api.put(`/v1/sys/state/${kind}`); onPower(kind) } catch (e) { setSure(undefined); toast(reason(e)) }
  }
  const pi = board.toLowerCase().includes('raspberry')
  return <>
    <Switch label={t('Show Search Bar')} checked={s.search_switch} onChange={(on) => void changeSetting('search_switch', on, 'Show Search Bar')} />
    {s.search_switch && <label className="setting"><span>{t('Search Engine')}</span><select value={s.search_engine} onChange={(e) => void changeSetting('search_engine', e.target.value, 'Search Engine')}>{SEARCH_ENGINES.map((e) => <option key={e.name} value={e.url}>{e.name}</option>)}</select></label>}
    <label className="setting"><span>{t('Language')}</span><select value={closest(s.lang) ?? 'en_us'} onChange={(e) => void changeSetting('lang', e.target.value, 'Language')}>{LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</select></label>
    <Port />
    <div className="setting"><span>{t('Wallpaper')}</span><button className="value" onClick={onWallpaper}>{t('Change')}</button></div>
    {hasLegacy && <Switch label={t('Show other Docker container app(s)')} checked={s.existing_apps_switch} onChange={(on) => void changeSetting('existing_apps_switch', on, 'Show other Docker container app(s)')} />}
    <Switch label={t('Show news feed from CasaOS Blog')} checked={s.rss_switch} onChange={(on) => { if (on) setAskNews(true); else void changeSetting('rss_switch', false, 'Show news feed from CasaOS Blog') }} />
    {askNews && <div className="inline"><p>{t('CasaOS dashboard will get the the latest news feed of https://blog.casaos.io via Internet, which might leave your visit records to the site. Do you accept?')}</p><div className="actions"><button className="pill quiet-pill" onClick={() => setAskNews(false)}>{t('Cancel')}</button><button className="pill" onClick={() => { setAskNews(false); void changeSetting('rss_switch', true, 'Show news feed from CasaOS Blog') }}>{t('Accept')}</button></div></div>}
    <Switch label={t('Show Recommended Apps')} checked={s.recommend_switch} onChange={(on) => void changeSetting('recommend_switch', on, 'Show Recommended Apps')} />
    <Switch label={t('Automount USB Drive')} checked={usb} onChange={(on) => void autoMount(on)} note={pi ? t('Enabling this function may cause boot failures when the Raspberry Pi device is booted from USB') : undefined} />
    <Update />
    <div className="actions even"><button className="value" onClick={() => void power('restart')}>{t(sure === 'restart' ? 'Are you sure?' : 'Restart')}</button><button className="value danger" onClick={() => void power('off')}>{t(sure === 'off' ? 'Are you sure?' : 'Shutdown')}</button></div>
  </>
}

export function WallpaperPanel() {
  const now = useWallpaper(), file = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false)
  async function upload(f?: File) {
    if (!f) return
    setBusy(true)
    try { await uploadWallpaper(f) } catch { toast(t('Upload failed, please try again!')) } finally { setBusy(false) }
  }
  const pick = (path: string, name: string, by?: string) => <button key={path} aria-pressed={now.path === path} onClick={() => void chooseWallpaper({ path, from: 'Built-in' })}><i style={{ backgroundImage: `url("${path}")` }} />{name}{by && <small>Photo by {by} on Unsplash</small>}</button>
  return <>
    <div className="photos">{PHOTOS.map((p) => pick(p.path, p.name, p.by))}{BUILT_IN.map((p) => pick(p.path, t(p.name)))}{now.from === 'Upload' && <button aria-pressed><i style={{ backgroundImage: `url("${wallpaperUrl(now.path)}")` }} />Your picture</button>}</div>
    <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/svg+xml,image/bmp,image/gif" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = '' }} />
    <button className="pill big" disabled={busy} onClick={() => file.current!.click()}>{busy ? 'Uploading…' : 'Upload a picture'}</button>
  </>
}

function AvatarEditor({ file, onDone }: { file: File; onDone: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), [img, setImg] = useState<HTMLImageElement>()
  const [view, setView] = useState({ zoom: 1, x: 0.5, y: 0.5 }), [busy, setBusy] = useState(false)
  useEffect(() => { const url = URL.createObjectURL(file), i = new Image(); i.onload = () => setImg(i); i.onerror = () => { toast('That file is not a picture.'); onDone() }; i.src = url; return () => URL.revokeObjectURL(url) }, [file])
  useEffect(() => {
    if (!img) return
    const side = Math.min(img.width, img.height) / view.zoom, ctx = canvas.current!.getContext('2d')!
    ctx.clearRect(0, 0, 160, 160); ctx.drawImage(img, (img.width - side) * view.x, (img.height - side) * view.y, side, side, 0, 0, 160, 160)
  }, [img, view])
  async function save() {
    setBusy(true)
    try { await api.put('/v1/users/avatar', { file: canvas.current!.toDataURL() }); toast(t('Update successful')); onDone() } catch { toast(t('Update failure')); setBusy(false) }
  }
  const slider = (label: string, key: 'zoom' | 'x' | 'y', min: number, max: number) => <label className="field">{label}<input type="range" min={min} max={max} step="0.01" value={view[key]} onChange={(e) => setView({ ...view, [key]: Number(e.target.value) })} /></label>
  return <><canvas ref={canvas} width="160" height="160" className="avatar-crop" aria-label="Preview" />{slider('Zoom', 'zoom', 1, 4)}{slider('Left to right', 'x', 0, 1)}{slider('Top to bottom', 'y', 0, 1)}<div className="actions"><button className="pill quiet-pill" onClick={onDone}>{t('Cancel')}</button><button className="pill" disabled={busy || !img} onClick={save}>{t('Save')}</button></div></>
}

export function AccountPanel() {
  const [user, setUser] = useState<any>(), [view, setView] = useState<'main' | 'name' | 'password' | File>('main'), [error, setError] = useState(''), [stamp, setStamp] = useState(0), [noPicture, setNoPicture] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => { void read('/v1/users/current').then(setUser).catch((e) => setError(reason(e))) }, [])
  const back = () => { setView('main'); setError('') }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget), get = (k: string) => String(form.get(k) ?? '')
    if (view === 'password' && get('password') !== get('again')) { setError('The two new passwords do not match.'); return }
    try {
      if (view === 'name') setUser(await api.put('/v1/users/current', { ...user, username: get('username').trim() }).then((r) => r.data))
      else await api.put('/v1/users/current/password', { old_password: get('old'), password: get('password') })
      back(); toast(t('Update successful'))
    } catch (x) { setError(reason(x)) }
  }
  if (view instanceof File) return <AvatarEditor file={view} onDone={() => { back(); setNoPicture(false); setStamp(Date.now()) }} />
  const buttons = <>{error && <p role="alert" className="error">{t(error)}</p>}<div className="actions"><button type="button" className="pill quiet-pill" onClick={back}>{t('Cancel')}</button><button className="pill">{t('Save')}</button></div></>
  if (view === 'name') return <form onSubmit={submit}><label className="field">{t('Username')}<input name="username" required autoFocus defaultValue={user?.username} /></label>{buttons}</form>
  if (view === 'password') return <form onSubmit={submit}><label className="field">{t('Original password')}<input name="old" type="password" required autoFocus autoComplete="current-password" /></label><label className="field">{t('New password')}<input name="password" type="password" minLength={6} required autoComplete="new-password" /></label><label className="field">{t('Confirm Password')}<input name="again" type="password" required autoComplete="new-password" /></label>{buttons}</form>
  return <>
    <div className="who">{noPicture ? <span className="avatar"><Icon name="user" /></span> : <img className="avatar" src={`${avatarUrl()}&v=${stamp}`} alt="" onError={() => setNoPicture(true)} />}<h3>{user?.username}</h3></div>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="stack"><button className="value" onClick={() => setView('name')}>{t('Change name')}</button><button className="value" onClick={() => setView('password')}>{t('Change Password')}</button><button className="value" onClick={() => file.current!.click()}>{t('Change Avatar')}</button><button className="value danger" onClick={() => api.signOut()}>{t('Logout')}</button></div>
    <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/gif" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setView(f) }} />
  </>
}

export function UsbPanel({ live }: { live: Live }) {
  const [busy, setBusy] = useState('')
  async function eject(mount: string) {
    setBusy(mount)
    try { await api.delete('/v1/disks/usb', { mount_point: mount }); toast('The drive is safe to remove.') } catch (e) { toast(reason(e)) } finally { setBusy('') }
  }
  if (!live.usb.length) return <p className="quiet">No USB drives are connected.</p>
  return <>{live.usb.map((d) => (d.children ?? []).map((c, i) => <div className="setting" key={c.mount_point || c.name}><span>{d.model || d.name}{i > 0 && ` (${c.name})`}<small>{size(Number(c.size) - Number(c.avail))} of {size(Number(c.size))} used</small></span>{c.mount_point && <button className="round" disabled={busy === c.mount_point} aria-label={`Eject ${d.model || d.name}`} onClick={() => void eject(c.mount_point)}><Icon name="eject" /></button>}</div>))}</>
}

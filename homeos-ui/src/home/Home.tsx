import { useEffect, useRef, useState, type ReactNode } from 'react'
import { compose, container, keepTrying, listen, type Power } from '../api/engine'
import { language, t, useLanguage } from '../i18n'
import { Icon } from '../ui/Icon'
import { Menu, placeFrom, type MenuItem, type MenuPlace } from '../ui/Menu'
import { AppSettings } from '../settings/AppSettings'
import { fromEngine } from '../settings/compose'
import { Tips } from '../settings/Tips'
import { Store } from '../store/Store'
import { Console } from '../terminal/Console'
import { saveFile } from '../ui/save'
import { toast } from '../ui/toast'
import { Window } from '../ui/Window'
import { AppGrid } from './AppGrid'
import { appTitle, appUrl, type App } from './apps'
import { NoticeCards, Recommended, useNotices } from './Cards'
import { Dock } from './Dock'
import { markNew, useNewApps } from './newApps'
import { News } from './News'
import { AccountPanel, PowerScreen, SettingsPanel, UsbPanel, WallpaperPanel } from './panels'
import { searchUrl } from './search'
import { loadSettings, useSettings } from './settings'
import { useApps } from './useApps'
import { loadWallpaper } from './wallpaper'
import { Clock, NetworkWidget, StatusWidget, StorageWidget, UsagePanel, WidgetSwitches, useLive, useWidgetChoices } from './Widgets'

type Panel = { kind: 'settings' | 'account' | 'wallpaper' | 'usage' | 'usb' } | { kind: 'link'; app?: App } | { kind: 'store'; first?: string } | { kind: 'form'; yaml?: string; app?: App } | { kind: 'console'; app?: App } | { kind: 'uninstall'; app: App } | { kind: 'tips'; app: App; text: string }
type Popup = { place: MenuPlace; label: string; items?: MenuItem[]; body?: ReactNode }

const isMac = () => /Mac/.test(navigator.platform)
/** Parts of CasaOS that HomeOS has not rebuilt yet open in the original interface. */
const openClassic = () => window.open('/', '_blank')
const CLASSIC = 'Opens in CasaOS'

export function Home() {
  useLanguage()
  const settings = useSettings(), live = useLive(), choices = useWidgetChoices(), apps = useApps(), notices = useNotices(), fresh = useNewApps()
  const [panel, setPanel] = useState<Panel>(), [origin, setOrigin] = useState<Element | null>(null)
  const [popup, setPopup] = useState<Popup>(), [busy, setBusy] = useState<ReadonlySet<string>>(new Set()), [power, setPower] = useState<'restart' | 'off'>()
  const search = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const stops = [keepTrying(loadSettings), keepTrying(loadWallpaper)]
    for (const work of ['start', 'stop', 'restart', 'uninstall']) stops.push(listen(`app:${work}-error`, (p) => toast(p.message || `${p['app:name']}: ${work} failed.`)))
    return () => stops.forEach((stop) => stop())
  }, [])
  const list = useRef(apps.apps); list.current = apps.apps
  /** Counts openings, so a slow answer cannot replace or close a window opened since. */
  const turn = useRef(0), guard = useRef<() => boolean>(undefined)

  const open = (next: Panel, from: Element | null) => { turn.current++; setPopup(undefined); setOrigin(from); setPanel(next) }
  const tileOf = (name: string) => document.querySelector(`[data-app="${CSS.escape(name)}"] .app-open`)
  const hold = (name: string, on: boolean) => setBusy((b) => { const next = new Set(b); if (on) next.add(name); else next.delete(name); return next })

  async function act(app: App, work: () => Promise<unknown>) {
    hold(app.name, true)
    try { await work(); await apps.reload() }
    catch (e) { toast(e instanceof Error ? e.message : String(e)) }
    finally { hold(app.name, false) }
  }
  /** CasaOS answers at once and works on in the background, so stay busy until it says it is done. */
  async function finished(app: App, work: Power | 'uninstall', ask: () => Promise<unknown>) {
    if (app.kind !== 'app') return ask()
    let stops: (() => void)[] = []
    const done = new Promise<void>((resolve) => {
      const mine = (p: Record<string, any>) => { if (p['app:name'] === app.name) resolve() }
      const check = setInterval(() => {
        const now = list.current.find((a) => a.name === app.name)
        if (work === 'uninstall' ? !now : work === 'start' ? now?.status === 'running' : work === 'stop' && now?.status !== 'running') resolve()
      }, 1000)
      const limit = setTimeout(resolve, 90_000)
      stops = [listen(`app:${work}-end`, mine), listen(`app:${work}-error`, mine), () => clearInterval(check), () => clearTimeout(limit)]
    })
    try { await ask(); await done } finally { stops.forEach((stop) => stop()) }
  }
  const setPowerOf = (app: App, state: Power) => finished(app, state, () => (app.kind === 'app' ? compose : container).power(app.name, state))

  /** CasaOS's own page waits until a starting app answers. */
  function launchPage(app: App) {
    const detail = { id: app.name, name: app.name, title: { en_us: app.title }, icon: app.icon, app_type: app.kind === 'app' ? 'v2app' : app.kind, status: 'running', scheme: app.scheme || 'http', hostname: app.hostname || location.hostname, port: app.port, index: app.index ?? '', image: app.image }
    return `/#/launch?appDetailData=${encodeURIComponent(JSON.stringify(detail))}`
  }
  function openApp(app: App) {
    if (busy.has(app.name)) return
    if (app.kind === 'container') { toast('This app was not installed by CasaOS. Importing it opens in the classic interface.'); openClassic(); return }
    const url = appUrl(app, location.hostname), stopped = app.status !== 'running'
    if (!url && !stopped) { toast(`${app.title} has no web page to open.`); return }
    if (app.kind === 'link') { markNew(app.name, false); window.open(url, '_blank', 'noreferrer'); return }
    if (stopped) void act(app, () => setPowerOf(app, 'start'))
    if (url) window.open(stopped || fresh.includes(app.name) ? launchPage(app) : url, '_blank', stopped || fresh.includes(app.name) ? 'noopener' : 'noreferrer')
    markNew(app.name, false)
  }

  async function showTips(app: App) {
    const at = turn.current
    try {
      const tips = (await compose.get(app.name))?.store_info?.tips
      if (turn.current !== at) return
      open({ kind: 'tips', app, text: tips?.custom || appTitle(tips?.before_install, language(), '') }, tileOf(app.name))
    } catch (e) { toast((e as Error).message) }
  }
  async function openSettings(app: App) {
    const at = turn.current
    try {
      const yaml = await compose.yaml(app.name)
      if (typeof yaml !== 'string') throw new Error(`The settings of ${app.title} could not be read.`)
      if (turn.current === at) open({ kind: 'form', app, yaml: fromEngine(yaml) }, tileOf(app.name))
    } catch (e) { toast((e as Error).message) }
  }
  async function exportCompose(app: App) {
    try { saveFile(`${app.name}.yaml`, await container.exportCompose(app.name)) } catch (e) { toast((e as Error).message) }
  }
  const rebuild = (app: App) => act(app, async () => {
    const yaml = await container.exportCompose(app.name)
    if (typeof yaml !== 'string' || !yaml.trim()) throw new Error(`${app.title} could not be read, so nothing was changed.`)
    await container.archive(app.name)
    await compose.install(yaml)
  })
  const update = (app: App) => act(app, async () => { const r = await compose.update(app.name); if (r?.message) toast(r.message) })

  function appMenu(app: App, place: MenuPlace) {
    if (app.kind === 'container') return
    const running = app.status === 'running', v2 = app.kind === 'app', link = app.kind === 'link', waiting = busy.has(app.name)
    const items: (MenuItem | false)[] = [
      { label: t(running ? 'Open' : 'launch-and-open'), onSelect: () => openApp(app) },
      v2 && { label: t('Tips'), onSelect: () => void showTips(app) },
      v2 && { label: t('Setting'), disabled: waiting, onSelect: () => void openSettings(app) },
      link && { label: t('Setting'), onSelect: () => open({ kind: 'link', app }, tileOf(app.name)) },
      v2 && { label: t('Terminal & Logs'), onSelect: () => open({ kind: 'console', app }, tileOf(app.name)) },
      v2 && !app.uncontrolled && { label: t('Check then update'), disabled: waiting, onSelect: () => void update(app) },
      app.kind === 'v1app' && { label: t('Export as Compose'), onSelect: () => void exportCompose(app) },
      app.kind === 'v1app' && { label: t('Rebuild'), disabled: waiting, onSelect: () => void rebuild(app) },
      !link && running && { label: t('Restart'), disabled: waiting, onSelect: () => void act(app, () => setPowerOf(app, 'restart')) },
      !link && { label: t(running ? 'Stop' : 'Start'), disabled: waiting, onSelect: () => void act(app, () => setPowerOf(app, running ? 'stop' : 'start')) },
      link ? { label: t('Delete'), danger: true, onSelect: () => void act(app, () => apps.saveLinks((links) => links.filter((l) => l.name !== app.name))) }
        : { label: t('Uninstall'), danger: true, disabled: waiting, onSelect: () => open({ kind: 'uninstall', app }, tileOf(app.name)) },
    ]
    setPopup({ place, label: app.title, items: items.filter((i): i is MenuItem => Boolean(i)) })
  }

  function homeMenu(e: React.MouseEvent) {
    if ((e.target as Element).closest('input,select,a')) return
    e.preventDefault()
    setPopup({ place: { x: e.clientX, y: e.clientY }, label: 'Home', items: [{ label: t('Change wallpaper'), onSelect: () => open({ kind: 'wallpaper' }, null) }] })
  }

  const shown = (name: string) => !choices.hidden.has(name)
  const title = !panel ? '' : { console: panel.kind === 'console' && panel.app ? panel.app.title : t('Terminal & Logs'), store: t('App Store'), form: panel.kind === 'form' && panel.app ? panel.app.title : t('Custom Install'), settings: t('Settings'), account: t('Account'), wallpaper: t('Change wallpaper'), usage: t('System Status'), usb: 'USB', link: t(panel.kind === 'link' && panel.app ? 'Set External Link/APP' : 'Add External Link/APP'), uninstall: t('Attention'), tips: t('Tips') }[panel.kind]
  const legacyShown = settings.existing_apps_switch && apps.legacy.length > 0

  return <>
    <div id="stage" onContextMenu={homeMenu}>
      <main className="home">
        <div className="device glass"><i />{location.hostname}</div>
        {shown('clock') && <Clock />}
        {settings.search_switch && <form className="search glass" role="search" onSubmit={(e) => { e.preventDefault(); const text = search.current!.value; if (text.trim()) window.open(searchUrl(settings.search_engine, text), '_blank', 'noreferrer') }}><Icon name="search" /><input ref={search} type="search" placeholder={t('Search...')} aria-label={t('Search...')} /></form>}
        <div className="widgets">
          {shown('cpu') && <StatusWidget live={live} onUsage={(from) => open({ kind: 'usage' }, from)} />}
          {shown('disks') && <StorageWidget live={live} onUsb={(from) => open({ kind: 'usb' }, from)} onStorage={openClassic} />}
          {shown('network') && <NetworkWidget live={live} />}
        </div>
        <NoticeCards state={notices} onStorage={openClassic} />
        <section>
          <div className="apps-head"><h1>{t('Apps')}</h1><div>
            <button className="round" aria-label={t('Widgets Settings')} onClick={(e) => setPopup({ place: placeFrom(e), label: t('Widgets Settings'), body: 'widgets' })}><Icon name="sliders" /></button>
            <button className="round" aria-label="Add an app" onClick={(e) => { const from = e.currentTarget; setPopup({ place: placeFrom(e), label: 'Add an app', items: [{ label: t('App Store'), onSelect: () => open({ kind: 'store' }, from) }, { label: t('Custom Install APP'), onSelect: () => open({ kind: 'form' }, from) }, { label: t('Add External Link/APP'), onSelect: () => open({ kind: 'link' }, from) }] }) }}><Icon name="plus" /></button></div></div>
          {apps.failed && <p role="alert" className="notice">The app list is not answering. HomeOS keeps trying.</p>}
          {!apps.loading && !apps.apps.length && <p className="quiet">No apps yet. Open the App Store to install one.</p>}
          <AppGrid apps={apps.apps} busy={busy} label={t('Apps')} onOpen={openApp} onMenu={appMenu} onMove={apps.move} onDrop={(name) => void apps.saveOrder(name)} />
        </section>
        {legacyShown && <section><div className="apps-head"><h1>Older apps</h1></div><AppGrid apps={apps.legacy} busy={busy} label="Older apps" onOpen={openApp} onMenu={appMenu} /></section>}
        {settings.recommend_switch && <Recommended apps={apps.apps} onSyncthing={(app) => (app ? openApp(app) : open({ kind: 'store', first: 'syncthing' }, null))} />}
        <footer>{settings.rss_switch && <div className="news"><News /></div>}
          <span>Built on CasaOS, made by IceWhale and its community</span>
          <nav aria-label="CasaOS community">
            <a href="https://github.com/IceWhaleTech/CasaOS/issues/new/choose" target="_blank" rel="noreferrer" title={t('Submit a feedback or report an issue')} aria-label={t('Submit a feedback or report an issue')}><Icon name="bug" /></a>
            <a href="https://discord.gg/knqAbbBbeX" target="_blank" rel="noreferrer" title={t('Join Discord')} aria-label={t('Join Discord')}><Icon name="chat" /></a>
            <a href="https://github.com/IceWhaleTech/CasaOS" target="_blank" rel="noreferrer" title={t('Visit our Github')} aria-label={t('Visit our Github')}><Icon name="code" /></a>
            <button title={t('Share CasaOS')} aria-label={t('Share CasaOS')} onClick={() => { void navigator.clipboard?.writeText('https://www.casaos.io').then(() => toast('The CasaOS link is copied.')).catch(() => toast('https://www.casaos.io')); if (!navigator.clipboard) toast('https://www.casaos.io') }}><Icon name="share" /></button>
          </nav></footer>
      </main>
    </div>
    <Dock label="Dock" items={[
      { label: t('Files'), icon: <img src={`${import.meta.env.BASE_URL}icons/files.svg`} alt="" />, note: CLASSIC, onOpen: openClassic },
      { label: t('App Store'), icon: <img src={`${import.meta.env.BASE_URL}icons/appstore.svg`} alt="" />, onOpen: (from) => open({ kind: 'store' }, from) },
      { label: t('Account'), icon: <Icon name="user" />, onOpen: (from) => open({ kind: 'account' }, from), divider: true },
      { label: t('Settings'), icon: <Icon name="gear" />, onOpen: (from) => open({ kind: 'settings' }, from) },
      { label: t('Terminal & Logs'), icon: <Icon name="terminal" />, onOpen: (from) => open({ kind: 'console' }, from) },
    ]} />
    {panel && <Window key={turn.current} title={title} origin={origin} tall={panel.kind === 'store' || panel.kind === 'console'} steady={panel.kind === 'console'} mayClose={() => guard.current?.() ?? true} wide={panel.kind === 'form' || panel.kind === 'usage' || panel.kind === 'wallpaper'} onClosed={() => setPanel(undefined)}>
      {panel.kind === 'settings' && <SettingsPanel hasLegacy={apps.legacy.length > 0} onWallpaper={() => open({ kind: 'wallpaper' }, null)} onPower={(kind) => { setPanel(undefined); setPower(kind) }} />}
      {panel.kind === 'account' && <AccountPanel />}
      {panel.kind === 'form' && <AppSettings yaml={panel.yaml} name={panel.app?.name} guard={guard} />}
      {panel.kind === 'console' && <Console app={panel.app} />}
      {panel.kind === 'store' && <Store notices={notices.notices} first={panel.first} onCustom={(yaml) => open({ kind: 'form', yaml }, null)} onForget={notices.dismiss} onOpen={(id) => {
        const app = apps.apps.find((a) => a.storeAppId === id || a.name === id)
        if (app) openApp(app); else toast('That app is still being added. Try again in a moment.')
      }} />}
      {panel.kind === 'wallpaper' && <WallpaperPanel />}
      {panel.kind === 'usage' && <UsagePanel />}
      {panel.kind === 'usb' && <UsbPanel live={live} />}
      {panel.kind === 'tips' && <Tips name={panel.app.name} text={panel.text} />}
      {panel.kind === 'link' && <LinkForm app={panel.app} taken={apps.apps.map((a) => a.name)} onSave={async (link) => {
        const saved = { ...link, app_type: 'LinkApp', status: 'running' }, at = turn.current
        // Older links also carry `host` and `type`, which the original interface would put back over the new address.
        await apps.saveLinks((links) => (panel.app ? links.map((l) => (l.name === link.name ? saved : l)) : [...links, saved]))
        if (!panel.app) markNew(link.name, true)
        if (turn.current === at) setPanel(undefined)
      }} />}
      {panel.kind === 'uninstall' && <Uninstall app={panel.app} onCancel={() => setPanel(undefined)} onConfirm={(deleteData) => {
        const { app } = panel
        setPanel(undefined); markNew(app.name, false)
        void act(app, () => finished(app, 'uninstall', () => (app.kind === 'app' ? compose : container).uninstall(app.name, deleteData)))
      }} />}
    </Window>}
    {popup && <Menu place={popup.place} label={popup.label} items={popup.items} onClose={() => setPopup(undefined)}>{popup.body === 'widgets' && <WidgetSwitches choices={choices} />}</Menu>}
    {power && <PowerScreen kind={power} />}
    <span className="sr" aria-live="off">{isMac() ? 'Option' : 'Alt'} with left or right arrow moves the focused app.</span>
  </>
}

function LinkForm({ app, taken, onSave }: { app?: App; taken: string[]; onSave: (link: { hostname: string; name: string; icon: string }) => Promise<void> }) {
  const [error, setError] = useState('')
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget), get = (k: string) => String(form.get(k) ?? '').trim()
    const link = { hostname: get('url'), name: app?.name ?? get('name'), icon: get('icon') }
    if (!/^(https?:)?\/\/[^/\s]+/i.test(link.hostname)) { setError('Start the address with http:// or https://'); return }
    if (!app && taken.includes(link.name)) { setError(`There is already an app called ${link.name}.`); return }
    try { await onSave(link) } catch (x) { setError((x as Error).message) }
  }
  return <form onSubmit={submit}>
    <label className="field">URL<input name="url" required autoFocus defaultValue={app?.hostname ?? 'http://'} /></label>
    <label className="field">{t('Name')}<input name="name" required disabled={Boolean(app)} defaultValue={app?.name} /></label>
    <label className="field">{t('Icon URL')}<input name="icon" defaultValue={app?.icon} /></label>
    {error && <p role="alert" className="error">{error}</p>}
    <button className="pill big">{t('Save')}</button>
  </form>
}

function Uninstall({ app, onCancel, onConfirm }: { app: App; onCancel: () => void; onConfirm: (deleteData: boolean) => void }) {
  const [deleteData, setDeleteData] = useState(false)
  return <><p>Uninstall {app.title}?</p>
    <label className="check"><input type="checkbox" checked={deleteData} onChange={(e) => setDeleteData(e.target.checked)} />Also delete its data and settings. This cannot be undone.</label>
    <div className="actions"><button className="pill quiet-pill" onClick={onCancel}>{t('Cancel')}</button><button className="pill danger-pill" onClick={() => onConfirm(deleteData)}>{t('Uninstall')}</button></div></>
}

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import { api, compose, listen, onReconnect, read } from '../api/engine'
import type { Notices } from '../home/notices'
import { language, t, useLanguage } from '../i18n'
import { halt, send } from '../motion/driver'
import { Spring } from '../motion/spring'
import { Icon } from '../ui/Icon'
import { Rich } from '../ui/Rich'
import { archName, findApps, memoryNeeded, movePorts, portsInUse, readStore, runsHere, type Port, type StoreApp } from './store'
import { Sources } from './Sources'

const BASE = '/v2/app_management'
const FALLBACK = `${import.meta.env.BASE_URL}icons/default.svg`
const MAKERS = [['All', 'All'], ['official', 'Official'], ['by_casaos', 'CasaOS'], ['community', 'Community']] as const
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))
const plain = (word: string) => word.charAt(0) + word.slice(1).toLowerCase()

/** The list is several megabytes, so it is kept, shown at once next time, and refreshed behind. */
let kept: { data: any; featured: string[] } | undefined

const Picture = ({ src, className }: { src: string; className: string }) => (
  <img className={className} src={src || FALLBACK} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false}
    onError={(e) => { if (!e.currentTarget.src.endsWith(FALLBACK)) e.currentTarget.src = FALLBACK }} />
)

async function fileOf(app: StoreApp): Promise<string> {
  const yaml = await api.get(`${BASE}/apps/${encodeURIComponent(app.id)}/compose`, { Accept: 'application/yaml' })
  if (typeof yaml !== 'string') throw new Error(t('There was an error installing the application, please try again!'))
  return yaml
}

type Asking = { id: string; tips?: string; ports?: Port[] }

export function Store({ notices, first, onOpen, onCustom, onForget }: { notices: Notices; first?: string; onOpen: (id: string) => void; onCustom: (yaml?: string) => void; onForget: (id: string) => void }) {
  useLanguage()
  const [store, setStore] = useState(kept), [failed, setFailed] = useState(false), [arch, setArch] = useState('')
  const [search, setSearch] = useState(''), [category, setCategory] = useState('All'), [maker, setMaker] = useState('All'), [made, setMade] = useState<ReadonlySet<string>>()
  const [detail, setDetail] = useState<{ id: string; from?: DOMRect }>(), [sources, setSources] = useState(false)
  const [asking, setAsking] = useState<Asking>(), [starting, setStarting] = useState<ReadonlySet<string>>(new Set()), [errors, setErrors] = useState<Record<string, string>>({})
  const list = useRef<HTMLDivElement>(null), file = useRef('')

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const [data, best] = await Promise.all([read(`${BASE}/apps`), read(`${BASE}/apps?recommend=true`).catch(() => undefined)])
      if (!data?.list) throw new Error('The store is not ready')
      kept = { data, featured: Object.keys(best?.list ?? {}) }
      setStore(kept)
    } catch { setFailed(true) }
  }, [])
  const hold = (id: string, on: boolean) => setStarting((s) => { const next = new Set(s); if (on) next.add(id); else next.delete(id); return next })

  useEffect(() => {
    void load()
    void read('/v1/sys/hardware').then((h) => setArch(h?.arch ?? '')).catch(() => {})
    const stops = [
      listen('app:install-end', (p) => { hold(p['app:name'], false); void load() }),
      listen('app:install-error', (p) => hold(p['app:name'], false)),
      listen('app:uninstall-end', () => void load()),
      onReconnect(() => { setStarting(new Set()); void load() }),
    ]
    return () => stops.forEach((stop) => stop())
  }, [load])
  useEffect(() => {
    let on = true
    setMade(undefined)
    if (maker !== 'All') void read(`${BASE}/apps?author_type=${maker}`).then((d) => { if (on) setMade(new Set(Object.keys(d?.list ?? {}))) }).catch(() => { if (on) setMaker('All') })
    return () => { on = false }
  }, [maker])

  const lang = language()
  const { apps, installed } = useMemo(() => readStore(store?.data, lang), [store, lang])
  const categories = useMemo(() => ['All', ...[...new Set(apps.map((a) => a.category).filter(Boolean))].sort()], [apps])
  const found = useMemo(() => findApps(apps, { search, category, only: made }), [apps, search, category, made])
  const featured = useMemo(() => (store?.featured ?? []).flatMap((id) => apps.find((a) => a.id === id) ?? []), [apps, store])
  const shown = apps.find((a) => a.id === detail?.id)

  useEffect(() => { if (first && apps.length) setDetail((d) => d ?? { id: first }) }, [first, apps.length > 0])

  function show(app: StoreApp, from?: Element | null) {
    setDetail({ id: app.id, from: from?.getBoundingClientRect() })
  }
  async function send_(app: StoreApp, yaml: string) {
    file.current = yaml
    try { await compose.install(yaml, true) }
    catch (e) {
      hold(app.id, false)
      const ports = e instanceof ApiError ? portsInUse(e.body) : []
      if (!ports.length) throw e
      setAsking({ id: app.id, ports }); setDetail((d) => (d?.id === app.id ? d : { id: app.id }))
    }
  }
  async function install(app: StoreApp, sure: boolean, moves?: (Port & { to: string })[]) {
    setErrors(({ [app.id]: _, ...rest }) => rest); onForget(app.id)
    if (!sure && app.tips) { setAsking({ id: app.id, tips: app.tips }); setDetail((d) => (d?.id === app.id ? d : { id: app.id })); return }
    setAsking(undefined); hold(app.id, true)
    try {
      const yaml = moves ? movePorts(file.current, moves) : await fileOf(app)
      await send_(app, yaml)
    } catch (e) { hold(app.id, false); setErrors((x) => ({ ...x, [app.id]: reason(e) })) }
  }

  async function customize(app: StoreApp) {
    try { onCustom(await fileOf(app)) } catch (e) { setErrors((x) => ({ ...x, [app.id]: reason(e) })) }
  }
  const problem = (id: string) => errors[id] ?? notices[id]?.error
  const button = (app: StoreApp) => {
    const notice = notices[app.id], busy = notice ? notice.error === undefined : starting.has(app.id)
    if (busy) return <div className="getting" role="progressbar" aria-label={t('Installing {title}', { title: app.title })} aria-valuenow={notice?.progress ?? 0}><i style={{ transform: `scaleX(${(notice?.progress ?? 0) / 100})` }} /><span>{notice?.progress ? `${Math.round(notice.progress)}%` : '…'}</span></div>
    if (installed.includes(app.id)) return <button className="pill quiet-pill" onClick={() => onOpen(app.id)}>{t('Open')}</button>
    const fits = runsHere(app, arch)
    return <button className="pill" disabled={!fits} title={fits ? undefined : t('Not compatible with {arch} devices.', { arch: archName(arch) })} onClick={() => void install(app, false)}>{t('Install')}</button>
  }

  if (!store) return failed
    ? <div className="store-empty"><p>The App Store is not answering. It may still be starting.</p><button className="pill" onClick={() => void load()}>Try again</button></div>
    : <div className="store-empty" aria-busy="true"><p className="quiet">Loading apps…</p></div>

  return (
    <div className="store">
      <div ref={list} className="store-list" data-testid="store-list" inert={Boolean(detail)}>
        <div className="store-bar">
          <label className="store-search"><Icon name="search" /><input type="search" value={search} placeholder={t('Search an app...')} aria-label={t('Search an app...')} onChange={(e) => setSearch(e.target.value)} /></label>
          <select aria-label="Made by" value={maker} onChange={(e) => setMaker(e.target.value)}>{MAKERS.map(([value, name]) => <option key={value} value={value}>{value === 'All' ? 'Made by anyone' : name}</option>)}</select>
          <button className="value" aria-expanded={sources} onClick={() => setSources(!sources)}>Sources</button>
          <button className="value" onClick={() => onCustom()}>{t('Custom Install')}</button>
        </div>
        {sources && <Sources onChanged={() => void load()} />}
        <div className="chips">{categories.map((c) => <button key={c} aria-pressed={c === category} onClick={() => setCategory(c)}>{c}</button>)}</div>
        {!search && category === 'All' && maker === 'All' && featured.length > 0 && <section>
          <h3>{t('Featured Apps')}</h3>
          <div className="features">{featured.map((app) => <button key={app.id} className="feature" onClick={() => show(app)}><Picture className="feature-pic" src={app.picture} /><b>{app.title}</b><small>{app.tagline}</small></button>)}</div>
        </section>}
        {!found.length && <p className="quiet">{maker !== 'All' && !made ? 'Loading apps…' : 'No apps match. Try fewer words or another category.'}</p>}
        <div className="store-apps">
          {found.map((app) => (
            <div key={app.id} className="store-app" data-testid="store-app" data-store={app.id}>
              <button className="store-open" aria-label={app.title} onClick={(e) => show(app, e.currentTarget.querySelector('img'))}><Picture className="store-icon" src={app.icon} /><span><b>{app.title}</b><small>{app.tagline}</small></span></button>
              <div className="store-foot"><small className={problem(app.id) ? 'bad' : ''}>{problem(app.id) ?? app.category}</small>{button(app)}</div>
            </div>
          ))}
        </div>
      </div>
      {detail && shown && <Detail key={detail.id} app={shown} from={detail.from} arch={arch} list={list} button={asking?.id === shown.id ? null : button(shown)} problem={problem(shown.id)} onCustom={() => void customize(shown)}
        onClosed={() => { setDetail(undefined); setAsking(undefined) }}>
        {asking?.id === shown.id && <Ask key={asking.ports ? 'ports' : 'tips'} asking={asking} onCancel={() => setAsking(undefined)} onInstall={(moves) => void install(shown, true, moves)} />}
      </Detail>}
    </div>
  )
}

function Ask({ asking, onCancel, onInstall }: { asking: Asking; onCancel: () => void; onInstall: (moves?: (Port & { to: string })[]) => void }) {
  const [to, setTo] = useState(() => (asking.ports ?? []).map((p) => String(Number(p.port) < 65535 ? Number(p.port) + 1 : 8080)))
  const [error, setError] = useState('')
  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!asking.ports) { onInstall(); return }
    if (to.some((v) => !/^\d+$/.test(v) || Number(v) < 1 || Number(v) > 65535)) { setError('A port is a number from 1 to 65535.'); return }
    onInstall(asking.ports.map((p, i) => ({ ...p, to: to[i]! })))
  }
  return (
    <form className="inline" onSubmit={submit}>
      {asking.tips && <><h3>{t('Tips')}</h3><Rich text={asking.tips} /></>}
      {asking.ports && <><p>Another app already uses {asking.ports.length > 1 ? 'these ports' : 'this port'}. Pick a different one.</p>
        {asking.ports.map((p, i) => <label key={p.port + p.protocol} className="field">Instead of port {p.port}{p.protocol === 'udp' ? ' (UDP)' : ''}<input inputMode="numeric" value={to[i]} onChange={(e) => setTo(to.map((v, n) => (n === i ? e.target.value.trim() : v)))} /></label>)}</>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions"><button type="button" className="pill quiet-pill" onClick={onCancel}>{t('Cancel')}</button><button className="pill">{t('Install')}</button></div>
    </form>
  )
}

/** The app's icon travels from its place in the list to the top of the page, and back again. */
function Detail({ app, from, arch, list, button, problem, onCustom, onClosed, children }: { app: StoreApp; from?: DOMRect; arch: string; list: React.RefObject<HTMLDivElement | null>; button: React.ReactNode; problem?: string; onCustom: () => void; onClosed: () => void; children: React.ReactNode }) {
  const page = useRef<HTMLElement>(null), icon = useRef<HTMLDivElement>(null), back = useRef<HTMLButtonElement>(null)
  const spring = useRef<Spring>(null), start = useRef(from), closed = useRef(onClosed)
  closed.current = onClosed
  const [memory, setMemory] = useState<number>(), [zoom, setZoom] = useState<string>()
  const card = () => list.current?.querySelector<HTMLElement>(`[data-store="${CSS.escape(app.id)}"] .store-open`)

  useLayoutEffect(() => {
    const el = page.current!, pic = icon.current!, below = list.current
    const draw = (p: number) => {
      const q = Math.max(0, Math.min(1, p)), a = start.current
      el.style.setProperty('--in', String(Math.max(0, (q - 0.3) / 0.7)))
      if (below) below.style.opacity = String(Math.max(0, 1 - q * 2.5)) // gone before the page's words arrive
      if (!a || p === 1) { pic.style.transform = ''; return }
      pic.style.transform = ''
      const b = pic.getBoundingClientRect()
      pic.style.transform = `translate(${(a.left - b.left) * (1 - p)}px,${(a.top - b.top) * (1 - p)}px) scale(${1 + (a.width / b.width - 1) * (1 - p)})`
    }
    const s = spring.current = new Spring(0, { stiffness: 260, damping: 27, precision: 0.001, onChange: draw })
    s.onRest = () => { if (s.target === 0) closed.current() }
    s.jump(0); send(s, 1)
    back.current?.focus({ preventScroll: true })
    return () => { halt(s); if (below) below.style.opacity = '' }
  }, [])
  useEffect(() => {
    let on = true
    void read(`${BASE}/apps/${encodeURIComponent(app.id)}/compose`).then((d) => { if (on) setMemory(memoryNeeded(d?.compose, app.id)) }).catch(() => {})
    return () => { on = false }
  }, [app.id])

  function leave() {
    const to = card(), box = to?.querySelector('img')?.getBoundingClientRect(), view = list.current?.getBoundingClientRect()
    start.current = box && view && box.bottom > view.top && box.top < view.bottom ? box : undefined
    page.current!.inert = true
    send(spring.current!, 0)
    if (list.current) list.current.inert = false
    to?.focus({ preventScroll: true })
  }
  const facts = [[plain(t('CATEGORY')), app.category], [plain(t('DEVELOPER')), app.developer], [plain(t('MEMORY')), memory && `${memory} MB`]].filter(([, v]) => v)
  return (
    <article ref={page} className="store-detail" aria-label={app.title}>
      <button ref={back} className="value store-back" onClick={leave}><Icon name="back" />{t('Back')}</button>
      <div className="store-top"><div ref={icon} className="store-big"><Picture className="" src={app.icon} /></div>
        <div className="fades"><h3>{app.title}</h3><p>{app.tagline}</p><div className="store-do">{button}{button && <button className="value" onClick={onCustom}>{t('Custom Install')}</button>}</div></div></div>
      <div className="fades">
        {!runsHere(app, arch) && <p className="bad">{t('Not compatible with {arch} devices.', { arch: archName(arch) })}</p>}
        {problem && <p role="alert" className="error">{problem}</p>}
        {children}
        {app.screenshots.length > 0 && <div className="shots">{app.screenshots.map((s, i) => <button key={s} aria-label={`Screenshot ${i + 1}`} onClick={() => setZoom(s)}><img src={s} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.parentElement!.hidden = true }} /></button>)}</div>}
        <dl className="facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <Rich text={app.description} />
      </div>
      {zoom && <button className="zoom" autoFocus aria-label={t('Close')} onClick={() => setZoom(undefined)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setZoom(undefined) } }}><img src={zoom} alt="" referrerPolicy="no-referrer" /></button>}
    </article>
  )
}

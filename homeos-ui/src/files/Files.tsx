import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { listen, onReconnect, read } from '../api/engine'
import { t } from '../i18n'
import { size } from '../home/Widgets'
import { Icon } from '../ui/Icon'
import { toast } from '../ui/toast'
import { UploadError, arrange, crumbs, download, files, inFolder, parentOf, upload, type Entry, type Folder, type Order } from './files'

interface Sending { name: string; part: number; stop: AbortController }
type Asking = { kind: 'folder' } | { kind: 'rename'; entry: Entry } | { kind: 'delete'; paths: string[] } | { kind: 'replace'; name: string; answer: (yes: boolean) => void }
type Viewing = { entry: Entry; url: string; view: string } | { entry: Entry; text: string }
const say = (e: unknown) => toast((e as Error).message)

export function Files({ guard, start }: { guard: RefObject<(() => boolean) | undefined>; start?: string }) {
  const [path, setPath] = useState(start ?? '/DATA'), [folder, setFolder] = useState<Folder>(), [error, setError] = useState(''), [places, setPlaces] = useState<{ name: string; path: string }[]>([])
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set()), [search, setSearch] = useState(''), [order, setOrder] = useState<Order>('name'), [hidden, setHidden] = useState(false)
  const [held, setHeld] = useState<{ what: 'copy' | 'move'; paths: string[] }>(), [asking, setAsking] = useState<Asking>(), [viewing, setViewing] = useState<Viewing>(), [sending, setSending] = useState<Sending[]>([]), [over, setOver] = useState(false), [working, setWorking] = useState(0)
  const input = useRef<HTMLInputElement>(null), at = useRef(path); at.current = path

  const load = useCallback(async () => {
    const wanted = at.current
    try { const got = await files.list(wanted); if (at.current === wanted) { setFolder(got); setError('') } } catch (e) { if (at.current === wanted) { setFolder(undefined); setError((e as Error).message) } }
  }, [])
  useEffect(() => { void load() }, [path, load])
  useEffect(() => {
    void files.places().then((p) => { setPlaces(p); if (!start && !p.some((x) => x.path === '/DATA')) go(p[0]?.path ?? '/') }).catch(() => {})
    const stops = [listen('homeos:files', (p) => { setWorking((n) => Math.max(0, n - 1)); if (p.error) toast(p.error); void load() }), onReconnect(() => { setWorking(0); void load() })]
    return () => stops.forEach((stop) => stop())
  }, [load, start])
  const live = useRef<Sending[]>([]); live.current = sending
  useEffect(() => { guard.current = () => { if (live.current.length) { toast('Files are still being uploaded. Stop them first, or wait.'); return false } return true }; return () => { guard.current = undefined } }, [guard])

  function go(next: string) { at.current = next; setPath(next); setChosen(new Set()); setSearch(''); setAsking(undefined); setViewing(undefined); setFolder(undefined) }
  const shown = useMemo(() => arrange(folder?.content ?? [], { search, order, hidden }), [folder, search, order, hidden])
  const pick = (p: string) => setChosen((now) => { const next = new Set(now); if (!next.delete(p)) next.add(p); return next })
  const picked = [...chosen], single = picked.length === 1 ? folder?.content.find((e) => e.path === picked[0]) : undefined
  const run = async (work: () => Promise<unknown>) => { try { await work(); setAsking(undefined); setChosen(new Set()); await load() } catch (e) { say(e) } }
  const slow = (what: 'copy' | 'move' | 'delete', paths: string[], to?: string) => run(async () => { setWorking((n) => n + 1); try { await files.change(what, paths, to) } catch (e) { setWorking((n) => n - 1); throw e } if (what !== 'delete') setHeld(undefined) })

  async function open(entry: Entry) {
    if (entry.is_dir) return go(entry.path)
    try {
      const { url, view } = await files.address(entry.path)
      if (view === 'application/pdf') { window.open(url, '_blank', 'noopener'); return }
      setViewing(view ? { entry, url, view } : { entry, text: await files.text(entry.path) })
    } catch (e) { say(e) }
  }
  async function send(list: File[]) {
    const to = path
    await read('/v1/users/current').catch(() => {}) // renews the sign-in before a long upload
    for (const file of list) {
      const one: Sending = { name: file.name, part: 0, stop: new AbortController() }
      setSending((s) => [...s, one])
      const attempt = (replace: boolean) => upload(file, inFolder(to, file.name), replace, (part) => setSending((s) => s.map((x) => (x.stop === one.stop ? { ...x, part } : x))), one.stop.signal)
      try {
        await attempt(false).catch(async (e) => {
          if (!(e instanceof UploadError) || e.status !== 409) throw e
          if (await new Promise<boolean>((answer) => setAsking({ kind: 'replace', name: file.name, answer }))) await attempt(true)
        })
      } catch (e) { say(e) } finally { setSending((s) => s.filter((x) => x.stop !== one.stop)); void load() }
    }
  }
  const drop = (e: React.DragEvent) => { e.preventDefault(); setOver(false); const list = [...e.dataTransfer.items].filter((i) => i.kind === 'file' && !i.webkitGetAsEntry()?.isDirectory).flatMap((i) => i.getAsFile() ?? []); if (list.length < e.dataTransfer.items.length) toast('Folders cannot be uploaded yet. Upload the files inside.'); if (folder?.writable) void send(list) }

  if (viewing) return <Viewer viewing={viewing} writable={Boolean(folder?.writable)} onBack={() => { setViewing(undefined); void load() }} />
  const can = folder?.writable
  return <div className="files" onDragOver={(e) => { e.preventDefault(); if (can) setOver(true) }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }} onDrop={drop} data-over={over || undefined}>
    <div className="chips" role="group" aria-label="Places">{places.map((p) => <button key={p.path} aria-pressed={p.path === '/' ? path === '/' : path === p.path || path.startsWith(`${p.path}/`)} onClick={() => go(p.path)}>{p.name}</button>)}</div>
    <div className="files-bar">
      <button className="round" aria-label="Up one folder" disabled={path === '/'} onClick={() => go(parentOf(path))}><Icon name="back" /></button>
      <nav aria-label="Folder">{crumbs(path).map((c, i, all) => <button key={c.path} aria-current={i === all.length - 1 || undefined} onClick={() => go(c.path)}>{c.name}</button>)}</nav>
      <input type="search" aria-label="Filter this folder" placeholder="Filter" value={search} onChange={(e) => setSearch(e.target.value)} />
      <select aria-label="Sort by" value={order} onChange={(e) => setOrder(e.target.value as Order)}><option value="name">Name</option><option value="modified">Newest</option><option value="size">Largest</option></select>
    </div>
    <div className="files-tools">
      {picked.length ? <><span>{picked.length} selected</span>
        {single && <button className="value" onClick={() => void download(single.path).catch(say)}>Download</button>}
        {can && single && <button className="value" onClick={() => setAsking({ kind: 'rename', entry: single })}>Rename</button>}
        <button className="value" onClick={() => { setHeld({ what: 'copy', paths: picked }); setChosen(new Set()) }}>Copy</button>
        {can && <button className="value" onClick={() => { setHeld({ what: 'move', paths: picked }); setChosen(new Set()) }}>Move</button>}
        {can && <button className="value danger" onClick={() => setAsking({ kind: 'delete', paths: picked })}>{t('Delete')}</button>}
        <button className="value" onClick={() => setChosen(new Set())}>Clear</button></>
        : <>{can && <><button className="pill" onClick={() => input.current!.click()}>Upload</button><button className="value" onClick={() => setAsking({ kind: 'folder' })}>New folder</button></>}
          {folder && !can && <span>You can look at this part of the server, but not change it.</span>}
          <label className="files-hidden"><input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> Hidden files</label></>}
      <input ref={input} type="file" multiple hidden data-testid="upload" onChange={(e) => { void send([...e.target.files!]); e.target.value = '' }} />
    </div>
    {held && <div className="inline files-ask"><span>{held.paths.length} {held.paths.length === 1 ? 'item' : 'items'} to {held.what}. Open the folder where it should go.</span><span className="buttons"><button className="value" onClick={() => setHeld(undefined)}>{t('Cancel')}</button><button className="pill" disabled={!can} onClick={() => void slow(held.what, held.paths, path)}>{held.what === 'copy' ? 'Copy here' : 'Move here'}</button></span></div>}
    {(asking?.kind === 'folder' || asking?.kind === 'rename') && <form className="inline files-ask" onSubmit={(e) => { e.preventDefault(); const name = String(new FormData(e.currentTarget).get('name')).trim(); void run(() => (asking.kind === 'folder' ? files.makeFolder(path, name) : files.rename(asking.entry.path, name))) }}>
      <input name="name" aria-label={asking.kind === 'folder' ? 'Folder name' : 'New name'} required autoFocus maxLength={200} defaultValue={asking.kind === 'rename' ? asking.entry.name : ''} /><span className="buttons"><button type="button" className="value" onClick={() => setAsking(undefined)}>{t('Cancel')}</button><button className="pill">{asking.kind === 'folder' ? 'Create' : 'Rename'}</button></span></form>}
    {asking?.kind === 'delete' && <div className="inline files-ask" role="alertdialog" aria-label="Delete"><span>Delete {asking.paths.length === 1 ? `“${asking.paths[0]!.split('/').pop()}”` : `${asking.paths.length} items`} for good? This cannot be undone.</span><span className="buttons"><button className="value" autoFocus onClick={() => setAsking(undefined)}>{t('Cancel')}</button><button className="pill danger-pill" onClick={() => void slow('delete', asking.paths)}>Delete for good</button></span></div>}
    {asking?.kind === 'replace' && <div className="inline files-ask" role="alertdialog" aria-label="Replace"><span>“{asking.name}” is already here. Replace it?</span><span className="buttons"><button className="value" autoFocus onClick={() => { asking.answer(false); setAsking(undefined) }}>Keep the old one</button><button className="pill" onClick={() => { asking.answer(true); setAsking(undefined) }}>Replace</button></span></div>}
    {sending.map((s) => <div key={s.name} className="upload"><span>{s.name}</span><progress aria-label={`Uploading ${s.name}`} value={s.part} /><button className="value" onClick={() => s.stop.abort()}>Stop</button></div>)}
    {working > 0 && <p className="quiet small" role="status">Working on it…</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {!folder && !error && <p className="quiet">{t('Loading')}…</p>}
    <ul className="file-list" aria-label="Files">{shown.map((e) => <li key={e.path} data-chosen={chosen.has(e.path) || undefined}>
      <input type="checkbox" aria-label={`Select ${e.name}`} checked={chosen.has(e.path)} onChange={() => pick(e.path)} />
      <button onClick={() => void open(e)}><Icon name={e.is_dir ? 'folder' : 'file'} /><b>{e.name}</b><small>{e.is_dir ? '' : size(e.size)}</small><small>{new Date(e.modified).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</small></button></li>)}</ul>
    {folder && !shown.length && <p className="quiet">{search ? 'Nothing here has that name.' : folder.content.length ? 'Only hidden files are in here.' : can ? 'This folder is empty. Drop files here to upload them.' : 'This folder is empty.'}</p>}
    {folder?.more && <p className="quiet small">Only the first 5000 are shown.</p>}
  </div>
}

function Viewer({ viewing, writable, onBack }: { viewing: Viewing; writable: boolean; onBack: () => void }) {
  const { entry } = viewing, first = 'text' in viewing ? viewing.text : '', [saved, setSaved] = useState(first), [text, setText] = useState(first), [busy, setBusy] = useState(false), [sure, setSure] = useState(false)
  async function save() { setBusy(true); try { await files.save(entry.path, text); setSaved(text); toast('Saved.') } catch (e) { say(e) } setBusy(false) }
  return <div className="viewer">
    <div className="files-bar"><button className="round" aria-label="Back to the folder" onClick={() => { if (text !== saved && !sure) { setSure(true); return } onBack() }}><Icon name="back" /></button><b>{entry.name}</b><button className="value" onClick={() => void download(entry.path).catch(say)}>Download</button>
      {'text' in viewing && writable && <button className="pill" disabled={busy || text === saved} onClick={() => void save()}>{t('Save')}</button>}</div>
    {sure && text !== saved && <p role="alert" className="error">Your changes are not saved. Press back again to drop them.</p>}
    {'text' in viewing ? <textarea aria-label={entry.name} readOnly={!writable} spellCheck={false} value={text} onChange={(e) => { setText(e.target.value); setSure(false) }} />
      : viewing.view.startsWith('image/') ? <img src={viewing.url} alt={entry.name} /> : viewing.view.startsWith('video/') ? <video src={viewing.url} controls autoPlay /> : <audio src={viewing.url} controls autoPlay />}
  </div>
}

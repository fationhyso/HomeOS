import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiError } from '../api/client'
import { compose, read } from '../api/engine'
import { language, t } from '../i18n'
import { portsInUse } from '../store/store'
import { Icon } from '../ui/Icon'
import { CloseWindow } from '../ui/Window'
import { blankApp, followPort, iconFor, importCompose, nameNewApp, problems, readForm, toInstall, writeForm, type AppForm, type PathRow, type ServiceForm } from './compose'
import { FolderPicker } from './FolderPicker'

const FALLBACK = `${import.meta.env.BASE_URL}icons/default.svg`
const CAPS = 'AUDIT_CONTROL AUDIT_READ BLOCK_SUSPEND BPF CHECKPOINT_RESTORE DAC_READ_SEARCH IPC_LOCK IPC_OWNER LEASE LINUX_IMMUTABLE MAC_ADMIN MAC_OVERRIDE NET_ADMIN NET_BROADCAST PERFMON SYS_ADMIN SYS_BOOT SYS_MODULE SYS_NICE SYS_PACCT SYS_PTRACE SYS_RAWIO SYS_RESOURCE SYS_TIME SYS_TTY_CONFIG SYSLOG WAKE_ALARM'.split(' ')
const TAKEN = 'Another app already uses this port.'

export function saveFile(name: string, yaml: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([yaml], { type: 'application/yaml' })); link.download = `${name.replace(/[\\/:*?"<>|]+/g, '-')}.yaml`; link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

/** One form for a new app and for an app that is already installed (`name`). */
export function AppSettings({ yaml: given, name, guard }: { yaml?: string; name?: string; guard: { current?: () => boolean } }) {
  const installing = !name, close = useContext(CloseWindow)
  const [yaml, setYaml] = useState(given ?? blankApp()), before = useMemo(() => readForm(yaml, language()), [yaml])
  const [form, setForm] = useState(before), [tab, setTab] = useState(before.services[0]?.key ?? ''), [importing, setImporting] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({}), [failure, setFailure] = useState(''), [busy, setBusy] = useState(false), [asking, setAsking] = useState(false)
  const [networks, setNetworks] = useState<string[]>([]), [total, setTotal] = useState(0), body = useRef<HTMLDivElement>(null)
  const changed = JSON.stringify(before) !== JSON.stringify(form)

  useEffect(() => {
    void read('/v1/container/networks').then((n) => setNetworks((Array.isArray(n) ? n : []).map((x: any) => String(x.name)))).catch(() => {})
    void read('/v1/sys/utilization').then((u) => setTotal(Math.floor((u?.mem?.total ?? 0) / 1048576))).catch(() => {})
  }, [])
  useEffect(() => {
    guard.current = () => { if (!changed || busy) return true; setAsking(true); return false }
    return () => { guard.current = undefined }
  }, [changed, busy, guard])

  const set = (change: Partial<AppForm>) => { setErrors({}); setForm((f) => ({ ...f, ...change })) }
  const service = form.services.find((s) => s.key === tab) ?? form.services[0]!
  const main = service.key === form.services[0]!.key
  const ownPort = useRef(false) // the web port was typed by hand
  const setService = (change: Partial<ServiceForm>) => {
    setErrors({})
    setForm((f) => { const next = { ...f, services: f.services.map((s) => (s.key === service.key ? { ...s, ...change } : s)) }; return change.ports && !ownPort.current ? { ...next, port: followPort(before, next) } : next })
  }

  function use(next: string) {
    const read = readForm(next, language())
    ownPort.current = false
    setYaml(next); setForm(read); setTab(read.services[0]!.key); setImporting(false); setErrors({}); setFailure('')
  }
  function show(found: Record<string, string>) {
    setErrors(found)
    const where = Object.keys(found).map((k) => form.services.find((s) => k.startsWith(`${s.key}.`))?.key).find(Boolean)
    if (where && !Object.keys(found).some((k) => k.startsWith(`${tab}.`) || !k.includes('.'))) setTab(where)
    setTimeout(() => { const bad = body.current?.querySelector<HTMLElement>('[aria-invalid=true]'); bad?.closest('details')?.setAttribute('open', ''); bad?.focus() })
  }
  const result = () => { const next = writeForm(yaml, before, form, installing); return installing ? nameNewApp(next, form.title.trim()) : next }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const found = problems(form)
    if (Object.keys(found).length) { show(found); return }
    setBusy(true); setFailure('')
    try {
      if (name) await compose.apply(name, result()); else await compose.install(toInstall(result()), true)
      guard.current = undefined
      close()
    } catch (x) {
      const taken = x instanceof ApiError ? portsInUse(x.body) : [], marks: Record<string, string> = {}
      for (const s of form.services) s.ports.forEach((p, i) => { if (taken.some((u) => p.host.split(':').pop() === u.port && (p.protocol === 'both' || p.protocol === u.protocol))) marks[`${s.key}.ports.${i}`] = TAKEN })
      if (Object.keys(marks).length) show(marks)
      else setFailure(taken.length ? `These ports are already in use: ${taken.map((p) => p.port).join(', ')}` : (x as Error).message)
      setBusy(false)
    }
  }

  const field = (key: string, label: string, input: (props: { 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode) => (
    <label className="field">{label}{input(errors[key] ? { 'aria-invalid': true } : {})}{errors[key] && <span className="error" role="alert">{errors[key]}</span>}</label>
  )
  const nets = [...new Set([service.network, 'default', 'bridge', 'host', ...networks])]
  const top = total || 4096
  return (
    <form className="app-form" onSubmit={submit} noValidate>
      <div ref={body} className="form-scroll">
        <div className="form-tools">
          {installing && <button type="button" className="value" aria-expanded={importing} onClick={() => setImporting(!importing)}>{t('Import')}</button>}
          {!installing && <button type="button" className="value" onClick={() => saveFile(form.title, result())}>Export</button>}
        </div>
        {importing && <Import onUse={use} />}
        {form.services.length > 1 && <div className="chips" role="group" aria-label="Parts of this app">{form.services.map((s) => <button type="button" key={s.key} aria-pressed={s.key === service.key} onClick={() => setTab(s.key)}>{s.key}</button>)}</div>}

        <div className="pair wide-left">
          {field(`${service.key}.image`, t('Docker Image'), (p) => <input {...p} value={service.image} readOnly={!installing} autoCapitalize="none" spellCheck={false} onChange={(e) => setService({ image: e.target.value.trim() })}
            onBlur={() => { if (installing && main && service.image && !form.icon) set({ icon: iconFor(service.image) }) }} />)}
          <label className="field">{t('Tag')}<input value={service.tag} placeholder="latest" spellCheck={false} onChange={(e) => setService({ tag: e.target.value.trim() })} /></label>
        </div>
        {name && <Stable app={form.name} service={service} onUse={(tag) => setService({ tag })} />}
        {main && <>
          {field('title', t('App Name'), (p) => <input {...p} value={form.title} onChange={(e) => set({ title: e.target.value })} />)}
          <div className="icon-row"><img src={form.icon || FALLBACK} alt="" referrerPolicy="no-referrer" onError={(e) => { if (!e.currentTarget.src.endsWith(FALLBACK)) e.currentTarget.src = FALLBACK }} /><label className="field">{t('Icon URL')}<input value={form.icon} onChange={(e) => set({ icon: e.target.value.trim() })} /></label></div>
          <fieldset><legend>Web page</legend><div className="web">
            <select aria-label="http or https" value={form.scheme} onChange={(e) => set({ scheme: e.target.value })}><option value="http">http://</option><option value="https">https://</option></select>
            <input aria-label="Web address" placeholder={location.hostname} value={form.hostname} onChange={(e) => set({ hostname: e.target.value.trim() })} />
            <input aria-label="Web port" inputMode="numeric" list="web-ports" placeholder={t('Port')} aria-invalid={errors.port ? true : undefined} value={form.port} onChange={(e) => { ownPort.current = true; set({ port: e.target.value.trim() }) }} />
            <input aria-label="Web path" placeholder="/index.html" value={form.index} onChange={(e) => set({ index: e.target.value.trim() })} />
            <datalist id="web-ports">{form.services.flatMap((s) => s.ports).filter((p) => p.host).map((p, i) => <option key={i} value={p.host.split(':').pop()} />)}</datalist></div>
            {errors.port && <p className="error" role="alert">{errors.port}</p>}</fieldset>
        </>}
        <label className="field">{t('Network')}<select value={service.network} onChange={(e) => setService({ network: e.target.value })}>{nets.map((n) => <option key={n} value={n}>{n === 'default' ? 'Its own network' : n}</option>)}</select></label>

        {service.network !== 'host' && <Rows title={t('Ports')} add="Add port" none="No ports yet." rows={service.ports} blank={{ host: '', container: '', protocol: 'tcp' as const }} onChange={(ports) => setService({ ports })} errors={errors} at={`${service.key}.ports`}
          row={(p, i, change, bad) => <>
            <input aria-label={`Host port ${i + 1}`} aria-invalid={bad} placeholder={t('Host')} value={p.host} onChange={(e) => change({ host: e.target.value.trim() })} />
            <input aria-label={`Container port ${i + 1}`} aria-invalid={bad} placeholder={t('Container')} value={p.container} onChange={(e) => change({ container: e.target.value.trim() })} />
            <select aria-label={`Protocol ${i + 1}`} value={p.protocol} onChange={(e) => change({ protocol: e.target.value as 'tcp' })}><option value="tcp">TCP</option><option value="udp">UDP</option><option value="both">TCP + UDP</option></select></>} />}
        <Paths title={t('Volumes')} what="folder" root="/DATA" rows={service.volumes} onChange={(volumes) => setService({ volumes })} errors={errors} at={`${service.key}.volumes`} />
        <Rows title={t('Environment Variables')} add="Add variable" none="No variables yet." rows={service.env} blank={{ key: '', value: '' }} onChange={(env) => setService({ env })} errors={errors} at={`${service.key}.env`}
          row={(v, i, change) => <>
            <input aria-label={`Variable ${i + 1}`} placeholder={t('Key')} spellCheck={false} value={v.key} onChange={(e) => change({ key: e.target.value })} />
            <input aria-label={`Value ${i + 1}`} placeholder={t('Value')} spellCheck={false} value={v.value} onChange={(e) => change({ value: e.target.value })} /></>} />

        <details key={service.key}><summary>More settings</summary>
          <Paths title={t('Devices')} what="device" root="/dev" rows={service.devices} onChange={(devices) => setService({ devices })} errors={errors} at={`${service.key}.devices`} />
          <Rows title={t('Container Command')} add="Add command" none="No command. The app starts its usual way." rows={service.command.map((value) => ({ value }))} blank={{ value: '' }} onChange={(c) => setService({ command: c.map((x) => x.value) })} errors={errors} at={`${service.key}.command`}
            row={(c, i, change) => <input aria-label={`Command ${i + 1}`} spellCheck={false} value={c.value} onChange={(e) => change({ value: e.target.value })} />} />
          <label className="field">{t('Memory Limit')}: {service.memory ? `${service.memory} MB` : 'none'}<input type="range" min={256} max={Math.max(top, service.memory + 128)} step={128} value={service.memory || Math.max(top, 256)}
            onChange={(e) => { const v = Number(e.target.value); setService({ memory: v + 128 > top ? 0 : v }) }} /></label>
          <div className="pair">
            <label className="field">{t('CPU Shares')}<select value={service.cpu} onChange={(e) => setService({ cpu: Number(e.target.value) })}><option value={0}>Normal</option><option value={10}>{t('Low')}</option><option value={50}>{t('Medium')}</option><option value={90}>{t('High')}</option>{![0, 10, 50, 90].includes(service.cpu) && <option value={service.cpu}>{service.cpu}</option>}</select></label>
            <label className="field">{t('Restart Policy')}<select value={service.restart} onChange={(e) => setService({ restart: e.target.value })}>{[...new Set([service.restart, 'on-failure', 'always', 'unless-stopped'])].map((r) => <option key={r} value={r}>{r || 'Never'}</option>)}</select></label>
          </div>
          <label className="setting"><span>{t('Privileged')}<small>Gives the app full control of this device. Only for apps you trust.</small></span><input type="checkbox" role="switch" className="switch" checked={service.privileged} onChange={(e) => setService({ privileged: e.target.checked })} /></label>
          <div className="field caps">{t('Container Capabilities (cap-add)')}<div>{service.caps.map((c) => <button type="button" key={c} className="value" aria-label={`Remove ${c}`} onClick={() => setService({ caps: service.caps.filter((x) => x !== c) })}>{c} ×</button>)}
            <select aria-label="Add a capability" value="" onChange={(e) => setService({ caps: [...service.caps, e.target.value] })}><option value="">{t('Add')}…</option>{CAPS.filter((c) => !service.caps.includes(c)).map((c) => <option key={c}>{c}</option>)}</select></div></div>
          {field(`${service.key}.containerName`, t('Container Name'), (p) => <input {...p} spellCheck={false} value={service.containerName} onChange={(e) => setService({ containerName: e.target.value.trim() })} />)}
        </details>
      </div>
      <footer>
        {failure && <p role="alert" className="error">{failure}</p>}
        {asking ? <div className="actions"><span>Close without saving?</span><button type="button" className="pill quiet-pill" onClick={() => { guard.current = undefined; close() }}>Close without saving</button><button type="button" autoFocus className="pill" onClick={() => setAsking(false)}>Keep editing</button></div>
          : <div className="actions">{!installing && changed && <small>Saving restarts the app.</small>}<button className="pill" disabled={busy || (!installing && !changed)}>{busy ? '…' : t(installing ? 'Install' : 'Save')}</button></div>}
      </footer>
    </form>
  )
}

function Rows<T extends object>({ title, add, none, rows, blank, onChange, row, errors, at }: { title: string; add: string; none: string; rows: T[]; blank: T; onChange: (rows: T[]) => void; row: (item: T, i: number, change: (part: Partial<T>) => void, bad?: true) => ReactNode; errors: Record<string, string>; at: string }) {
  return (
    <fieldset><legend>{title}</legend><button type="button" className="round add" aria-label={add} onClick={() => onChange([...rows, blank])}><Icon name="plus" /></button>
      {!rows.length && <p className="quiet small">{none}</p>}
      {rows.map((item, i) => { const bad = errors[`${at}.${i}`]; return <div key={i}><div className="row">{row(item, i, (part) => onChange(rows.map((r, n) => (n === i ? { ...r, ...part } : r))), bad ? true : undefined)}
        <button type="button" className="round" aria-label={`Remove ${title} ${i + 1}`} onClick={() => onChange(rows.filter((_, n) => n !== i))}><Icon name="close" /></button></div>{bad && <p role="alert" className="error">{bad}</p>}</div> })}
    </fieldset>
  )
}

function Paths({ title, what, root, rows, onChange, errors, at }: { title: string; what: 'folder' | 'device'; root: string; rows: PathRow[]; onChange: (rows: PathRow[]) => void; errors: Record<string, string>; at: string }) {
  const [picking, setPicking] = useState<number>()
  return <>
    <Rows title={title} add={`Add ${what}`} none={`No ${what}s yet.`} rows={rows} blank={{ host: '', container: '' }} onChange={(r) => { setPicking(undefined); onChange(r) }} errors={errors} at={at}
      row={(v, i, change, bad) => <>
        <span className="with-pick"><input aria-label={`Host ${what} ${i + 1}`} aria-invalid={bad} placeholder={t('Host')} spellCheck={false} value={v.host} onChange={(e) => change({ host: e.target.value })} /><button type="button" className="round" aria-label={`Choose ${what} ${i + 1}`} onClick={() => setPicking(picking === i ? undefined : i)}><Icon name="folder" /></button></span>
        <input aria-label={`Container ${what} ${i + 1}`} aria-invalid={bad} placeholder={t('Container')} spellCheck={false} value={v.container} onChange={(e) => change({ container: e.target.value })} /></>} />
    {picking !== undefined && rows[picking] && <FolderPicker key={picking} start={rows[picking].host || root} root={root} onCancel={() => setPicking(undefined)} onPick={(host) => { onChange(rows.map((r, n) => (n === picking ? { ...r, host } : r))); setPicking(undefined) }} />}
  </>
}

function Stable({ app, service, onUse }: { app: string; service: ServiceForm; onUse: (tag: string) => void }) {
  const [tag, setTag] = useState('')
  useEffect(() => {
    let on = true
    setTag('')
    void read(`/v2/app_management/apps/${encodeURIComponent(app)}/stable/${encodeURIComponent(service.key)}`).then((d) => { if (on) setTag(String(d?.tag ?? '')) }).catch(() => {})
    return () => { on = false }
  }, [app, service.key])
  return tag && tag !== service.tag ? <p className="small stable">The App Store uses {tag}. <button type="button" className="value" onClick={() => onUse(tag)}>Use it</button></p> : null
}

function Import({ onUse }: { onUse: (yaml: string) => void }) {
  const [source, setSource] = useState(''), [error, setError] = useState('')
  async function use() {
    setError('')
    try {
      let yaml = source
      if (/^\s*(\$\s*)?(sudo\s+)?docker\s/.test(source)) {
        const { default: convert } = await import('composerize')
        yaml = convert(source.replace(/`#.*?`/g, '').replace(/(^|\s)#.*$/gm, '').replace(/^\s*(\$\s*)?(sudo\s+)?/, '').trim())
      }
      onUse(importCompose(yaml))
    } catch (e) { setError(e instanceof Error && e.message.includes('Compose') ? e.message : 'This is not a Compose file or a docker run command.') }
  }
  return (
    <div className="inline">
      <label className="field">Docker command or Compose file<textarea rows={7} spellCheck={false} value={source} placeholder="docker run -p 8080:80 nginx" onChange={(e) => setSource(e.target.value)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const file = e.dataTransfer.files[0]; if (file) { e.preventDefault(); void file.text().then(setSource) } }} /></label>
      <p className="quiet small">Check the web port, folders and ports afterwards. They are filled in as a best guess.</p>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions"><label className="value file-pick">Open a file<input type="file" className="sr" accept=".yaml,.yml,.txt" onChange={(e) => { void e.target.files?.[0]?.text().then(setSource); e.target.value = '' }} /></label><button type="button" className="pill" disabled={!source.trim()} onClick={() => void use()}>Use this</button></div>
    </div>
  )
}

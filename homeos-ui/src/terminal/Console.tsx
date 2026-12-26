import { useEffect, useState } from 'react'
import { ApiError, accessToken } from '../api/client'
import { api, compose, read } from '../api/engine'
import type { App } from '../home/apps'
import { t } from '../i18n'
import { saveFile } from '../ui/save'
import { LogView } from './LogView'
import { Screen } from './Screen'

const socketUrl = (path: string, query: Record<string, string | number>) =>
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}?${new URLSearchParams({ ...Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)])), token: accessToken() ?? '' })}`

/** Terminal and logs of one app, or of the server itself. */
export function Console({ app }: { app?: App }) {
  const [tab, setTab] = useState<'terminal' | 'logs'>('terminal')
  const move = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    const next = tab === 'logs' ? 'terminal' : 'logs'
    setTab(next); document.getElementById(`tab-${next}`)?.focus()
  }
  return <div className="console">
    <div className="chips" role="tablist" aria-label={t('Terminal & Logs')} onKeyDown={move}>
      {(['terminal', 'logs'] as const).map((k) => <button key={k} id={`tab-${k}`} role="tab" aria-selected={tab === k} aria-controls={`panel-${k}`} tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)}>{t(k === 'logs' ? 'Logs' : 'Terminal')}</button>)}
    </div>
    {/* Hidden, not removed: looking at the logs must not end the shell. */}
    <div id="panel-terminal" role="tabpanel" aria-labelledby="tab-terminal" hidden={tab !== 'terminal'}>{app ? <AppShell app={app} /> : <ServerShell />}</div>
    {tab === 'logs' && <div id="panel-logs" role="tabpanel" aria-labelledby="tab-logs">{app
      ? <LogView load={() => compose.logs(app.name)} onDownload={(text) => saveFile(`${app.name}-logs.txt`, text, 'text/plain')} />
      : <LogView load={() => read('/v1/sys/logs?line=500')} onDownload={async () => saveFile('casaos-logs.zip', await api.file('/v2/casaos/health/logs'))} />}</div>}
  </div>
}

interface Part { name: string; id: string; running: boolean }

function AppShell({ app }: { app: App }) {
  const [parts, setParts] = useState<Part[]>(), [chosen, setChosen] = useState(''), [error, setError] = useState(''), [turn, setTurn] = useState(0)
  useEffect(() => {
    let on = true
    setError('')
    // Asked again before every start: an app gets new containers whenever its settings are saved.
    compose.containers(app.name).then(({ main, containers }: any) => {
      if (!on) return
      const found = Object.entries<any>(containers ?? {}).map(([name, c]) => ({ name, id: String(c?.ID ?? ''), running: c?.State === 'running' })).sort((a, b) => Number(b.name === main) - Number(a.name === main))
      setParts(found); setChosen((c) => c || found[0]?.name || '')
    }).catch((e) => { if (on) { setParts(undefined); setError((e as Error).message) } })
    return () => { on = false }
  }, [app.name, turn])
  const again = () => { setParts(undefined); setTurn((n) => n + 1) }
  const part = parts?.find((p) => p.name === chosen)
  return <>
    {parts && parts.length > 1 && <div className="chips parts" role="group" aria-label="Parts of this app">{parts.map((p) => <button key={p.name} aria-pressed={p.name === chosen} onClick={() => setChosen(p.name)}>{p.name}</button>)}</div>}
    {part?.running ? <Screen key={`${part.id}-${turn}`} resizes={false} onAgain={again} address={(cols, rows) => socketUrl(`/v1/container/${encodeURIComponent(part.id)}/terminal`, { cols, rows })} />
      : <div className="screen-note"><p role={error ? 'alert' : undefined}>{error || (parts ? `${part?.name ?? app.title} is not running, so it has no terminal. Start the app first.` : 'Connecting…')}</p>{(parts || error) && <button className="pill" onClick={again}>Try again</button>}</div>}
  </>
}

function ServerShell() {
  const [login, setLogin] = useState<{ username: string; password: string; port: string }>(), [last, setLast] = useState({ username: '', port: '22' })
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  async function connect(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget), next = { username: String(form.get('username')).trim(), password: String(form.get('password')), port: String(form.get('port')).trim() }
    setBusy(true); setError('')
    try { await api.post('/v1/sys/ssh-login', next); setLast(next); setLogin(next) }
    catch (x) { const said = x instanceof ApiError && (x.body as any)?.data; setError(typeof said === 'string' && said ? said : (x as Error).message) }
    setBusy(false)
  }
  if (login) return <Screen resizes onAgain={() => setLogin(undefined)} address={(cols, rows) => socketUrl('/v1/sys/wsssh', { ...login, cols, rows })} />
  return <div className="screen-note"><form onSubmit={connect}>
    <p className="quiet small">Sign in with a user account of the server itself, over SSH.</p>
    <label className="field">{t('Username')}<input name="username" required autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} defaultValue={last.username} /></label>
    <label className="field">{t('Password')}<input name="password" type="password" required autoComplete="off" /></label>
    <label className="field">SSH port<input name="port" required inputMode="numeric" pattern="[0-9]{1,5}" defaultValue={last.port} /></label>
    <small>CasaOS writes this password to the server’s system log, which its administrators can read.</small>
    {error && <p role="alert" className="error">{error}</p>}
    <button className="pill big" disabled={busy}>{busy ? '…' : t('Connect')}</button>
  </form></div>
}

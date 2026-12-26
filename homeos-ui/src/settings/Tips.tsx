import { useState } from 'react'
import { compose } from '../api/engine'
import { t } from '../i18n'
import { Rich } from '../ui/Rich'
import { fromEngine, setTips } from './compose'

export function Tips({ name, text }: { name: string; text: string }) {
  const [tips, setText] = useState(text), [draft, setDraft] = useState<string>(), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true); setError('')
    try { await compose.apply(name, setTips(fromEngine(await compose.yaml(name)), draft!)); setText(draft!); setDraft(undefined) } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  if (draft === undefined) return <>{tips ? <Rich text={tips} /> : <p className="quiet">No tips for this app.</p>}<div className="actions"><button className="value" onClick={() => setDraft(tips)}>Edit</button></div></>
  return <><label className="field">{t('Tips')}<textarea rows={8} autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} /></label>{error && <p role="alert" className="error">{error}</p>}
    <div className="actions"><small>Saving restarts the app.</small><button className="pill quiet-pill" onClick={() => setDraft(undefined)}>{t('Cancel')}</button><button className="pill" disabled={busy} onClick={() => void save()}>{t('Save')}</button></div></>
}

import { useState } from 'react'
import { api } from './api/engine'
import { t, useLanguage } from './i18n'

export function SignIn({ onDone }: { onDone: () => void }) {
  useLanguage()
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setBusy(true); setError('')
    try { await api.signIn(String(form.get('username')).trim(), String(form.get('password'))); onDone() }
    catch (x) { setError(x instanceof TypeError ? 'HomeOS cannot reach the server. Check that it is on, then try again.' : (x as Error).message) }
    finally { setBusy(false) }
  }
  return (
    <main className="sign-in">
      <form className="glass" onSubmit={submit}>
        <h1>HomeOS</h1>
        <label className="field">{t('Username')}<input name="username" autoComplete="username" autoCapitalize="none" required autoFocus /></label>
        <label className="field">{t('Password')}<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p role="alert" className="error">{t(error)}</p>}
        <button className="pill big" disabled={busy}>{t('Login')}</button>
      </form>
    </main>
  )
}

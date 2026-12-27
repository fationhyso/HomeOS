import { useState } from 'react'
import { api } from './api/engine'
import { t, useLanguage } from './i18n'

function useForm(send: (get: (name: string) => string) => Promise<unknown>, onDone: () => void) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setBusy(true); setError('')
    try { await send((name) => String(form.get(name) ?? '')); onDone() }
    catch (x) { setError(x instanceof TypeError ? 'HomeOS cannot reach the server. Check that it is on, then try again.' : (x as Error).message) }
    finally { setBusy(false) }
  }
  return { error: error && <p role="alert" className="error">{t(error)}</p>, busy, submit }
}

export function SignIn({ onDone }: { onDone: () => void }) {
  useLanguage()
  const { error, busy, submit } = useForm((get) => api.signIn(get('username').trim(), get('password')), onDone)
  return (
    <main className="sign-in">
      <form className="glass" onSubmit={submit}>
        <h1>HomeOS</h1>
        <label className="field">{t('Username')}<input name="username" autoComplete="username" autoCapitalize="none" required autoFocus /></label>
        <label className="field">{t('Password')}<input name="password" type="password" autoComplete="current-password" required /></label>
        {error}
        <button className="pill big" disabled={busy}>{t('Login')}</button>
      </form>
    </main>
  )
}

/** Shown once, on a new HomeOS. The code proves that the person has access to the server itself. */
export function SetUp({ onDone }: { onDone: () => void }) {
  useLanguage()
  const { error, busy, submit } = useForm((get) => {
    if (get('password') !== get('again')) throw new Error('The two passwords do not match.')
    return api.setUp(get('code'), get('username').trim(), get('password'))
  }, onDone)
  return (
    <main className="sign-in">
      <form className="glass" onSubmit={submit}>
        <h1>Welcome to HomeOS</h1>
        <p className="quiet small">Create your account. The setup code is in HomeOS’s log on the server: <code>docker logs homeos</code></p>
        <label className="field">Setup code<input name="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} required autoFocus /></label>
        <label className="field">{t('Username')}<input name="username" autoComplete="username" autoCapitalize="none" required /></label>
        <label className="field">{t('Password')}<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
        <label className="field">{t('Confirm Password')}<input name="again" type="password" autoComplete="new-password" required /></label>
        {error}
        <button className="pill big" disabled={busy}>Create account</button>
      </form>
    </main>
  )
}

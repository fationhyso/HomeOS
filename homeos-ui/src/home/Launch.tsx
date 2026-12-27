import { useEffect, useState } from 'react'

export interface Target { title: string; url: string }
export const launchAddress = (target: Target) => `/#open=${encodeURIComponent(JSON.stringify(target))}`

/** Reads the app this tab should wait for. Only web addresses count, so a crafted link cannot run anything. */
export function launching(hash: unknown = location.hash): Target | undefined {
  if (typeof hash !== 'string' || !hash.startsWith('#open=')) return undefined
  try {
    const { title, url } = JSON.parse(decodeURIComponent(hash.slice(6)))
    return typeof url === 'string' && /^https?:\/\//i.test(url) ? { title: String(title), url } : undefined
  } catch { return undefined }
}

/** Waits until a starting app answers, then goes there. */
export function Launch({ title, url }: Target) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    let on = true, timer: ReturnType<typeof setTimeout>
    const check = async () => {
      try { await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(5000) }); if (on) location.replace(url); return } catch { /* not up yet */ }
      if (on) timer = setTimeout(check, 1000)
    }
    void check()
    const late = setTimeout(() => setSlow(true), 15_000)
    return () => { on = false; clearTimeout(timer); clearTimeout(late) }
  }, [url])
  return <main className="sign-in"><div className="glass launch" role="status"><h1>Starting {title}…</h1><p>It opens here as soon as it answers.</p>{slow && <><p>This is taking longer than usual.</p><a className="pill big" href={url}>Open it anyway</a></>}</div></main>
}

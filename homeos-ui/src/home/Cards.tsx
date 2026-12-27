import { useCallback, useEffect, useRef, useState } from 'react'
import { api, keepTrying, listen, onReconnect } from '../api/engine'
import { language, t } from '../i18n'
import { Icon } from '../ui/Icon'
import { applyAppEvent, driveNotices, type Drive, type Notices } from './notices'
import { size } from './Widgets'

const EVENTS = ['install', 'update', 'apply-changes'].flatMap((kind) => ['begin', 'progress', 'end', 'error'].map((step) => `app:${kind}-${step}`))
const icon = (name: string) => `${import.meta.env.BASE_URL}icons/${name}.svg`

export function useNotices() {
  const [notices, setNotices] = useState<Notices>({}), [drives, setDrives] = useState<Drive[]>([])
  const closed = useRef(new Set<string>())
  useEffect(() => {
    const stops = EVENTS.map((name) => listen(name, (properties) => {
      const app = properties['app:name'] ?? properties.name
      if (!name.endsWith('-progress')) closed.current.delete(app)
      else if (closed.current.has(app)) return
      setNotices((n) => applyAppEvent(n, { name, properties }, language()))
    }))
    // The end of an install may have been missed. One that is still going shows up again by itself.
    stops.push(onReconnect(() => setNotices((n) => Object.fromEntries(Object.entries(n).filter(([, x]) => x.error)))))
    const clear = (uuid: string) => api.delete(`/v2/users/event/${encodeURIComponent(uuid)}`).catch(() => {})
    stops.push(keepTrying(() => api.get('/v2/users/events').then((letters) => {
      const result = driveNotices(Array.isArray(letters) ? letters : [])
      setDrives(result.drives); result.clear.forEach(clear)
    })))
    return () => stops.forEach((stop) => stop())
  }, [])
  const dismiss = useCallback((name: string) => { closed.current.add(name); setNotices(({ [name]: _, ...rest }) => rest) }, [])
  const dismissDrive = useCallback((drive: Drive) => { setDrives((d) => d.filter((x) => x.id !== drive.id)); void api.delete(`/v2/users/event/${encodeURIComponent(drive.uuid)}`).catch(() => {}) }, [])
  return { notices, drives, dismiss, dismissDrive }
}

export function NoticeCards({ state }: { state: ReturnType<typeof useNotices> }) {
  const notices = Object.entries(state.notices)
  if (!notices.length && !state.drives.length) return null
  return (
    <div className="cards">
      {notices.map(([name, n]) => (
        <section key={name} className="card glass" aria-label={n.title}>
          <img src={n.icon || icon('default')} alt="" /><div><h3>{n.error ? `${n.title}: something went wrong` : n.saving ? `Saving ${n.title}` : t('Installing {title}', { title: n.title })}</h3>
            {n.error ? <p>{n.error}</p> : <div className="bar" role="progressbar" aria-valuenow={n.progress} aria-label={n.title}><i style={{ transform: `scaleX(${(n.progress ?? 0) / 100})` }} /></div>}</div>
          <button className="round" aria-label={t('Close')} onClick={() => state.dismiss(name)}><Icon name="close" /></button>
        </section>
      ))}
      {state.drives.map((d) => (
        <section key={d.id} className="card glass" aria-label={t('Found a new drive')}>
          <img src={icon('storage')} alt="" /><div><h3>{t('Found a new drive')}</h3><p>{d.model} {size(d.size)}</p></div>
          <button className="round" aria-label={t('Close')} onClick={() => state.dismissDrive(d)}><Icon name="close" /></button>
        </section>
      ))}
    </div>
  )
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, listen, loadCustom, saveCustom } from '../api/engine'
import { language, useLanguage } from '../i18n'
import { moveApp, readGrid, readLinks, sortApps, type App } from './apps'
import { markNew } from './newApps'
import { cannotSave } from './settings'

export interface SavedLink { name: string; hostname: string; icon: string; app_type: string; status: string }
const REFRESH = ['app:install-end', 'app:uninstall-end', 'app:update-end', 'app:apply-changes-end', 'app:install-error']

export function useApps() {
  const lang = useLanguage()
  const [raw, setRaw] = useState<any[]>(), [links, setLinks] = useState<SavedLink[]>([])
  const [order, setOrder] = useState<string[]>([]), [failed, setFailed] = useState(false)
  const savedOrder = useRef<string[]>(undefined), misses = useRef(0)

  const reload = useCallback(async () => {
    try {
      // Until the saved order has been read, no icons are shown, so it cannot be overwritten.
      if (!savedOrder.current) {
        const saved = await loadCustom('app_order')
        savedOrder.current = Array.isArray(saved?.data) ? (saved.data as string[]) : []
        setOrder(savedOrder.current)
      }
      const [grid, saved] = await Promise.all([api.get('/v2/app_management/web/appgrid'), loadCustom('link')])
      if (typeof grid !== 'object') throw new Error('The app list is not ready')
      setRaw(grid?.data ?? []); setLinks(Array.isArray(saved) ? saved : [])
      misses.current = 0; setFailed(false)
    } catch { if (++misses.current >= 3) setFailed(true) }
  }, [])

  useEffect(() => {
    void reload()
    const timer = setInterval(reload, 5000)
    const stops = REFRESH.map((name) => listen(name, () => void reload()))
    stops.push(listen('app:install-end', (p) => markNew(p['app:name'], true)))
    return () => { clearInterval(timer); stops.forEach((stop) => stop()) }
  }, [reload])

  const { current, legacy } = useMemo(() => readGrid(raw ?? [], language()), [raw, lang])
  const apps = useMemo(() => sortApps([...current, ...readLinks(links)], order), [current, links, order])
  const full = useMemo(() => { const names = apps.map((a) => a.name); return [...order, ...names.filter((n) => !order.includes(n))] }, [apps, order])

  const move = useCallback((name: string, over: string) => setOrder(moveApp(full, name, over)), [full])
  /** Names CasaOS saved that are not shown here, such as its own Files tile, stay in the list. */
  const saveOrder = useCallback(async () => {
    try { await saveCustom('app_order', { data: full }); savedOrder.current = full }
    catch { setOrder(savedOrder.current ?? []); cannotSave('The app order') }
  }, [full])

  const saveLinks = useCallback(async (next: SavedLink[]) => { if (raw === undefined) throw new Error('Your links are still loading. Try again in a moment.'); await saveCustom('link', next); setLinks(next) }, [raw])
  return { apps, legacy, links, loading: raw === undefined, failed, reload, move, saveOrder, saveLinks }
}
export type Apps = ReturnType<typeof useApps>
export type { App }

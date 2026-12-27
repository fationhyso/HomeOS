import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { accessToken } from '../api/client'
import { shownDevice } from '../api/device'
import { api, changeCustom, listen, loadCustom, onReconnect } from '../api/engine'
import { language, t, useLanguage } from '../i18n'
import { moveApp, readGrid, repeatMove, readLinks, sortApps, type App } from './apps'
import { markNew } from './newApps'
import { toast } from '../ui/toast'
import { cannotSave } from './settings'

export interface SavedLink { name: string; hostname: string; icon: string; app_type: string; status: string }
/** App pictures are kept by this HomeOS, also for apps on another device. It may have to fetch them first. */
export const appPicture = (icon: string) => (icon.startsWith('/v1/icons/') && shownDevice().id ? `${icon}?token=${encodeURIComponent(pictureToken ??= accessToken() ?? '')}` : icon)
let pictureToken: string | undefined
const REFRESH = ['app:install-end', 'app:uninstall-end', 'app:update-end', 'app:apply-changes-end', 'app:install-error']

const list = <T,>(value: unknown): T[] => (Array.isArray(value) ? value : [])

export function useApps() {
  const lang = useLanguage()
  const [raw, setRaw] = useState<any[]>(), [links, setLinks] = useState<SavedLink[]>([])
  const [order, showOrder] = useState<string[]>([]), [failed, setFailed] = useState(false)
  const misses = useRef(0)
  /** The order on screen, kept here too because a drop can come before the next redraw. */
  const working = useRef<string[]>([]), names = useRef<string[]>([])
  /** Count changes made here, so an answer that was already on its way cannot undo them. */
  const orderChanges = useRef(0), linkChanges = useRef(0), moving = useRef(false), linking = useRef(0)
  const setOrder = (next: string[]) => { working.current = next; showOrder(next) }

  const reload = useCallback(async () => {
    const atOrder = orderChanges.current, atLinks = linkChanges.current
    try {
      const [grid, savedLinks, savedOrder] = await Promise.all([api.get('/v2/app_management/web/appgrid'), loadCustom('link'), loadCustom('app_order')])
      if (typeof grid !== 'object') throw new Error('The app list is not ready')
      if (!moving.current && atOrder === orderChanges.current) setOrder(list(savedOrder?.data))
      if (!linking.current && atLinks === linkChanges.current) setLinks(list(savedLinks))
      setRaw(grid?.data ?? [])
      misses.current = 0; setFailed(false)
    } catch { if (++misses.current >= 3) setFailed(true) }
  }, [])

  useEffect(() => {
    void reload()
    const timer = setInterval(reload, 5000)
    const stops = REFRESH.map((name) => listen(name, () => void reload()))
    stops.push(onReconnect(() => void reload()))
    stops.push(listen('app:install-end', (p) => markNew(p['app:name'], true)))
    stops.push(listen('app:update-end', (p) => {
      const name = p['app:name'], updated = String(p['docker:image:updated']) === 'true'
      if (updated) markNew(name, true)
      toast(updated ? t('{name} has been updated to the latest version!', { name }) : t('{appName} is the latest version!', { appName: name }))
    }))
    return () => { clearInterval(timer); stops.forEach((stop) => stop()) }
  }, [reload])

  const { current, legacy } = useMemo(() => readGrid((raw ?? []).map((a) => ({ ...a, icon: appPicture(String(a.icon ?? '')) })), language()), [raw, lang])
  const apps = useMemo(() => sortApps([...current, ...readLinks(links)], order), [current, links, order])
  names.current = apps.map((a) => a.name)

  /** Names CasaOS saved that are not shown here, such as its own Files tile, stay in the list. */
  const move = useCallback((name: string, over: string) => {
    moving.current = true; orderChanges.current++
    const now = working.current
    setOrder(moveApp([...now, ...names.current.filter((n) => !now.includes(n))], name, over))
  }, [])
  const saveOrder = useCallback(async (name: string) => {
    const moved = working.current, change = ++orderChanges.current
    moving.current = false
    const latest = () => change === orderChanges.current
    try {
      const { data } = await changeCustom('app_order', (saved) => ({ data: repeatMove(list<string>(saved?.data), moved, name) }))
      if (latest()) { orderChanges.current++; setOrder(data) }
    } catch {
      if (latest()) { orderChanges.current++; void reload() }
      cannotSave('The app order')
    }
  }, [reload])

  const saveLinks = useCallback(async (change: (links: SavedLink[]) => SavedLink[]) => {
    linking.current++; linkChanges.current++
    try { setLinks(await changeCustom('link', (saved) => change(list(saved)))) }
    finally { linking.current--; linkChanges.current++ }
  }, [])
  return { apps, legacy, links, loading: raw === undefined, failed, reload, move, saveOrder, saveLinks }
}
export type Apps = ReturnType<typeof useApps>
export type { App }

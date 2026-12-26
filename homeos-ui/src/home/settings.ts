import { useSyncExternalStore } from 'react'
import { changeCustom, loadCustom } from '../api/engine'
import { setLanguage, t } from '../i18n'
import { toast } from '../ui/toast'
import { SEARCH_ENGINES } from './search'

/** The same names CasaOS uses, so both interfaces share one set of choices. */
export interface SystemSettings {
  lang: string; search_engine: string; search_switch: boolean; recommend_switch: boolean
  existing_apps_switch: boolean; rss_switch: boolean; shortcuts_switch: boolean; widgets_switch: boolean
}
/** What the engine holds, and the choices still being saved. The screen shows both together. */
let stored: SystemSettings = {
  lang: localStorage.getItem('lang') ?? 'en_us', search_engine: SEARCH_ENGINES[0].url, search_switch: true, recommend_switch: true,
  existing_apps_switch: true, rss_switch: false, shortcuts_switch: true, widgets_switch: true,
}
let pending: Partial<SystemSettings> = {}, settings = stored
const listeners = new Set<() => void>()
function show() { settings = { ...stored, ...pending }; listeners.forEach((l) => l()) }
export const useSettings = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => settings)

const merge = (saved: unknown): SystemSettings => (saved && typeof saved === 'object' ? { ...stored, ...saved } : stored)
export async function loadSettings() {
  stored = merge(await loadCustom('system'))
  show()
  await setLanguage(settings.lang)
}
export const cannotSave = (what: string) => toast(`${what} could not be saved. The previous choice is back.`)

export async function changeSetting<K extends keyof SystemSettings>(key: K, value: SystemSettings[K], label: string) {
  pending = { ...pending, [key]: value }
  show()
  if (key === 'lang') await setLanguage(String(value))
  let saved = true
  try { stored = await changeCustom('system', (now) => ({ ...merge(now), [key]: value })) } catch { saved = false }
  if (pending[key] === value) { const { [key]: _, ...rest } = pending; pending = rest as Partial<SystemSettings> }
  show()
  if (saved) return
  if (key === 'lang') await setLanguage(settings.lang)
  cannotSave(t(label))
}

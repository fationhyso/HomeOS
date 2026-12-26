import { useSyncExternalStore } from 'react'
import { loadCustom, saveCustom } from '../api/engine'
import { setLanguage, t } from '../i18n'
import { toast } from '../ui/toast'
import { SEARCH_ENGINES } from './search'

/** The same names CasaOS uses, so both interfaces share one set of choices. */
export interface SystemSettings {
  lang: string; search_engine: string; search_switch: boolean; recommend_switch: boolean
  existing_apps_switch: boolean; rss_switch: boolean; shortcuts_switch: boolean; widgets_switch: boolean
}
let settings: SystemSettings = {
  lang: localStorage.getItem('lang') ?? 'en_us', search_engine: SEARCH_ENGINES[0].url, search_switch: true, recommend_switch: true,
  existing_apps_switch: true, rss_switch: false, shortcuts_switch: true, widgets_switch: true,
}
const listeners = new Set<() => void>()
function set(next: SystemSettings) { settings = next; listeners.forEach((l) => l()) }
export const useSettings = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => settings)

let loaded = false
export async function loadSettings() {
  const saved = await loadCustom('system')
  loaded = true
  if (saved && typeof saved === 'object') set({ ...settings, ...saved })
}
export const cannotSave = (what: string) => toast(`${what} could not be saved. The previous choice is back.`)

export async function changeSetting<K extends keyof SystemSettings>(key: K, value: SystemSettings[K], label: string) {
  // Saving writes every setting at once, so the saved ones must have been read first.
  if (!loaded) { try { await loadSettings() } catch { cannotSave(t(label)); return } }
  const before = settings[key]
  set({ ...settings, [key]: value })
  if (key === 'lang') await setLanguage(String(value))
  try { await saveCustom('system', settings) }
  catch {
    set({ ...settings, [key]: before })
    if (key === 'lang') await setLanguage(String(before))
    cannotSave(t(label))
  }
}

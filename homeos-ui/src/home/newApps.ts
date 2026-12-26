import { useSyncExternalStore } from 'react'

/** Shared with the old interface through the same session key. */
const KEY = 'newAppTag'
const load = (): string[] => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '[]') } catch { return [] } }
let names = load()
const listeners = new Set<() => void>()
export function markNew(name: string, on: boolean) {
  names = on ? [...new Set([...names, name])] : names.filter((n) => n !== name)
  sessionStorage.setItem(KEY, JSON.stringify(names))
  listeners.forEach((l) => l())
}
export const useNewApps = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => names)

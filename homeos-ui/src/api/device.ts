import { useSyncExternalStore } from 'react'
import { accessToken } from './client'

export interface Device { id: string; name: string; host: string; online: boolean; refused: boolean; lastSeen: number; version: string }
/** The device on screen. An empty id is the one this page comes from. */
export interface Shown { id: string; name: string; host: string }
const HERE: Shown = { id: '', name: '', host: '' }
let shown: Shown = HERE
const listeners = new Set<() => void>()
export const shownDevice = () => shown
export function showDevice(next?: Shown) { shown = next ?? HERE; listeners.forEach((l) => l()) }
export const useShownDevice = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => shown)

/** The account, the list of devices, app pictures and the page's own settings belong to this HomeOS. Everything else belongs to the device on screen. */
const isHome = (path: string) => /^\/v1\/(devices|icons|weather)(\/|$)/.test(path) || path === '/v1/users/current/custom/system'
  || (path.startsWith('/v1/users/') && !/^\/v1\/users\/(current\/(custom\/|image\/)|image$)/.test(path))
export const onDevice = (url: string) => (shown.id && url.startsWith('/v') && !isHome(url.split('?')[0]!) ? `/v1/d/${shown.id}${url}` : url)

/** Pictures cannot send the sign-in along, so for another device it is part of the address. */
export function pictureOnDevice(url: string) {
  if (!shown.id || !url.startsWith('/v1/')) return url
  return `${onDevice(url)}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(accessToken() ?? '')}`
}

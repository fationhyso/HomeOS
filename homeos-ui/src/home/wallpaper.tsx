import { useEffect, useState, useSyncExternalStore } from 'react'
import { api, loadCustom, saveCustom } from '../api/engine'
import { pictureOnDevice } from '../api/device'
import { t } from '../i18n'
import { toast } from '../ui/toast'
import { accentFromPixels } from './accent'

export interface Wallpaper { path: string; from: string }
const at = (name: string) => `${import.meta.env.BASE_URL}walls/${name}.jpg`

export const PHOTOS = [
  ['stars', 'Night dunes', 'Daniel Olah'], ['mist', 'Misty valley', 'Filip Kvasnak'], ['star', 'Sunset dunes', 'Massimiliano Morosinotto'],
  ['snow', 'Northern lights', 'Lightscape'], ['cliffs', 'Aurora cliffs', 'Rafael Peier'], ['lake', 'Green aurora', 'Niklas Jonasson'], ['fuji', 'Mount Fuji', 'Clay Banks'],
].map(([file, name, by]) => ({ name: name!, by, path: at(file!) }))
export const BUILT_IN = [{ name: 'Built-in wallpaper 1', path: at('wallpaper01') }, { name: 'Built-in wallpaper 2', path: at('wallpaper02') }]

const DEFAULT: Wallpaper = { path: PHOTOS[0]!.path, from: 'Built-in' }
let current = DEFAULT
const listeners = new Set<() => void>()
function set(next: Wallpaper) { current = next; listeners.forEach((l) => l()) }
export const useWallpaper = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => current)

/** CasaOS marks uploaded pictures with SERVER_URL in place of the address. */
export const wallpaperUrl = (path: string) => pictureOnDevice(path.replace('SERVER_URL', ''))

export async function loadWallpaper() {
  const saved = await loadCustom('wallpaper')
  set(saved?.path ? { path: saved.path, from: saved.from } : DEFAULT)
}
export async function chooseWallpaper(next: Wallpaper) {
  const before = current
  set(next)
  try { await saveCustom('wallpaper', next) }
  catch { if (current === next) set(before); toast(t('Save failed, please try again!')) }
}
export async function uploadWallpaper(file: File) {
  const form = new FormData()
  form.append('file', file); form.append('type', 'wallpaper')
  const { data } = await api.post('/v1/users/current/image/wallpaper', form)
  await chooseWallpaper({ path: `SERVER_URL${data.online_path}&time=${Date.now()}`, from: 'Upload' })
}

function applyAccent(img: HTMLImageElement) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 48
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  try {
    ctx.drawImage(img, 0, 0, 48, 48)
    document.documentElement.style.setProperty('--accent', `rgb(${accentFromPixels(ctx.getImageData(0, 0, 48, 48).data).join(' ')})`)
  } catch { /* a picture from elsewhere keeps the previous accent */ }
}

/** Fades the next picture in only once it has loaded, so the screen never flashes. */
export function Backdrop() {
  const { path } = useWallpaper()
  const [layers, setLayers] = useState<string[]>([])
  useEffect(() => {
    let stale = false
    const img = new Image()
    img.onload = () => { if (!stale) { applyAccent(img); setLayers((l) => (l.at(-1) === img.src ? l : [...l.slice(-1), img.src])) } }
    img.onerror = () => { if (!stale && path !== DEFAULT.path) set(DEFAULT) }
    img.src = wallpaperUrl(path)
    return () => { stale = true }
  }, [path])
  return <div className="backdrop" aria-hidden="true">{layers.map((src) => <div key={src} className="wall" style={{ backgroundImage: `url("${src}")` }} onAnimationEnd={() => setLayers((l) => l.slice(-1))} />)}</div>
}

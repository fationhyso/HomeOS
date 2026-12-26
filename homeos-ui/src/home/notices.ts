import { appTitle } from './apps'

export interface Notice { title: string; icon: string; progress?: number; error?: string; saving?: boolean }
export type Notices = Record<string, Notice>
export interface AppEvent { name: string; properties: Record<string, string> }

function titleOf(p: Record<string, string>, lang: string) {
  const name = p['app:name'] ?? p.name ?? ''
  try { return appTitle(JSON.parse(p['app:title'] ?? '{}'), lang, name) } catch { return name }
}

export function applyAppEvent(notices: Notices, event: AppEvent, lang = 'en_us'): Notices {
  const p = event.properties, name = p['app:name'] ?? p.name
  if (!name) return notices
  const { [name]: current, ...others } = notices
  const base = { title: current?.title ?? titleOf(p, lang), icon: p['app:icon'] || current?.icon || '' }
  switch (event.name) {
    case 'app:apply-changes-begin': return { ...others, [name]: { ...base, progress: 0, saving: true } }
    case 'app:install-begin': case 'app:update-begin':
      return { ...others, [name]: { ...base, progress: 0 } }
    case 'app:install-progress': case 'app:update-progress': {
      const value = Number(p['app:progress'])
      return { ...others, [name]: { ...base, progress: Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : current?.progress ?? 0 } }
    }
    case 'app:install-end': case 'app:update-end': case 'app:apply-changes-end': return others
    case 'app:install-error': case 'app:update-error': case 'app:apply-changes-error':
      return { ...others, [name]: { ...base, error: p.message || 'Unknown error' } }
  }
  return notices
}

export interface Drive { id: string; uuid: string; model: string; size: number; used: number }
export interface Letter { uuid: string; name: string; timestamp: number; properties: string | Record<string, any> }

/** Turns the engine's saved messages into the drives to show, and the messages that can be cleared. */
export function driveNotices(letters: Letter[]): { drives: Drive[]; clear: string[] } {
  const drives = new Map<string, Drive>(), clear: string[] = []
  for (const letter of [...letters].sort((a, b) => a.timestamp - b.timestamp)) {
    let p: Record<string, any> = {}
    try { p = typeof letter.properties === 'string' ? JSON.parse(letter.properties) : letter.properties } catch { /* cleared below */ }
    if (p.tran === 'usb') continue // the storage widget already lists USB drives
    const [, kind, action] = letter.name.split(':')
    const id = p.serial || p['local-storage:uuid'], size = Number(p.size)
    const path = String(p['local-storage:path'] || p.path || '')
    if (kind === 'disk' && action === 'added' && id && size > 0 && !(path.startsWith('/dev/loop') && !p.mount_point)) {
      const avail = Number(p.avail)
      drives.set(id, { id, uuid: letter.uuid, model: p.model || '', size, used: avail > 0 ? size - avail : 0 })
      continue
    }
    if (kind === 'disk' && action === 'removed' && drives.has(id)) { clear.push(drives.get(id)!.uuid); drives.delete(id) }
    clear.push(letter.uuid)
  }
  return { drives: [...drives.values()], clear }
}

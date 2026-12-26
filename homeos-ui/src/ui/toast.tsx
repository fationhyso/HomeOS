import { useSyncExternalStore } from 'react'

let message = '', timer = 0
const listeners = new Set<() => void>()
function show(next: string) { message = next; listeners.forEach((l) => l()) }

export function toast(next: string) {
  show(next)
  clearTimeout(timer)
  timer = window.setTimeout(() => show(''), 5000)
}
export function Toast() {
  const text = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => message)
  return <div role="status" className={text ? 'toast on' : 'toast'}>{text}</div>
}

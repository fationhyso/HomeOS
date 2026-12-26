import { createContext, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { halt, send } from '../motion/driver'
import { Spring } from '../motion/spring'
import { t } from '../i18n'
import { Icon } from './Icon'

const mix = (a: number, b: number, p: number) => a + (b - a) * p
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v))

/** Lets what is inside a window close it. */
export const CloseWindow = createContext<() => void>(() => {})

/** A window that grows out of whatever opened it, and can be sent back at any moment. A `steady` one ignores clicks beside it. */
export function Window({ title, origin, wide, tall, steady, mayClose, onClosed, children }: { title: string; origin: Element | null; wide?: boolean; tall?: boolean; steady?: boolean; mayClose?: () => boolean; onClosed: () => void; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null), dim = useRef<HTMLDivElement>(null)
  const spring = useRef<Spring>(null), closed = useRef(onClosed)
  closed.current = onClosed
  const allowed = useRef(mayClose); allowed.current = mayClose

  const close = () => {
    if (allowed.current && !allowed.current()) return
    const s = spring.current!
    s.stiffness = 240; s.damping = 29
    frame.current!.inert = true
    send(s, 0)
  }

  useLayoutEffect(() => {
    const el = frame.current!, stage = document.getElementById('stage')
    const icon = origin?.querySelector('[data-origin]') ?? origin
    const from = () => {
      const r = icon?.isConnected ? icon.getBoundingClientRect() : undefined
      return r?.width ? r : new DOMRect(innerWidth / 2 - 60, innerHeight / 2 - 40, 120, 80)
    }
    const start = from()
    const draw = (p: number) => {
      const w = el.offsetWidth, h = el.offsetHeight, q = Math.max(0, p)
      const cw = mix(start.width, w, q), ch = mix(start.height, h, q)
      const scale = Math.max(cw / w, ch / h)
      const dx = mix(start.left + start.width / 2, innerWidth / 2, q) - innerWidth / 2
      const dy = mix(start.top + start.height / 2, innerHeight / 2, q) - innerHeight / 2
      const done = p === 1
      el.style.transform = done ? '' : `translate(${dx}px,${dy}px) scale(${scale})`
      el.style.clipPath = done ? '' : `inset(${Math.max(0, (h - ch / scale) / 2)}px ${Math.max(0, (w - cw / scale) / 2)}px round ${mix(Math.min(start.width, start.height) * 0.25, 26, clamp(q, 0, 1)) / scale}px)`
      el.style.opacity = String(clamp(q * 5, 0, 1))
      dim.current!.style.opacity = String(clamp(q, 0, 1))
      if (stage) stage.style.transform = q ? `scale(${1 - 0.05 * q})` : ''
    }
    const s = spring.current = new Spring(0, { stiffness: 190, damping: 24, precision: 0.0006, onChange: draw })
    s.onRest = () => { if (s.target === 0) closed.current() }
    s.jump(0); send(s, 1)
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true })
    return () => {
      halt(s)
      if (stage) stage.style.transform = ''
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true })
    }
  }, [origin])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { close(); return }
      if (e.key !== 'Tab') return
      const all = [...frame.current!.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select,a[href],textarea')].filter((el) => el.offsetParent)
      const first = all[0], last = all.at(-1), now = document.activeElement
      if (e.shiftKey ? now === first || now === frame.current : now === last) { e.preventDefault(); (e.shiftKey ? last : first)?.focus() }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  return (
    <div className="veil" onMouseDown={(e) => { if (e.target === e.currentTarget && steady) e.preventDefault() /* keep the focus where it was */ }} onPointerDown={(e) => { if (e.target === e.currentTarget && !steady) close() }}>
      <div ref={dim} className="dim" />
      <div ref={frame} className={tall ? 'window tall' : wide ? 'window wide' : 'window'} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <header><h2>{title}</h2><button className="round" aria-label={t('Close')} onClick={close}><Icon name="close" /></button></header>
        <div className="window-body"><CloseWindow value={close}>{children}</CloseWindow></div>
      </div>
    </div>
  )
}

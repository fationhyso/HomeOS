import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { halt, send } from '../motion/driver'
import { Spring } from '../motion/spring'

export interface MenuPlace { x: number; y: number }
export interface MenuItem { label: string; onSelect: () => void; danger?: boolean; disabled?: boolean; note?: string }

/** Opens beside a button for clicks and keyboard, or at the pointer for a right click. */
export function placeFrom(e: { currentTarget: Element; clientX?: number; clientY?: number; type?: string }): MenuPlace {
  if (e.type === 'contextmenu' && e.clientX) return { x: e.clientX, y: e.clientY ?? 0 }
  const r = e.currentTarget.getBoundingClientRect()
  return { x: r.left, y: r.bottom + 8 }
}

export function Menu({ place, items = [], children, label, onClose }: { place: MenuPlace; items?: MenuItem[]; children?: ReactNode; label: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null), closing = useRef(onClose)
  closing.current = onClose

  useLayoutEffect(() => {
    const el = box.current!, before = document.activeElement as HTMLElement | null
    const { offsetWidth: w, offsetHeight: h } = el
    const x = Math.max(8, Math.min(place.x, innerWidth - w - 8)), y = Math.max(8, Math.min(place.y, innerHeight - h - 8))
    el.style.left = `${x}px`; el.style.top = `${y}px`
    el.style.transformOrigin = `${place.x - x}px ${place.y - y}px`
    const scale = new Spring(0.7, { stiffness: 480, damping: 30, precision: 0.001, onChange: (v) => { el.style.transform = `scale(${v})`; el.style.opacity = String(Math.min(1, (v - 0.7) / 0.2)) } })
    scale.jump(0.7); send(scale, 1)
    el.querySelector<HTMLElement>('button:not(:disabled),input')?.focus({ preventScroll: true })
    return () => { halt(scale); if (el.contains(document.activeElement) || document.activeElement === document.body) before?.focus({ preventScroll: true }) }
  }, [place])

  useEffect(() => {
    const leave = () => closing.current()
    addEventListener('resize', leave)
    return () => removeEventListener('resize', leave)
  }, [])

  function keys(e: React.KeyboardEvent) {
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); onClose(); return }
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const all = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled),input')]
    all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]?.focus()
  }

  // The backdrop takes the click that closes the menu, so it does not also open what is underneath.
  return createPortal(<>
    <div className="menu-back" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose() }} />
    <div ref={box} className="menu" role={children ? 'group' : 'menu'} aria-label={label} onKeyDown={keys} onContextMenu={(e) => e.preventDefault()}>
      {items.map((item) => (
        <button key={item.label} role="menuitem" aria-label={item.note && item.label} aria-description={item.note} disabled={item.disabled} className={item.danger ? 'danger' : ''} onClick={() => { onClose(); item.onSelect() }}>{item.label}{item.note && <small>{item.note}</small>}</button>
      ))}
      {children}
    </div></>, document.body)
}

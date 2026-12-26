import { useEffect, useRef, type ReactNode } from 'react'
import { halt, send } from '../motion/driver'
import { Spring } from '../motion/spring'

export interface DockItem { label: string; icon: ReactNode; onOpen: (from: HTMLElement) => void; divider?: boolean; note?: string }

/** Icons swell as the pointer passes, each on its own spring. */
export function Dock({ items, label }: { items: DockItem[]; label: string }) {
  const bar = useRef<HTMLElement>(null), springs = useRef<Spring[]>([])
  useEffect(() => {
    const buttons = [...bar.current!.querySelectorAll<HTMLElement>('.dock-item')]
    springs.current = buttons.map((b) => new Spring(0, { stiffness: 420, damping: 28, precision: 0.05, onChange: (v) => { b.style.setProperty('--grow', `${v}px`) } }))
    return () => halt(...springs.current)
  }, [items.length])
  const rest = () => springs.current.forEach((s) => send(s, 0))
  function pass(e: React.PointerEvent) {
    if (e.pointerType !== 'mouse') return
    const buttons = [...bar.current!.querySelectorAll<HTMLElement>('.dock-item')]
    const grown = springs.current.reduce((sum, s) => sum + s.value, 0)
    // Measured as if nothing had grown, so the icons do not chase the pointer.
    let x = bar.current!.getBoundingClientRect().left + grown / 2 + 12
    buttons.forEach((b, i) => {
      const width = b.offsetWidth - springs.current[i]!.value
      if (items[i]!.divider) x += 15
      const near = Math.min(1, Math.abs(e.clientX - (x + width / 2)) / 150)
      x += width + 10
      send(springs.current[i]!, 15 * (1 + Math.cos(near * Math.PI)))
    })
  }
  return (
    <nav ref={bar} className="dock glass" aria-label={label} onPointerMove={pass} onPointerLeave={rest}>
      {items.map((item) => (
        <div key={item.label} className="dock-slot">
          {item.divider && <i className="divider" />}
          <button className="dock-item" aria-label={item.label} aria-description={item.note} onClick={(e) => { rest(); item.onOpen(e.currentTarget) }}><span data-origin>{item.icon}</span><em>{item.label}{item.note && <small>{item.note}</small>}</em></button>
        </div>
      ))}
    </nav>
  )
}

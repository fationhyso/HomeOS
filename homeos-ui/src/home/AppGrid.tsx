import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { halt, nudge, send } from '../motion/driver'
import { Spring } from '../motion/spring'
import { Icon } from '../ui/Icon'
import type { App } from './apps'
import { useNewApps } from './newApps'

const FALLBACK = `${import.meta.env.BASE_URL}icons/default.svg`

class Tile {
  lean = 0
  left = 0; top = 0
  x: Spring; y: Spring; scale: Spring
  constructor(readonly el: HTMLElement) {
    const pic = el.querySelector<HTMLElement>('.app-pic')!
    const draw = () => { el.style.transform = this.x.value || this.y.value ? `translate(${this.x.value}px,${this.y.value}px) rotate(${this.lean}deg)` : '' }
    this.x = new Spring(0, { stiffness: 380, damping: 27, precision: 0.05, onChange: (_, v) => { this.lean = el.classList.contains('dragging') ? Math.max(-9, Math.min(9, v * 0.006)) : this.lean * 0.85; draw() } })
    this.y = new Spring(0, { stiffness: 380, damping: 27, precision: 0.05, onChange: draw })
    this.scale = new Spring(1, { stiffness: 520, damping: 20, precision: 0.0008, onChange: (v) => { pic.style.transform = v === 1 ? '' : `scale(${v})` } })
    this.measure()
  }
  measure() { this.left = this.el.offsetLeft; this.top = this.el.offsetTop }
  grip(on: boolean) { for (const s of [this.x, this.y]) { s.stiffness = on ? 900 : 380; s.damping = on ? 46 : 27 } }
  stop() { halt(this.x, this.y, this.scale) }
}

interface Props {
  apps: App[]; busy: ReadonlySet<string>; label: string
  onOpen: (app: App) => void
  onMenu: (app: App, e: { x: number; y: number }) => void
  onMove?: (name: string, over: string) => void
  onDrop?: (name: string) => void
}

export function AppGrid({ apps, busy, label, onOpen, onMenu, onMove, onDrop }: Props) {
  const grid = useRef<HTMLDivElement>(null), tiles = useRef(new Map<string, Tile>())
  const drag = useRef<{ name: string; x: number; y: number; gx: number; gy: number; on: boolean; moved: boolean; px: number; py: number }>(null)
  const pressed = useRef(false), hold = useRef(0), [, redraw] = useState(0)
  const fresh = useNewApps()
  const latest = useRef({ onMove, onDrop }); latest.current = { onMove, onDrop }

  // After any change of order or size, each icon travels from where it was.
  useLayoutEffect(() => {
    const map = tiles.current, now = new Set(apps.map((a) => a.name))
    for (const [name, tile] of map) if (!now.has(name)) { tile.stop(); map.delete(name); if (drag.current?.name === name) { if (drag.current.moved) latest.current.onDrop?.(name); drag.current = null; redraw((n) => n + 1) } }
    grid.current!.querySelectorAll<HTMLElement>('[data-app]').forEach((el) => {
      const name = el.dataset.app!, known = map.get(name)
      if (!known || known.el !== el) { known?.stop(); map.set(name, new Tile(el)); return }
      const dx = known.left - el.offsetLeft, dy = known.top - el.offsetTop
      known.measure()
      if (dx) nudge(known.x, dx)
      if (dy) nudge(known.y, dy)
    })
    follow()
  }, [apps])
  useEffect(() => () => { for (const tile of tiles.current.values()) tile.stop(); tiles.current.clear(); clearTimeout(hold.current) }, [])

  function follow() {
    const d = drag.current, tile = d && tiles.current.get(d.name)
    if (!d?.on || !tile) return
    const g = grid.current!.getBoundingClientRect()
    send(tile.x, d.px - g.left - d.gx - tile.left); send(tile.y, d.py - g.top - d.gy - tile.top)
  }

  useEffect(() => {
    const moved = (e: PointerEvent) => {
      const d = drag.current
      if (!d) return
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) clearTimeout(hold.current)
      if (e.pointerType !== 'mouse' || !latest.current.onMove) return
      if (!d.on) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 7) return
        d.on = true
        const tile = tiles.current.get(d.name)!
        tile.el.classList.add('dragging'); tile.grip(true); send(tile.scale, 1.16)
      }
      d.px = e.clientX; d.py = e.clientY
      const g = grid.current!.getBoundingClientRect(), x = d.px - g.left, y = d.py - g.top
      for (const [name, tile] of tiles.current) {
        if (name === d.name || x < tile.left || y < tile.top || x > tile.left + tile.el.offsetWidth || y > tile.top + tile.el.offsetHeight) continue
        d.moved = true; latest.current.onMove(d.name, name); break
      }
      follow()
    }
    const ended = () => {
      clearTimeout(hold.current)
      const d = drag.current
      drag.current = null
      if (pressed.current) setTimeout(() => { pressed.current = false }, 50)
      if (!d) return
      const tile = tiles.current.get(d.name)
      if (tile) send(tile.scale, 1)
      if (!d.on) return
      pressed.current = true; setTimeout(() => { pressed.current = false }, 50)
      if (tile) { tile.el.classList.remove('dragging'); tile.grip(false); send(tile.x, 0); send(tile.y, 0) }
      if (d.moved) latest.current.onDrop?.(d.name)
    }
    addEventListener('pointermove', moved); addEventListener('pointerup', ended); addEventListener('pointercancel', ended)
    return () => { removeEventListener('pointermove', moved); removeEventListener('pointerup', ended); removeEventListener('pointercancel', ended) }
  }, [])

  function down(app: App, e: React.PointerEvent<HTMLElement>) {
    if (e.button) return
    const tile = tiles.current.get(app.name)!, g = grid.current!.getBoundingClientRect(), { clientX: x, clientY: y } = e
    drag.current = { name: app.name, x, y, px: x, py: y, gx: x - g.left - tile.left - tile.x.value, gy: y - g.top - tile.top - tile.y.value, on: false, moved: false }
    send(tile.scale, 0.88)
    if (e.pointerType !== 'mouse') hold.current = window.setTimeout(() => { pressed.current = true; onMenu(app, { x, y }) }, 500)
  }
  function shift(app: App, e: React.KeyboardEvent) {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!by || !e.altKey) return
    e.preventDefault() // otherwise the browser goes back or forward a page
    const over = apps[apps.indexOf(app) + by]
    if (!over || !onMove) return
    onMove(app.name, over.name); onDrop?.(app.name)
  }

  return (
    <div ref={grid} className="apps" role="group" aria-label={label}>
      {apps.map((app) => (
        <div key={app.name} data-app={app.name} data-testid={onMove ? 'app' : 'legacy-app'}
          className={`app${app.status === 'running' ? '' : ' off'}${busy.has(app.name) ? ' busy' : ''}`}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); clearTimeout(hold.current); if (pressed.current) return; const r = e.currentTarget.getBoundingClientRect(); onMenu(app, e.clientX ? { x: e.clientX, y: e.clientY } : { x: r.left + 20, y: r.top + r.height }) }}
          onPointerDown={(e) => down(app, e)}
          onPointerEnter={(e) => { const tile = tiles.current.get(app.name); if (tile && e.pointerType === 'mouse' && !drag.current) send(tile.scale, 1.07) }}
          onPointerLeave={() => { const tile = tiles.current.get(app.name); if (tile && !drag.current?.on) send(tile.scale, 1) }}>
          <button className="app-open" title={app.title} aria-busy={busy.has(app.name)} aria-description={app.status === 'running' ? undefined : 'Stopped'}
            onClick={() => { if (!pressed.current) onOpen(app) }} onKeyDown={(e) => shift(app, e)}>
          <span className="app-pic" data-origin>
            <img src={app.icon || FALLBACK} alt="" draggable={false} onError={(e) => { if (!e.currentTarget.src.endsWith(FALLBACK)) e.currentTarget.src = FALLBACK }} />
            {busy.has(app.name) && <i className="spinner" />}
          </span>
          {fresh.includes(app.name) && <span className="new">{t('NEW')}</span>}
          <span className="app-name">{app.title}</span>
          </button>
          {app.kind !== 'container' && <button className="app-more" aria-label={`Options for ${app.title}`} onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onMenu(app, { x: r.left, y: r.bottom + 6 }) }}><Icon name="more" /></button>}
        </div>
      ))}
    </div>
  )
}

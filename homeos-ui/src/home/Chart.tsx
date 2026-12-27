import { useEffect, useId, useRef, useState } from 'react'
import { nearest, niceBytes, segments, type Point } from './chartMath'

export interface Series { key: string; name: string; color: string }
const TOP = 10, BOTTOM = 22, RIGHT = 10, HEIGHT = 150

/** One measure over time. Pointing at it, or using the arrow keys, reads out the values. */
export function Chart({ title, points, series, from, to, bucket, show, max, limit, time, wide, scale = niceBytes }: { scale?: (highest: number) => number; title: string; points: Point[]; series: Series[]; from: number; to: number; bucket: number; show: (v: number) => string; max?: number; limit?: number; time: (t: number, full?: boolean) => string; wide?: boolean }) {
  const LEFT = max ? 46 : 68
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(320), [at, setAt] = useState(-1), id = useId()
  useEffect(() => { const watch = new ResizeObserver(([e]) => setWidth(Math.max(200, e!.contentRect.width))); watch.observe(box.current!); return () => watch.disconnect() }, [])
  const usable = points.filter((p) => series.some((s) => typeof p[s.key] === 'number'))
  const top = max ?? scale(Math.max(...usable.flatMap((p) => series.map((s) => p[s.key] ?? 0)), 0))
  const x = (t: number) => LEFT + ((t - from) / Math.max(1, to - from)) * (width - LEFT - RIGHT), y = (v: number) => TOP + (1 - Math.min(1, v / top)) * (HEIGHT - TOP - BOTTOM)
  const latest = usable.at(-1), current = usable[at]
  const point = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); setAt(nearest(usable, from + ((e.clientX - r.left - LEFT) / (r.width - LEFT - RIGHT)) * (to - from))) }
  const keys = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!step || !usable.length) return
    e.preventDefault(); setAt((i) => Math.max(0, Math.min(usable.length - 1, (i < 0 ? usable.length - (step > 0 ? 1 : 0) : i) + step)))
  }
  const said = (p: Point) => series.map((s) => `${series.length > 1 ? `${s.name} ` : ''}${typeof p[s.key] === 'number' ? show(p[s.key]!) : 'no reading'}`).join(', ')
  return <figure className={wide ? 'chart wide-chart' : 'chart'} aria-labelledby={id}>
    <figcaption><span id={id}>{title}</span>{latest && series.length === 1 && <b>{show(latest[series[0]!.key]!)}</b>}
      {series.length > 1 && <span className="legend">{series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.name} {latest && typeof latest[s.key] === 'number' && show(latest[s.key]!)}</span>)}</span>}</figcaption>
    <div ref={box} className="plot" tabIndex={0} role="img" aria-label={current ? `${time(current.t, true)}: ${said(current)}` : latest ? `Latest: ${said(latest)}. Use the left and right arrow keys to read earlier values.` : 'No readings yet'} onPointerMove={point} onPointerLeave={() => setAt(-1)} onKeyDown={keys} onBlur={() => setAt(-1)}>
      <svg width={width} height={HEIGHT} aria-hidden="true">
        {[0, 0.5, 1].map((f) => <g key={f}><line className="grid" x1={LEFT} x2={width - RIGHT} y1={y(top * f)} y2={y(top * f)} /><text x={LEFT - 8} y={y(top * f) + 4} textAnchor="end">{show(top * f)}</text></g>)}
        <text x={LEFT} y={HEIGHT - 4}>{time(from)}</text><text x={width - RIGHT} y={HEIGHT - 4} textAnchor="end">{time(to)}</text>
        {limit !== undefined && limit <= top && <><line className="limit" x1={LEFT} x2={width - RIGHT} y1={y(limit)} y2={y(limit)} /><text x={LEFT + 4} y={y(limit) + 14}>Alert at {show(limit)}</text></>}
        {series.map((s) => segments(usable, s.key, bucket).map((part) => part.length === 1 ? <circle key={part[0]!.t} cx={x(part[0]!.t)} cy={y(part[0]!.v)} r="2" fill={s.color} />
          : <g key={part[0]!.t}>{series.length === 1 && <path d={`${line(part, x, y)}L${x(part.at(-1)!.t)} ${y(0)}L${x(part[0]!.t)} ${y(0)}Z`} fill={s.color} opacity=".1" />}<path className="stroke" d={line(part, x, y)} stroke={s.color} /></g>))}
        {current && <><line className="cross" x1={x(current.t)} x2={x(current.t)} y1={TOP} y2={HEIGHT - BOTTOM} />{series.map((s) => typeof current[s.key] === 'number' && <circle key={s.key} className="dot" cx={x(current.t)} cy={y(current[s.key]!)} r="4" fill={s.color} />)}</>}
      </svg>
      {current && <div className="tip" style={x(current.t) > width / 2 ? { right: width - x(current.t) + 12 } : { left: x(current.t) + 12 }}><small>{time(current.t, true)}</small>{series.map((s) => <div key={s.key}><i style={{ background: s.color }} /><b>{typeof current[s.key] === 'number' ? show(current[s.key]!) : '–'}</b> {series.length > 1 && s.name}</div>)}</div>}
      {!usable.length && <p className="no-data">No readings yet. The first one comes within two minutes.</p>}
    </div>
  </figure>
}
const line = (part: { t: number; v: number }[], x: (t: number) => number, y: (v: number) => number) => part.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join('')

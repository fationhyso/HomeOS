export interface Point { t: number; [key: string]: number | null }

/** Splits a line where readings are missing, so an outage shows as a gap and not as a straight line. */
export function segments(points: Point[], key: string, bucket: number): { t: number; v: number }[][] {
  const parts: { t: number; v: number }[][] = []
  let last = -Infinity
  for (const p of points) {
    const v = p[key]
    if (typeof v !== 'number') continue
    if (p.t - last > bucket * 1.5) parts.push([])
    parts.at(-1)!.push({ t: p.t, v }); last = p.t
  }
  return parts
}

/** A round top for the scale, at or above the highest value. */
export function niceTop(max: number) {
  if (!(max > 0)) return 1
  const unit = 10 ** Math.floor(Math.log10(max))
  return ([1, 2, 5, 10].find((n) => n * unit >= max) ?? 10) * unit
}
/** The same for amounts of data, whose units step by 1024. */
export function niceBytes(max: number) {
  const unit = 1024 ** Math.max(0, Math.floor(Math.log(Math.max(1, max)) / Math.log(1024)))
  const top = niceTop(max / unit) * unit
  return top > 512 * unit ? 1024 * unit : top
}
export function nearest(points: Point[], t: number) {
  let best = -1
  points.forEach((p, i) => { if (best < 0 || Math.abs(p.t - t) < Math.abs(points[best]!.t - t)) best = i })
  return best
}

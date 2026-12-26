export type RGB = [number, number, number]

const INK: RGB = [20, 20, 28]

function toHsv([r, g, b]: RGB): RGB {
  const max = Math.max(r, g, b), range = max - Math.min(r, g, b)
  if (!range) return [0, 0, max / 255]
  const h = max === r ? ((g - b) / range + 6) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4
  return [h * 60, range / max, max / 255]
}

function fromHsl(h: number, s: number, l: number): RGB {
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))) }
  return [f(0), f(8), f(4)]
}

function luminance(colour: RGB) {
  const [r, g, b] = colour.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }) as RGB
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: RGB, b: RGB) {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** The picture's strongest hue, lightened until dark text on it is easy to read. */
export function accentFromPixels(data: Uint8ClampedArray): RGB {
  const bins = new Float64Array(36)
  for (let i = 0; i + 3 < data.length; i += 4) {
    const [h, s, v] = toHsv([data[i]!, data[i + 1]!, data[i + 2]!])
    bins[Math.floor(h / 10) % 36]! += s * v * v
  }
  const total = bins.reduce((sum, v) => sum + v, 0)
  const colourful = total > (data.length / 4) * 0.002
  const hue = bins.indexOf(Math.max(...bins)) * 10 + 5
  let lightness = 0.7
  let accent = fromHsl(colourful ? hue : 220, colourful ? 0.75 : 0.35, lightness)
  while (contrast(accent, INK) < 4.5 && lightness < 0.95) accent = fromHsl(hue, 0.75, (lightness += 0.02))
  return accent
}

import { expect, test } from 'vitest'
import { accentFromPixels, contrast } from '../src/home/accent'

const INK: [number, number, number] = [20, 20, 28]
const pixels = (...colours: [number, number, number][]) => new Uint8ClampedArray(colours.flatMap((c) => [...c, 255]))

test('takes its hue from the strongest colour in the picture', () => {
  const [r, g, b] = accentFromPixels(pixels([20, 40, 200], [25, 45, 210], [128, 128, 128]))
  expect(b).toBeGreaterThan(r); expect(b).toBeGreaterThan(g)
})

test.each([
  ['deep blue', [0, 0, 255]], ['red', [255, 0, 0]], ['purple', [90, 0, 160]], ['black', [0, 0, 0]], ['white', [255, 255, 255]], ['grey', [90, 90, 90]],
] as [string, [number, number, number]][])('dark text on the accent from a %s picture reaches 4.5:1', (_, colour) => {
  expect(contrast(accentFromPixels(pixels(colour)), INK)).toBeGreaterThanOrEqual(4.5)
})

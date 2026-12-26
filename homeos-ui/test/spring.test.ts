import { expect, test } from 'vitest'
import { Spring } from '../src/motion/spring'

const run = (s: Spring, seconds: number) => { for (let t = 0; t < seconds; t += 1 / 60) s.step(1 / 60) }

test('settles exactly on its target and reports that it is at rest', () => {
  const s = new Spring(0); s.to(100); run(s, 3)
  expect(s.value).toBe(100)
  expect(s.resting).toBe(true)
})

test('keeps its position and speed when redirected mid-flight', () => {
  const s = new Spring(0); s.to(100); run(s, 0.1)
  const { value, velocity } = s
  expect(velocity).toBeGreaterThan(0)
  s.to(0)
  expect(s.value).toBe(value)
  expect(s.velocity).toBe(velocity)
  s.step(1 / 60)
  expect(s.value).toBeGreaterThan(value)
})

test('jumps straight to the target with reduced motion on', () => {
  const s = new Spring(0, { reduced: () => true }); s.to(100)
  expect(s.value).toBe(100)
  expect(s.resting).toBe(true)
})

test('stays stable after a long frame such as a sleeping tab', () => {
  const s = new Spring(0); s.to(100); s.step(30)
  expect(Math.abs(s.value)).toBeLessThan(200)
  run(s, 3)
  expect(s.value).toBe(100)
})

test('sent back before it has moved, it still reports that it arrived', () => {
  let rests = 0
  const s = new Spring(0, { onRest: () => { rests++ } })
  s.to(1); s.to(0)
  expect(s.resting).toBe(true)
  expect(rests).toBe(1)
})

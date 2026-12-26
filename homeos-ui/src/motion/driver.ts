import { Spring } from './spring'

const live = new Set<Spring>()
let frame = 0, last = 0

function tick(time: number) {
  const seconds = Math.max(0.001, (time - last) / 1000)
  last = time
  for (const spring of [...live]) {
    spring.step(seconds)
    if (spring.resting) live.delete(spring)
  }
  frame = live.size ? requestAnimationFrame(tick) : 0
}

/** Sends a spring towards a target. It can be called again at any moment to change its mind. */
export function send(spring: Spring, target: number, velocity?: number) {
  spring.to(target, velocity)
  if (spring.resting) { live.delete(spring); return }
  live.add(spring)
  if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick) }
}

export function halt(...springs: Spring[]) {
  for (const spring of springs) live.delete(spring)
}

/** Wakes a spring whose value was moved by hand, such as when the layout shifts under it. */
export function nudge(spring: Spring, by: number) {
  spring.value += by
  spring.onChange?.(spring.value, spring.velocity)
  send(spring, spring.target)
}

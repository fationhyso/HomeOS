export interface SpringOptions {
  stiffness?: number
  damping?: number
  /** How close to the target counts as arrived. */
  precision?: number
  reduced?: () => boolean
  onChange?: (value: number, velocity: number) => void
  onRest?: () => void
}

const SUBSTEP = 1 / 240
const MAX_FRAME = 1 / 30

export const prefersReducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** A value with its own speed. It can be redirected at any moment without a jump. */
export class Spring {
  velocity = 0
  target: number
  stiffness: number
  damping: number
  private precision: number
  private reduced: () => boolean
  onChange?: SpringOptions['onChange']
  onRest?: SpringOptions['onRest']

  constructor(public value: number, options: SpringOptions = {}) {
    this.target = value
    this.stiffness = options.stiffness ?? 320
    this.damping = options.damping ?? 26
    this.precision = options.precision ?? 0.01
    this.reduced = options.reduced ?? prefersReducedMotion
    this.onChange = options.onChange
    this.onRest = options.onRest
  }

  get resting() { return this.velocity === 0 && this.value === this.target }

  to(target: number, velocity?: number) {
    this.target = target
    if (velocity !== undefined) this.velocity = velocity
    // Already there counts as arriving, or whoever is waiting for the end would wait forever.
    if (this.reduced() || this.resting) this.finish()
  }

  jump(value: number) {
    this.value = this.target = value
    this.velocity = 0
    this.onChange?.(value, 0)
  }

  step(seconds: number) {
    if (this.resting) return
    let left = Math.min(seconds, MAX_FRAME)
    while (left > 1e-9) {
      const h = Math.min(SUBSTEP, left)
      this.velocity += (-this.stiffness * (this.value - this.target) - this.damping * this.velocity) * h
      this.value += this.velocity * h
      left -= h
    }
    const arrived = Math.abs(this.value - this.target) < this.precision && Math.abs(this.velocity) < this.precision * 8
    if (arrived) this.finish()
    else this.onChange?.(this.value, this.velocity)
  }

  private finish() {
    this.jump(this.target)
    this.onRest?.()
  }
}

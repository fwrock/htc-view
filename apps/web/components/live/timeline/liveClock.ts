/** Smooth between observed live ticks without extrapolating beyond received data.
 * A small visual delay trades snapshot jumps for continuous motion. */
export class LiveClock {
  private from: number
  private target: number
  private started = 0
  private duration = 500
  private lastObservation: number | null = null
  constructor(tick: number) {
    this.from = this.target = tick
  }
  observe(tick: number, now: number) {
    if (tick === this.target) return
    const current = this.at(now)
    this.duration =
      this.lastObservation === null
        ? 500
        : Math.max(100, Math.min(1000, now - this.lastObservation))
    this.lastObservation = now
    this.from = tick < this.target ? tick : current
    this.target = tick
    this.started = now
  }
  at(now: number): number {
    const t = Math.max(0, Math.min(1, (now - this.started) / this.duration))
    return this.from + (this.target - this.from) * t
  }
}

/** Coarse time buckets bound replay work to a slice of the history. Long-lived
 * intervals use an overflow list rather than being duplicated into every bucket. */
export class TimeIndex {
  private min = Infinity
  private max = -Infinity
  private width = 1
  private buckets: Int32Array[] = []
  private overflow = new Int32Array(0)

  constructor(starts: Float64Array, ends: Float64Array) {
    for (let i = 0; i < starts.length; i++) {
      this.min = Math.min(this.min, starts[i]!)
      this.max = Math.max(this.max, ends[i]!)
    }
    this.width = (this.max - this.min || 1) / 256
    const buckets: number[][] = Array.from({ length: 256 }, () => [])
    const overflow: number[] = []
    for (let i = 0; i < starts.length; i++) {
      const a = this.bucket(starts[i]!),
        b = this.bucket(ends[i]!)
      if (b - a > 16) {
        overflow.push(i)
        continue
      }
      for (let j = a; j <= b; j++) buckets[j]!.push(i)
    }
    this.buckets = buckets.map((items) => Int32Array.from(items))
    this.overflow = Int32Array.from(overflow)
  }
  private bucket(tick: number): number {
    return Math.max(
      0,
      Math.min(255, Math.floor((tick - this.min) / this.width))
    )
  }
  sizeAt(tick: number): number {
    if (tick < this.min || tick > this.max) return 0
    return this.buckets[this.bucket(tick)]!.length + this.overflow.length
  }
  *query(tick: number): Generator<number> {
    if (tick < this.min || tick > this.max) return
    yield* this.buckets[this.bucket(tick)]!
    yield* this.overflow
  }
}

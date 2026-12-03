import { useEffect, useRef, useState } from "react"
import { LiveClock } from "./liveClock"

export function useSmoothLiveTick(latestTick: number): number {
  const clock = useRef<LiveClock | null>(null)
  if (clock.current === null) {
    clock.current = new LiveClock(latestTick)
  }
  const [tick, setTick] = useState(latestTick)
  useEffect(() => {
    clock.current!.observe(latestTick, performance.now())
    let raf: number
    const animate = (now: number) => {
      const next = clock.current!.at(now)
      setTick(next)
      if (next !== latestTick) raf = requestAnimationFrame(animate)
    }
    raf = requestAnimationFrame(animate)
    return () => cancelAnimationFrame(raf)
  }, [latestTick])
  return tick
}

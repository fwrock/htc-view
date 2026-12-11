import { useEffect, useMemo, useRef, useState } from "react"
import type { LinksTable, NodesTable } from "../types/replay"
import type { LiveEnvelope } from "../types/live"
import { PersonActivityStore, type PulseSnapshot } from "./personActivityStore"

/** One row of the ETL's `person_events.json` (same shape as a live envelope, minus the run id). */
export interface PersonEventRow { entityId: string; tick: number; label: string; data: Record<string, unknown> }

/** Snapshot granularity, in simulated seconds. Building a snapshot is O(persons), so it is
 * not redone on every animation frame; the traces still use the smooth clock. */
const SNAPSHOT_STEP_SECONDS = 10

/** Drives a `PersonActivityStore` from a finished run's `person_events.json`, so the replay
 * viewer shows Pulso with exactly the logic of the live one.
 *
 * The store only moves forward, so playback feeds it events up to the current tick through a
 * cursor; a seek backwards (or to before the cursor) rebuilds it from the start, replaying up to
 * the target tick. That costs O(events up to the tick) on a backward seek, which is fine for the
 * run sizes the replay already handles and avoids snapshotting the store at checkpoints. */
export function usePulseReplay(
  events: PersonEventRow[] | undefined,
  nodes: NodesTable,
  links: LinksTable,
  ticksPerSecond: number,
  tick: number,
  expectedPopulation: number,
  enabled: boolean
): PulseSnapshot | undefined {
  const state = useRef<{ store: PersonActivityStore; cursor: number; lastTick: number } | null>(null)
  const [pulse, setPulse] = useState<PulseSnapshot | undefined>()
  const bucket = Math.floor(tick / Math.max(1, SNAPSHOT_STEP_SECONDS * ticksPerSecond))

  const fresh = useMemo(() => () => {
    const store = new PersonActivityStore(nodes, undefined, Math.round(900 * ticksPerSecond), Math.round(4 * 3600 * ticksPerSecond), links, ticksPerSecond)
    store.setExpected(expectedPopulation)
    return { store, cursor: 0, lastTick: -Infinity }
  }, [nodes, links, ticksPerSecond, expectedPopulation])

  useEffect(() => { state.current = null; setPulse(undefined) }, [events, fresh])

  useEffect(() => {
    if (!enabled || !events) return
    if (!state.current || tick < state.current.lastTick) state.current = fresh()
    const s = state.current
    while (s.cursor < events.length && events[s.cursor]!.tick <= tick) {
      const r = events[s.cursor++]!
      s.store.ingest({ simulationId: "", entityId: r.entityId, tick: r.tick, lamportTick: r.tick, label: r.label, data: r.data } as LiveEnvelope)
    }
    s.lastTick = tick
    setPulse(s.store.snapshot())
    // `tick` is deliberately not a dependency: the snapshot is rebuilt per bucket, not per frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, events, bucket, fresh])

  return enabled ? pulse : undefined
}

"use client"

import { useMemo } from "react"
import type { BoundingBox } from "./types/replay"
import type { PulseSnapshot } from "./live/personActivityStore"
import { aggregateArcs, binPulse, createPulseArcsLayer, createPulseLayer } from "./map/layers/pulseLayer"
import { carTrailPieces, createPulseOpenTripsLayer, createPulseTripsLayer, tripTrailPieces } from "./map/layers/pulseTripsLayer"

/** deck.gl layers of the Pulso view, shared by the live and replay viewers. The hex columns are
 *  rebuilt only when `pulse` changes; the traces use the (smooth) clock so they animate between
 *  snapshots. Scale follows the scenario: ~25 cells across the bounding-box diagonal and the
 *  tallest column ≈ 6 cells high, so a 700 m toy network and a metropolis both stay readable. */
/** Hex cell size (meters) for a scenario: ~25 cells across the bounding-box diagonal. */
export function cellMetersFor(bb: BoundingBox | null | undefined): number {
  const diagM = bb ? Math.hypot((bb.maxLat - bb.minLat) * 110540,
    (bb.maxLon - bb.minLon) * 111320 * Math.cos(((bb.minLat + bb.maxLat) / 2) * Math.PI / 180)) : 20000
  return Math.max(20, diagM / 25)
}

export function usePulseLayers(
  pulse: PulseSnapshot | undefined,
  currentTick: number,
  boundingBox: BoundingBox | null | undefined,
  ticksPerSecond: number,
  show: { columns: boolean; arcs: boolean } = { columns: true, arcs: false }
) {
  const cell = cellMetersFor(boundingBox)
  const columns = useMemo(() => {
    if (!pulse || !show.columns) return null
    const cells = binPulse(pulse.points, cell)
    const max = Math.max(1, ...cells.map(c => c.total))
    return createPulseLayer(cells, cell, (cell * 6) / max)
  }, [pulse, cell, show.columns])
  const arcs = useMemo(() => pulse && show.arcs ? createPulseArcsLayer(aggregateArcs(pulse.od, cell)) : null, [pulse, cell, show.arcs])
  return useMemo(() => {
    if (!pulse) return []
    const tail = Math.max(300, 900 * ticksPerSecond)
    return [
      ...(arcs ? [arcs] : []),
      ...(columns ? [columns, createPulseOpenTripsLayer(pulse.openTrips),
        createPulseTripsLayer([...tripTrailPieces(pulse.trips, currentTick, tail), ...carTrailPieces(pulse.carRuns, currentTick, tail)])] : []),
    ]
  }, [columns, arcs, pulse, currentTick, ticksPerSecond])
}

export function PulseToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} aria-pressed={on}
      style={{ position: "absolute", right: 12, bottom: 12, zIndex: 3, padding: "6px 12px", borderRadius: 6, background: on ? "#2196f3" : "#18181bee", color: "white", fontSize: 12 }}>
      {on ? "Pulso: ligado" : "Pulso"}
    </button>
  )
}

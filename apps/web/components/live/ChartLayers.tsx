"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { ColumnLayer } from "@deck.gl/layers"
import type { LinksTable, SegmentsTable, StopConfig } from "./types/replay"
import type { LiveTransitStore } from "./live/liveTransitStore"
import { linkSpeeds, linkVelocityColor } from "./map/nodeColor"

/** Everything below is computed per *time bucket*, not per animation frame: each query walks the
 *  active segments or the stops, so doing it at 60 fps would be wasted work. */
const bucketOf = (tick: number, ticksPerSecond: number, seconds: number) => Math.floor(tick / Math.max(1, seconds * ticksPerSecond))

export interface ChartToggleState { pulse: boolean; arcs: boolean; transit: boolean; congestion: boolean; series: boolean }
export const NO_CHARTS: ChartToggleState = { pulse: false, arcs: false, transit: false, congestion: false, series: false }
/** Charts drawn as 3D columns/arcs: they want a tilted camera. */
export const wantsTilt = (c: ChartToggleState) => c.pulse || c.arcs || c.transit || c.congestion

const LABELS: Record<keyof ChartToggleState, string> = {
  pulse: "Pulso (colunas e traços)", arcs: "Arcos origem-destino", transit: "Carga do transporte",
  congestion: "Congestionamento", series: "Séries no tempo",
}

export function ChartToggles({ value, onChange, available }: {
  value: ChartToggleState; onChange: (v: ChartToggleState) => void; available: Partial<Record<keyof ChartToggleState, boolean>>
}) {
  const keys = (Object.keys(LABELS) as (keyof ChartToggleState)[]).filter(k => available[k] !== false)
  return (
    <div style={{ position: "absolute", right: 12, bottom: 12, zIndex: 3, background: "rgba(20,20,24,.92)", color: "white",
      padding: "8px 10px", borderRadius: 6, fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
      <b style={{ fontSize: 11, color: "#9aa" }}>Gráficos</b>
      {keys.map(k => (
        <label key={k} style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
          <input type="checkbox" checked={value[k]} onChange={e => onChange({ ...value, [k]: e.target.checked })} />
          {LABELS[k]}
        </label>
      ))}
    </div>
  )
}

/** Columns at stops: height = people waiting, color = occupancy of the vehicle serving the stop
 *  (green → red). Only stops with data in the transit store's window are drawn. */
export function useTransitLoadLayer(transit: LiveTransitStore | undefined, stops: StopConfig[], tick: number, ticksPerSecond: number, cellMeters: number, enabled: boolean) {
  const bucket = bucketOf(tick, ticksPerSecond, 5)
  return useMemo(() => {
    if (!enabled || !transit) return []
    const rows: { position: [number, number]; waiting: number; occupancy: number; label: string }[] = []
    for (const s of stops) {
      const st = transit.stopAt(s.stopId, tick)
      if (!st) continue
      const waiting = st.lines.reduce((n, l) => n + (l.waiting ?? 0), 0)
      const occ = Math.max(0, ...st.lines.map(l => l.vehicle?.occupancy ?? 0))
      rows.push({ position: [s.lon, s.lat], waiting, occupancy: occ, label: s.label || s.stopId })
    }
    const max = Math.max(1, ...rows.map(r => r.waiting))
    return [new ColumnLayer({
      id: "transit-load", data: rows, diskResolution: 12, radius: cellMeters * 0.3, extruded: true, pickable: true,
      getPosition: (d: typeof rows[number]) => d.position,
      getElevation: (d: typeof rows[number]) => (d.waiting / max) * cellMeters * 6 + cellMeters * 0.2,
      getFillColor: (d: typeof rows[number]) => { const t = Math.min(1, d.occupancy / 100); return [Math.round(60 + 195 * t), Math.round(200 - 140 * t), 90, 230] as [number, number, number, number] },
      transitions: { getElevation: 400 },
    })]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, transit, stops, bucket, cellMeters])
}

/** Columns at link midpoints: height = how slow the link is relative to its free speed
 *  (1 − v/v_free), color from the same scale as the velocity link coloring. Links without active
 *  vehicles in the bucket are not drawn. */
export function useCongestionLayer(links: LinksTable, segments: SegmentsTable, tick: number, ticksPerSecond: number,
  freeSpeed: Map<string, number>, cellMeters: number, enabled: boolean) {
  const bucket = bucketOf(tick, ticksPerSecond, 5)
  const index = useMemo(() => { const m = new Map<string, number>(); for (let i = 0; i < links.length; i++) m.set(links.linkId[i]!, i); return m }, [links])
  return useMemo(() => {
    if (!enabled) return []
    const rows: { position: [number, number]; slow: number; color: [number, number, number] }[] = []
    for (const [id, speed] of linkSpeeds(segments, tick)) {
      const i = index.get(id); const free = freeSpeed.get(id) ?? 0
      if (i === undefined || free <= 0) continue
      rows.push({ position: [(links.lon0[i]! + links.lon1[i]!) / 2, (links.lat0[i]! + links.lat1[i]!) / 2],
        slow: Math.min(1, Math.max(0, 1 - speed / free)), color: linkVelocityColor(speed, free) })
    }
    return [new ColumnLayer({
      id: "congestion-columns", data: rows, diskResolution: 8, radius: cellMeters * 0.18, extruded: true, pickable: true,
      getPosition: (d: typeof rows[number]) => d.position,
      getElevation: (d: typeof rows[number]) => d.slow * cellMeters * 5 + cellMeters * 0.05,
      getFillColor: (d: typeof rows[number]) => [...d.color, 220] as [number, number, number, number],
      transitions: { getElevation: 400 },
    })]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, segments, bucket, index, freeSpeed, cellMeters, links])
}

export interface SeriesSample { tick: number; vehicles: number; meanSpeed: number; travelers: number }

/** One sample per simulated minute. Keyed by bucket, so scrubbing back in a replay overwrites
 *  samples instead of duplicating them. */
export function useSeries(segments: SegmentsTable, tick: number, ticksPerSecond: number, travelers: number, enabled: boolean): SeriesSample[] {
  const store = useRef(new Map<number, SeriesSample>())
  const [samples, setSamples] = useState<SeriesSample[]>([])
  const bucket = bucketOf(tick, ticksPerSecond, 60)
  useEffect(() => {
    if (!enabled) return
    let n = 0, sum = 0
    for (let i = 0; i < segments.length; i++) {
      if (tick < segments.startTick[i]! || tick >= segments.endTick[i]!) continue
      n++
      if (Number.isFinite(segments.speedKmh[i])) sum += segments.speedKmh[i]!
    }
    store.current.set(bucket, { tick, vehicles: n, meanSpeed: n ? sum / n : 0, travelers })
    if (store.current.size > 1500) store.current.delete(Math.min(...store.current.keys()))
    setSamples([...store.current.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]))
    // `tick`/`travelers` are read at the bucket boundary on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, bucket, segments])
  return samples
}

export function SeriesPanel({ samples, tick, dayTicks }: { samples: SeriesSample[]; tick: number; dayTicks: number }) {
  const W = 240, H = 44
  const x = (t: number) => Math.min(1, t / dayTicks) * W
  const spark = (pick: (s: SeriesSample) => number, color: string, label: string) => {
    const max = Math.max(1, ...samples.map(pick))
    const pts = samples.map(s => `${x(s.tick).toFixed(1)},${(H - (pick(s) / max) * H).toFixed(1)}`).join(" ")
    const last = samples.at(-1)
    return (
      <div key={label}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "#9aa" }}>
          <span>{label}</span><span style={{ color }}>{last ? Math.round(pick(last)).toLocaleString() : "–"} <small>(máx {Math.round(max).toLocaleString()})</small></span>
        </div>
        <svg width={W} height={H} style={{ display: "block", background: "#10161d" }}>
          {samples.length > 1 && <polyline points={pts} fill="none" stroke={color} strokeWidth={1.5} />}
          <line x1={x(tick)} x2={x(tick)} y1={0} y2={H} stroke="white" strokeWidth={1} />
        </svg>
      </div>
    )
  }
  return (
    <div style={{ position: "absolute", right: 12, top: 64, width: W + 20, color: "white", background: "rgba(14,18,24,.97)", border: "1px solid #2a3340",
      borderRadius: 8, padding: 10, zIndex: 3, display: "flex", flexDirection: "column", gap: 8, fontFamily: "ui-monospace, monospace" }}>
      {spark(s => s.vehicles, "#26c6da", "veículos ativos")}
      {spark(s => s.meanSpeed, "#66bb6a", "velocidade média (km/h)")}
      {spark(s => s.travelers, "#ffffff", "pessoas em deslocamento")}
    </div>
  )
}

import { ArcLayer, ColumnLayer } from "@deck.gl/layers"
import type { PulseOd } from "../../live/personActivityStore"
import type { PulsePoint } from "../../live/personActivityStore"

export const PULSE_COLORS: [number, number, number][] = [
  [33, 150, 243], // home
  [255, 179, 0], // work
  [38, 198, 218], // school
  [158, 158, 158], // other
  [255, 255, 255], // traveling
]

export interface PulseCell { position: [number, number]; counts: number[]; total: number; dominant: number }

/** Bins people into a flat-top hex grid (cell size in meters, equirectangular around the data's
 * mean latitude) and keeps the per-category counts of each cell. */
export function binPulse(points: PulsePoint[], cellMeters: number): PulseCell[] {
  if (!points.length) return []
  const lat0 = points.reduce((s, p) => s + p.lat, 0) / points.length
  const mx = 111320 * Math.cos((lat0 * Math.PI) / 180)
  const my = 110540
  const r = cellMeters
  const cells = new Map<string, { x: number; y: number; counts: number[] }>()
  for (const p of points) {
    const x = (p.lon * mx) / r, y = (p.lat * my) / r
    // axial hex rounding (pointy-top)
    const q = (Math.sqrt(3) / 3) * x - y / 3, rr = (2 / 3) * y
    let cx = Math.round(q), cz = Math.round(rr), cy = Math.round(-q - rr)
    const dx = Math.abs(cx - q), dy = Math.abs(cy - (-q - rr)), dz = Math.abs(cz - rr)
    if (dx > dy && dx > dz) cx = -cy - cz
    else if (dy > dz) cy = -cx - cz
    else cz = -cx - cy
    const key = `${cx},${cz}`
    let c = cells.get(key)
    if (!c) {
      const hx = Math.sqrt(3) * (cx + cz / 2), hy = 1.5 * cz
      cells.set(key, (c = { x: hx, y: hy, counts: [0, 0, 0, 0, 0] }))
    }
    for (let i = 0; i < 5; i++) c.counts[i]! += p.counts[i]!
  }
  return [...cells.values()].map(c => {
    const total = c.counts.reduce((a, b) => a + b, 0)
    let dominant = 0
    // "traveling" never wins the color: it is a trace in the original, not a stay.
    for (let i = 1; i < 4; i++) if (c.counts[i]! > c.counts[dominant]!) dominant = i
    return { position: [(c.x * r) / mx, (c.y * r) / my] as [number, number], counts: c.counts, total, dominant }
  })
}

export function createPulseLayer(cells: PulseCell[], cellMeters: number, heightPerPerson: number) {
  return new ColumnLayer<PulseCell>({
    id: "pulse-columns",
    data: cells,
    diskResolution: 6,
    radius: cellMeters * 0.55,
    extruded: true,
    getPosition: d => d.position,
    getElevation: d => d.total * heightPerPerson,
    getFillColor: d => [...PULSE_COLORS[d.dominant]!, 235] as [number, number, number, number],
    pickable: true,
    material: { ambient: 0.6, diffuse: 0.6, shininess: 24 },
    transitions: { getElevation: 400 },
    updateTriggers: { getElevation: [heightPerPerson] },
  })
}

/** Flat-top hex grid helper shared by the columns and the arcs: snaps a point to the center of its
 *  cell (cell size in meters, equirectangular around `lat0`). */
export function hexSnapper(lat0: number, cellMeters: number) {
  const mx = 111320 * Math.cos((lat0 * Math.PI) / 180), my = 110540, r = cellMeters
  return (lon: number, lat: number): { key: string; pos: [number, number] } => {
    const x = (lon * mx) / r, y = (lat * my) / r
    const q = (Math.sqrt(3) / 3) * x - y / 3, rr = (2 / 3) * y
    let cx = Math.round(q), cz = Math.round(rr), cy = Math.round(-q - rr)
    const dx = Math.abs(cx - q), dy = Math.abs(cy - (-q - rr)), dz = Math.abs(cz - rr)
    if (dx > dy && dx > dz) cx = -cy - cz
    else if (dy > dz) cy = -cx - cz
    else cz = -cx - cy
    return { key: `${cx},${cz}`, pos: [(Math.sqrt(3) * (cx + cz / 2) * r) / mx, (1.5 * cz * r) / my] }
  }
}

export interface PulseArc { from: [number, number]; to: [number, number]; n: number }

/** Aggregates the node-level OD flows into hex-to-hex arcs (cell size in meters); flows inside one
 *  cell are dropped, they would be a dot. */
export function aggregateArcs(od: PulseOd[], cellMeters: number): PulseArc[] {
  if (!od.length) return []
  const lat0 = od.reduce((s, o) => s + o.from[1], 0) / od.length
  const snap = hexSnapper(lat0, cellMeters)
  const out = new Map<string, PulseArc>()
  for (const o of od) {
    const a = snap(o.from[0], o.from[1]), b = snap(o.to[0], o.to[1])
    if (a.key === b.key) continue
    const k = `${a.key}>${b.key}`, cur = out.get(k)
    if (cur) cur.n += o.n
    else out.set(k, { from: a.pos, to: b.pos, n: o.n })
  }
  return [...out.values()]
}

export function createPulseArcsLayer(arcs: PulseArc[]) {
  const max = Math.max(1, ...arcs.map(a => a.n))
  return new ArcLayer<PulseArc>({
    id: "pulse-od-arcs",
    data: arcs,
    getSourcePosition: d => d.from,
    getTargetPosition: d => d.to,
    getSourceColor: [33, 150, 243, 200],
    getTargetColor: [255, 179, 0, 200],
    getWidth: d => 1 + 5 * Math.sqrt(d.n / max),
    widthUnits: "pixels",
    getHeight: 0.6,
    pickable: true,
  })
}

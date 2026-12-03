import { visibleLinkIndices } from "../linkSpatialIndex"
import { LineLayer } from "@deck.gl/layers"
import type { RailLinksTable } from "../../types/replay"
import { LANE_WIDTH_M } from "../entityGeometry"
import { offsetPolyline, sleeperSegments, type Segment } from "../laneGeometry"
import { touchesWindow, type ViewWindow } from "./laneLayer"

/** Standard gauge is 1.435 m; rails sit half of that either side of the track centre. */
const GAUGE_M = 1.435
const TRACK_SPACING_M = 4

interface RailStroke {
  linkId: string
  segment: Segment
  widthM: number
  color: [number, number, number, number]
}

const BED = { rail: [104, 94, 84, 235], subway: [76, 72, 108, 235] } as const
const SLEEPER: [number, number, number, number] = [128, 92, 60, 255]
const STEEL: [number, number, number, number] = [214, 220, 228, 255]

function tracksOf(railLinks: RailLinksTable, i: number): { coords: [number, number][]; subway: boolean }[] {
  const base: [number, number][] = [[railLinks.lon0[i]!, railLinks.lat0[i]!], [railLinks.lon1[i]!, railLinks.lat1[i]!]]
  const subway = Boolean(railLinks.subwayLine[i])
  const n = Math.max(1, railLinks.lanes[i]!)
  return Array.from({ length: n }, (_, k) => ({
    coords: n === 1 ? base : offsetPolyline(base, (k - (n - 1) / 2) * TRACK_SPACING_M),
    subway,
  }))
}

const staticStrokes = new WeakMap<RailLinksTable, { bed: RailStroke[]; fine: RailStroke[] }>()
function baseStrokes(railLinks: RailLinksTable) {
  const cached = staticStrokes.get(railLinks)
  if (cached) return cached
  const bed: RailStroke[] = [], fine: RailStroke[] = []
  for (let i = 0; i < railLinks.length; i++) {
    for (const { coords, subway } of tracksOf(railLinks, i)) {
      bed.push({ linkId: railLinks.linkId[i]!, segment: [coords[0]!, coords[coords.length - 1]!], widthM: Math.min(LANE_WIDTH_M, TRACK_SPACING_M - 0.4), color: [...BED[subway ? "subway" : "rail"]] as RailStroke["color"] })
      for (const side of [-GAUGE_M / 2, GAUGE_M / 2]) {
        const rail = offsetPolyline(coords, side)
        fine.push({ linkId: railLinks.linkId[i]!, segment: [rail[0]!, rail[rail.length - 1]!], widthM: 0.14, color: STEEL })
      }
    }
  }
  const result = { bed, fine }
  staticStrokes.set(railLinks, result)
  return result
}

/** Clip long tracks before generating sub-metre sleepers. */
function clipTrack(coords: [number, number][], w: ViewWindow): [number, number][] | null {
  const a = coords[0]!, b = coords[coords.length - 1]!
  const dx = b[0] - a[0], dy = b[1] - a[1]
  let lo = 0, hi = 1
  for (const [p, q] of [[-dx, a[0] - w.west], [dx, w.east - a[0]], [-dy, a[1] - w.south], [dy, w.north - a[1]]] as [number, number][]) {
    if (p === 0) { if (q < 0) return null; continue }
    const t = q / p
    if (p < 0) lo = Math.max(lo, t)
    else hi = Math.min(hi, t)
    if (lo > hi) return null
  }
  return [[a[0] + lo * dx, a[1] + lo * dy], [a[0] + hi * dx, a[1] + hi * dy]]
}
function detailStrokes(railLinks: RailLinksTable, detail: ViewWindow | null): RailStroke[] {
  const sleepers: RailStroke[] = []
  if (!detail) return sleepers
  for (const i of visibleLinkIndices(railLinks, detail)) {
    for (const { coords } of tracksOf(railLinks, i)) {
      if (!touchesWindow(coords, detail)) continue
      const clipped = clipTrack(coords, detail)
      if (!clipped) continue
      for (const segment of sleeperSegments(clipped, 0.7, 1.2))
        sleepers.push({ linkId: railLinks.linkId[i]!, segment, widthM: 0.26, color: SLEEPER })
    }
  }
  return sleepers
}

export function buildRailStrokes(railLinks: RailLinksTable, detail: ViewWindow | null): { bed: RailStroke[]; fine: RailStroke[] } {
  const base = baseStrokes(railLinks)
  return detail ? { bed: base.bed, fine: [...base.fine, ...detailStrokes(railLinks, detail)] } : base
}

function strokeLayer(id: string, data: RailStroke[], minPx: number, color?: (id: string) => [number, number, number]): LineLayer<RailStroke> {
  return new LineLayer<RailStroke>({
    id, data,
    getSourcePosition: (d) => d.segment[0],
    getTargetPosition: (d) => d.segment[1],
    getColor: (d) => color ? color(d.linkId) : d.color,
    updateTriggers: { getColor: color },
    getWidth: (d) => d.widthM,
    widthUnits: "meters",
    widthMinPixels: minPx,
    pickable: false,
  })
}

/** Rail network drawn as railway: bed, sleepers and two rails — never as a road-like stroke. */
export function createRailLinkLayers(railLinks: RailLinksTable, detail: ViewWindow | null, color?: (id: string) => [number, number, number]): LineLayer<RailStroke>[] {
  const { bed, fine } = baseStrokes(railLinks)
  return [strokeLayer("rail-bed", bed, 2, color), strokeLayer("rail-detail", fine, 0, color),
    strokeLayer("rail-sleepers", detailStrokes(railLinks, detail), 0, color)]
}

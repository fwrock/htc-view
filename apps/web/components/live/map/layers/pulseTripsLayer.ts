import { PathLayer } from "@deck.gl/layers"
import type { PulseCarRun, PulseOpenTrip, PulseTrip } from "../../live/personActivityStore"

type LonLat = [number, number]
export interface TrailPiece { path: LonLat[]; alpha: number }

const PIECES = 8

/** Turns finished/known-duration trips into short, fading line pieces for time `tick`.
 *
 *  A trip goes from node A to node B during [t0, t1]; its head is at fraction
 *  f = (tick - t0) / (t1 - t0) of the straight chord (the engine reports node-to-node legs, not
 *  per-street progress). The tail is the stretch covered in the previous `tailTicks`, cut in
 *  PIECES parts whose alpha grows toward the head (the "comet" effect deck.gl's TripsLayer does
 *  in a shader; plain JS here because the active trip count is small and it avoids a new
 *  dependency). After arrival the head stays at B while the tail shrinks until it vanishes at
 *  t1 + tailTicks, so a trip we only learn about on arrival still leaves a fading trace. */
export function tripTrailPieces(trips: PulseTrip[], tick: number, tailTicks: number): TrailPiece[] {
  const out: TrailPiece[] = []
  for (const t of trips) {
    if (tick < t.t0 || tick > t.t1 + tailTicks) continue
    const dur = Math.max(1, t.t1 - t.t0)
    const head = Math.min(1, (tick - t.t0) / dur)
    const tail = Math.max(0, (tick - tailTicks - t.t0) / dur)
    if (head <= tail) continue
    const at = (f: number): LonLat => [t.from[0] + (t.to[0] - t.from[0]) * f, t.from[1] + (t.to[1] - t.from[1]) * f]
    for (let i = 0; i < PIECES; i++) {
      const f0 = tail + ((head - tail) * i) / PIECES, f1 = tail + ((head - tail) * (i + 1)) / PIECES
      out.push({ path: [at(f0), at(f1)], alpha: (i + 1) / PIECES })
    }
  }
  return out
}

export function createPulseTripsLayer(pieces: TrailPiece[]) {
  return new PathLayer<TrailPiece>({
    id: "pulse-trips",
    data: pieces,
    getPath: d => d.path,
    getColor: d => [255, 255, 255, Math.round(40 + 215 * d.alpha)],
    getWidth: 4,
    widthUnits: "pixels",
    capRounded: true,
    pickable: false,
  })
}

/** Faint origin–destination lines for trips that started but whose arrival is not known yet. */
export function createPulseOpenTripsLayer(open: PulseOpenTrip[]) {
  return new PathLayer<PulseOpenTrip>({
    id: "pulse-open-trips",
    data: open,
    getPath: d => [d.from, d.to],
    getColor: [255, 255, 255, 60],
    getWidth: 2,
    widthUnits: "pixels",
    pickable: false,
  })
}

const dist = (a: LonLat, b: LonLat) => Math.hypot((b[0] - a[0]) * 111320 * Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180), (b[1] - a[1]) * 110540)

/** Sub-polyline of `path` from distance fraction 0 to `f` (keeps interior vertices, so a
 *  curved street is followed rather than cut). */
function head(path: LonLat[], f: number): LonLat[] {
  if (f >= 1) return path
  const cum = [0]
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1]! + dist(path[i - 1]!, path[i]!))
  const target = f * cum[cum.length - 1]!
  const out: LonLat[] = [path[0]!]
  for (let i = 1; i < path.length; i++) {
    if (cum[i]! <= target) { out.push(path[i]!); continue }
    const t = (target - cum[i - 1]!) / Math.max(1e-9, cum[i]! - cum[i - 1]!)
    out.push([path[i - 1]![0] + (path[i]![0] - path[i - 1]![0]) * t, path[i - 1]![1] + (path[i]![1] - path[i - 1]![1]) * t])
    break
  }
  return out
}

/** Trails of vehicles that carry a person, built from the links the vehicle itself reported
 *  (`enter_link`), so they follow the real streets with no route computed or sent. A link is
 *  drawn up to the vehicle's position while it is on it (time mapped linearly onto the link),
 *  whole afterwards, and fades with the time since the vehicle left it. */
export function carTrailPieces(runs: PulseCarRun[], tick: number, tailTicks: number): TrailPiece[] {
  const out: TrailPiece[] = []
  for (const r of runs) {
    if (tick < r.t0 || tick > r.t1 + tailTicks) continue
    const onLink = tick <= r.t1
    const f = onLink ? (tick - r.t0) / Math.max(1, r.t1 - r.t0) : 1
    const alpha = onLink ? 1 : 1 - (tick - r.t1) / tailTicks
    out.push({ path: head(r.path, f), alpha })
  }
  return out
}

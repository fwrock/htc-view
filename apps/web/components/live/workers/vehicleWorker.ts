/// <reference lib="webworker" />
import { TimeIndex } from "./timeIndex"
import {
  entityAngle,
  lanePosition,
  positionInLane,
} from "../map/entityGeometry"
import { buildSegmentBuffers, type SegmentBuffers } from "./segmentBuffers"
import {
  buildBoundsGrid,
  queryGrid,
  estimateGridCandidates,
  type Bounds,
  type SpatialGrid,
} from "./spatialGrid"
import { speedColor } from "../map/speedColor"
import {
  positionOnPackedRoad,
  directionOnPackedRoad,
} from "../map/roadGeometry"

// Avoids pulling in `lib.dom` (already loaded by the app's tsconfig) fighting with
// `lib.webworker`'s conflicting `self` type — cast once, use the narrow surface we need.
const ctx = self as unknown as DedicatedWorkerGlobalScope

// Hard safety cap on how many vehicles a single frame response can carry, regardless of how
// many are actually active+visible. Beyond this, the caller should be on the aggregated
// heatmap path instead of asking for individual points — see docs/KNOWN_GAPS.md.
const MAX_OUTPUT = 300_000

let buffers: SegmentBuffers | null = null
let grid: SpatialGrid | null = null
let timeIndex: TimeIndex | null = null
let datasetVersion = 0
let configuration: {
  freeSpeedLookup: Map<string, number>
  roads?: Map<string, import("../map/roadGeometry").IndexedRoad>
  laneCounts?: Map<string, number>
} = { freeSpeedLookup: new Map() }

type InitMessage = {
  type: "init"
  datasetVersion?: number
  buffers?: SegmentBuffers
  segments?: import("../types/replay").SegmentsTable
  freeSpeedLookup?: Map<string, number>
  roads?: Map<string, import("../map/roadGeometry").IndexedRoad>
  laneCounts?: Map<string, number>
}
type FrameRequest = {
  type: "frame"
  requestId: number
  currentTick: number
  bounds: Bounds
}
type InMessage =
  | InitMessage
  | FrameRequest
  | { type: "configure"; configuration: typeof configuration }

ctx.onmessage = (event: MessageEvent<InMessage>) => {
  const msg = event.data
  if (msg.type === "configure") {
    configuration = msg.configuration
    return
  }
  if (msg.type === "init") {
    datasetVersion = msg.datasetVersion ?? 0
    buffers =
      msg.buffers ??
      buildSegmentBuffers(
        msg.segments!,
        msg.freeSpeedLookup ?? configuration.freeSpeedLookup,
        msg.roads ?? configuration.roads,
        msg.laneCounts ?? configuration.laneCounts,
        false
      )
    // Index full polylines, not just endpoint chords, without scanning every curved
    // segment again on every frame. Reuse path bounds for segments on the same road.
    const pathBounds = new Map<number, number[]>()
    const boxes = new Float64Array(buffers.length * 4)
    for (let i = 0; i < buffers.length; i++) {
      const p = buffers.roads?.pathIndex[i] ?? -1
      let box = pathBounds.get(p)
      if (p >= 0 && !box) {
        let west = Infinity,
          south = Infinity,
          east = -Infinity,
          north = -Infinity
        const roads = buffers.roads!
        for (let j = roads.offsets[p]!; j < roads.offsets[p + 1]!; j++) {
          west = Math.min(west, roads.coordinates[j * 2]!)
          east = Math.max(east, roads.coordinates[j * 2]!)
          south = Math.min(south, roads.coordinates[j * 2 + 1]!)
          north = Math.max(north, roads.coordinates[j * 2 + 1]!)
        }
        box = [west, south, east, north]
        pathBounds.set(p, box)
      }
      box ??= [
        Math.min(buffers.lon0[i]!, buffers.lon1[i]!),
        Math.min(buffers.lat0[i]!, buffers.lat1[i]!),
        Math.max(buffers.lon0[i]!, buffers.lon1[i]!),
        Math.max(buffers.lat0[i]!, buffers.lat1[i]!),
      ]
      const margin = (Math.max(1, buffers.laneCount[i]!) * 4 + 2) / 111195
      const lonMargin =
        margin / Math.max(0.01, Math.cos((box[1]! * Math.PI) / 180))
      boxes.set(
        [
          box[0]! - lonMargin,
          box[1]! - margin,
          box[2]! + lonMargin,
          box[3]! + margin,
        ],
        i * 4
      )
    }
    grid = buildBoundsGrid(boxes)
    timeIndex = new TimeIndex(buffers.startTick, buffers.endTick)
    ctx.postMessage({ type: "ready", datasetVersion, length: buffers.length })
    return
  }
  if (msg.type === "frame") {
    if (!buffers || !grid) return
    computeFrame(buffers, grid, msg.requestId, msg.currentTick, msg.bounds)
  }
}

function computeFrame(
  b: SegmentBuffers,
  g: SpatialGrid,
  requestId: number,
  currentTick: number,
  bounds: Bounds
): void {
  // Cull before allocating output buffers. Shared event boundaries produce one entity.
  const active = new Map<number, number>()
  const candidates =
    timeIndex!.sizeAt(currentTick) < estimateGridCandidates(g, bounds)
      ? timeIndex!.query(currentTick)
      : queryGrid(g, bounds)
  for (const i of candidates) {
    if (
      g.boxes[i * 4]! > bounds.east ||
      g.boxes[i * 4 + 2]! < bounds.west ||
      g.boxes[i * 4 + 1]! > bounds.north ||
      g.boxes[i * 4 + 3]! < bounds.south
    )
      continue
    if (currentTick < b.startTick[i]! || currentTick > b.endTick[i]!) continue
    const previous = active.get(b.entityIndex[i]!)
    if (
      previous === undefined ||
      b.startTick[i]! > b.startTick[previous]! ||
      (b.startTick[i] === b.startTick[previous] && i > previous)
    )
      active.set(b.entityIndex[i]!, i)
  }
  const cap = Math.min(active.size, MAX_OUTPUT)
  const positions = new Float32Array(cap * 2)
  const segmentIndices = new Uint32Array(cap)
  const angles = new Float32Array(cap)
  const lanes = new Float32Array(cap)
  const colors = new Uint8Array(cap * 3)
  const weights = new Float32Array(cap) // congestion weight for the heatmap path: 1/speed
  let count = 0
  let truncated = false

  for (const i of active.values()) {
    const start = b.startTick[i]!
    const end = b.endTick[i]!
    if (currentTick < start || currentTick > end) continue

    const span = end - start
    const t =
      span <= 0 ? 1 : Math.min(1, Math.max(0, (currentTick - start) / span))
    const frac = b.startFrac[i]! + (b.endFrac[i]! - b.startFrac[i]!) * t
    const roadPosition = b.roads ? positionOnPackedRoad(b.roads, i, frac) : null
    let lat = roadPosition?.[1] ?? b.lat0[i]! + (b.lat1[i]! - b.lat0[i]!) * frac
    let lon = roadPosition?.[0] ?? b.lon0[i]! + (b.lon1[i]! - b.lon0[i]!) * frac
    const angle =
      ((b.roads ? directionOnPackedRoad(b.roads, i, frac) : null) ??
        entityAngle([b.lon0[i]!, b.lat0[i]!], [b.lon1[i]!, b.lat1[i]!])) +
      (b.endFrac[i]! < b.startFrac[i]! ? 180 : 0)
    const lane = lanePosition(b.startLane[i], b.endLane[i], t, b.laneCount[i]!)
    ;[lon, lat] = positionInLane([lon, lat], angle, lane, b.laneCount[i]!)
    if (
      lon < bounds.west ||
      lon > bounds.east ||
      lat < bounds.south ||
      lat > bounds.north
    )
      continue
    if (count >= MAX_OUTPUT) {
      truncated = true
      break
    }
    const [r, g2, bl] = speedColor(b.speedKmh[i]!, b.freeSpeedKmh[i]!)
    const speed = b.speedKmh[i]!

    positions[count * 2] = lon
    positions[count * 2 + 1] = lat
    colors[count * 3] = r
    colors[count * 3 + 1] = g2
    colors[count * 3 + 2] = bl
    weights[count] = speed > 0 ? 1 / speed : 1
    angles[count] = angle
    lanes[count] = lane ?? NaN
    segmentIndices[count] = i
    count++
  }

  // `.slice()` (not `.subarray()`) so the transferred buffer is exactly the size actually
  // used — a `.subarray()` view still points at the full `MAX_OUTPUT`-sized allocation
  // underneath, which would transfer far more bytes than necessary once `count` is small.
  const outPositions = positions.slice(0, count * 2)
  const outIndices = segmentIndices.slice(0, count)
  const outColors = colors.slice(0, count * 3)
  const outWeights = weights.slice(0, count)
  const outAngles = angles.slice(0, count)
  const outLanes = lanes.slice(0, count)
  ctx.postMessage(
    {
      type: "frame",
      datasetVersion,
      angles: outAngles,
      lanes: outLanes,
      requestId,
      count,
      positions: outPositions,
      colors: outColors,
      segmentIndices: outIndices,
      weights: outWeights,
      truncated,
    },
    [
      outPositions.buffer,
      outColors.buffer,
      outWeights.buffer,
      outIndices.buffer,
      outAngles.buffer,
      outLanes.buffer,
    ]
  )
}

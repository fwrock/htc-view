import type { SegmentsTable } from "../types/replay"
import {
  packRoads,
  type IndexedRoad,
  type PackedRoads,
} from "../map/roadGeometry"

/** Numeric attributes for worker interpolation. The default copies source arrays so
 * callers may transfer the result without detaching their input. The worker passes
 * copy=false because postMessage has already given it independent source arrays. */
export interface SegmentBuffers {
  entityIndex: Uint32Array
  startLane: Float32Array
  endLane: Float32Array
  laneCount: Float32Array
  roads?: PackedRoads
  length: number
  lat0: Float32Array
  lon0: Float32Array
  lat1: Float32Array
  lon1: Float32Array
  startTick: Float64Array
  endTick: Float64Array
  startFrac: Float32Array
  endFrac: Float32Array
  speedKmh: Float32Array
  freeSpeedKmh: Float32Array
}

export function buildSegmentBuffers(
  segments: SegmentsTable,
  freeSpeedLookup: Map<string, number>,
  roads?: Map<string, IndexedRoad>,
  laneCounts?: Map<string, number>,
  copy = true
): SegmentBuffers {
  const n = segments.length
  const freeSpeedKmh = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    freeSpeedKmh[i] = freeSpeedLookup.get(segments.linkId[i]!) ?? 40
  }
  const entities = new Map<string, number>()
  const entityIndex = Uint32Array.from(segments.vehicleId, (id, i) => {
    const key = `${segments.vehicleKind[i]}:${id}`
    if (!entities.has(key)) entities.set(key, entities.size)
    return entities.get(key)!
  })
  return {
    entityIndex,
    roads: roads?.size ? packRoads(roads, segments.linkId) : undefined,
    length: n,
    startLane:
      (copy ? segments.startLane?.slice() : segments.startLane) ??
      new Float32Array(n).fill(NaN),
    endLane:
      (copy ? segments.endLane?.slice() : segments.endLane) ??
      new Float32Array(n).fill(NaN),
    laneCount: Float32Array.from(
      segments.linkId,
      (id) => laneCounts?.get(id) ?? 1
    ),
    lat0: copy ? segments.lat0.slice() : segments.lat0,
    lon0: copy ? segments.lon0.slice() : segments.lon0,
    lat1: copy ? segments.lat1.slice() : segments.lat1,
    lon1: copy ? segments.lon1.slice() : segments.lon1,
    startTick: copy ? segments.startTick.slice() : segments.startTick,
    endTick: copy ? segments.endTick.slice() : segments.endTick,
    startFrac: copy ? segments.startFrac.slice() : segments.startFrac,
    endFrac: copy ? segments.endFrac.slice() : segments.endFrac,
    speedKmh: copy ? segments.speedKmh.slice() : segments.speedKmh,
    freeSpeedKmh,
  }
}

/** ArrayBuffers eligible for the worker's `postMessage` transfer list — after this, the main
 * thread's copies (not the originals in `SegmentsTable`, these are already independent slices)
 * are no longer usable, which is fine since nothing on the main thread reads `SegmentBuffers`
 * directly once it's handed to the worker. */
export function segmentBufferTransferList(
  buffers: SegmentBuffers
): ArrayBufferLike[] {
  const transfers: ArrayBufferLike[] = [
    buffers.entityIndex.buffer,
    buffers.startLane.buffer,
    buffers.endLane.buffer,
    buffers.laneCount.buffer,
    buffers.lat0.buffer,
    buffers.lon0.buffer,
    buffers.lat1.buffer,
    buffers.lon1.buffer,
    buffers.startTick.buffer,
    buffers.endTick.buffer,
    buffers.startFrac.buffer,
    buffers.endFrac.buffer,
    buffers.speedKmh.buffer,
    buffers.freeSpeedKmh.buffer,
  ]
  if (buffers.roads)
    transfers.push(
      buffers.roads.pathIndex.buffer,
      buffers.roads.offsets.buffer,
      buffers.roads.coordinates.buffer,
      buffers.roads.cumulative.buffer
    )
  return transfers
}

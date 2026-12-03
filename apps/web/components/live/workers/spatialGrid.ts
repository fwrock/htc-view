/** Conservative spatial index: long links and curved paths are indexed by their full
 * bounds. Large boxes live in an overflow list to keep index memory bounded. */
export interface Bounds {
  west: number
  south: number
  east: number
  north: number
}
export interface SpatialGrid {
  minLat: number
  maxLat: number
  minLon: number
  maxLon: number
  cols: number
  rows: number
  cellWidth: number
  cellHeight: number
  buckets: Map<number, Int32Array>
  overflow: Int32Array
  boxes: Float64Array
}

export function buildSpatialGrid(
  lat0: ArrayLike<number>,
  lon0: ArrayLike<number>,
  lat1: ArrayLike<number>,
  lon1: ArrayLike<number>,
  targetCellsPerAxis = 200
): SpatialGrid {
  const boxes = new Float64Array(lat0.length * 4)
  for (let i = 0; i < lat0.length; i++)
    boxes.set(
      [
        Math.min(lon0[i]!, lon1[i]!),
        Math.min(lat0[i]!, lat1[i]!),
        Math.max(lon0[i]!, lon1[i]!),
        Math.max(lat0[i]!, lat1[i]!),
      ],
      i * 4
    )
  return buildBoundsGrid(boxes, targetCellsPerAxis)
}

export function buildBoundsGrid(boxes: Float64Array, cells = 200): SpatialGrid {
  let minLat = Infinity,
    maxLat = -Infinity,
    minLon = Infinity,
    maxLon = -Infinity
  for (let i = 0; i < boxes.length; i += 4) {
    minLon = Math.min(minLon, boxes[i]!)
    minLat = Math.min(minLat, boxes[i + 1]!)
    maxLon = Math.max(maxLon, boxes[i + 2]!)
    maxLat = Math.max(maxLat, boxes[i + 3]!)
  }
  if (!Number.isFinite(minLat)) minLat = maxLat = minLon = maxLon = 0
  const cols = cells,
    rows = cells
  const cellWidth = (maxLon - minLon || 1) / cols
  const cellHeight = (maxLat - minLat || 1) / rows
  const lists = new Map<number, number[]>(),
    overflow: number[] = []
  for (let i = 0; i < boxes.length / 4; i++) {
    const x0 = clamp(
      Math.floor((boxes[i * 4]! - minLon) / cellWidth),
      0,
      cols - 1
    )
    const x1 = clamp(
      Math.floor((boxes[i * 4 + 2]! - minLon) / cellWidth),
      0,
      cols - 1
    )
    const y0 = clamp(
      Math.floor((boxes[i * 4 + 1]! - minLat) / cellHeight),
      0,
      rows - 1
    )
    const y1 = clamp(
      Math.floor((boxes[i * 4 + 3]! - minLat) / cellHeight),
      0,
      rows - 1
    )
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) {
      overflow.push(i)
      continue
    }
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const key = y * cols + x
        let list = lists.get(key)
        if (!list) {
          list = []
          lists.set(key, list)
        }
        list.push(i)
      }
  }
  return {
    minLat,
    maxLat,
    minLon,
    maxLon,
    cols,
    rows,
    cellWidth,
    cellHeight,
    boxes,
    overflow: Int32Array.from(overflow),
    buckets: new Map(
      [...lists].map(([key, indices]) => [key, Int32Array.from(indices)])
    ),
  }
}

/** Each candidate is returned once, including when a link crosses several cells. */
export function* queryGrid(g: SpatialGrid, b: Bounds): Generator<number> {
  if (
    b.east < g.minLon ||
    b.west > g.maxLon ||
    b.north < g.minLat ||
    b.south > g.maxLat
  )
    return
  const x0 = clamp(Math.floor((b.west - g.minLon) / g.cellWidth), 0, g.cols - 1)
  const x1 = clamp(Math.floor((b.east - g.minLon) / g.cellWidth), 0, g.cols - 1)
  const y0 = clamp(
    Math.floor((b.south - g.minLat) / g.cellHeight),
    0,
    g.rows - 1
  )
  const y1 = clamp(
    Math.floor((b.north - g.minLat) / g.cellHeight),
    0,
    g.rows - 1
  )
  const seen = new Set<number>()
  const overlaps = (i: number) =>
    g.boxes[i * 4]! <= b.east &&
    g.boxes[i * 4 + 2]! >= b.west &&
    g.boxes[i * 4 + 1]! <= b.north &&
    g.boxes[i * 4 + 3]! >= b.south
  for (const i of g.overflow)
    if (overlaps(i)) {
      seen.add(i)
      yield i
    }
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      for (const i of g.buckets.get(y * g.cols + x) ?? []) {
        if (seen.has(i)) continue
        seen.add(i)
        if (overlaps(i)) yield i
      }
    }
}
function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

/** Conservative estimate used to choose the cheaper spatial or temporal query. */
export function estimateGridCandidates(g: SpatialGrid, b: Bounds): number {
  if (
    b.east < g.minLon ||
    b.west > g.maxLon ||
    b.north < g.minLat ||
    b.south > g.maxLat
  )
    return 0
  const x0 = clamp(Math.floor((b.west - g.minLon) / g.cellWidth), 0, g.cols - 1)
  const x1 = clamp(Math.floor((b.east - g.minLon) / g.cellWidth), 0, g.cols - 1)
  const y0 = clamp(
    Math.floor((b.south - g.minLat) / g.cellHeight),
    0,
    g.rows - 1
  )
  const y1 = clamp(
    Math.floor((b.north - g.minLat) / g.cellHeight),
    0,
    g.rows - 1
  )
  let count = g.overflow.length
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      count += g.buckets.get(y * g.cols + x)?.length ?? 0
  return count
}

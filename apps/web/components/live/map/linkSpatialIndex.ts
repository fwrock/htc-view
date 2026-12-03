import type { LinksTable } from "../types/replay"
import {
  buildBoundsGrid,
  queryGrid,
  type Bounds,
  type SpatialGrid,
} from "../workers/spatialGrid"
type SpatialLinks = Pick<
  LinksTable,
  | "length"
  | "linkId"
  | "lat0"
  | "lon0"
  | "lat1"
  | "lon1"
  | "lanes"
  | "roadNetwork"
>
const indices = new WeakMap<SpatialLinks, SpatialGrid>()

export function visibleLinkIndices(
  links: SpatialLinks,
  bounds: Bounds
): Iterable<number> {
  let index = indices.get(links)
  if (!index) {
    const boxes = new Float64Array(links.length * 4)
    for (let i = 0; i < links.length; i++) {
      const coords = links.roadNetwork?.links[links.linkId[i]!]
        ?.coordinates ?? [
        [links.lon0[i]!, links.lat0[i]!],
        [links.lon1[i]!, links.lat1[i]!],
      ]
      let west = Infinity,
        south = Infinity,
        east = -Infinity,
        north = -Infinity
      for (const p of coords) {
        west = Math.min(west, p[0]!)
        east = Math.max(east, p[0]!)
        south = Math.min(south, p[1]!)
        north = Math.max(north, p[1]!)
      }
      // Include lane/sidewalk offsets near a viewport boundary.
      const margin = (Math.max(1, links.lanes[i]!) * 4 + 10) / 111195
      const lonMargin =
        margin / Math.max(0.01, Math.cos((south * Math.PI) / 180))
      boxes.set(
        [west - lonMargin, south - margin, east + lonMargin, north + margin],
        i * 4
      )
    }
    index = buildBoundsGrid(boxes)
    indices.set(links, index)
  }
  return queryGrid(index, bounds)
}

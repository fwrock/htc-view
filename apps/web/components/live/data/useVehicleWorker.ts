import { useEffect, useRef, useState } from "react"
import type { SegmentsTable } from "../types/replay"
import type { Bounds } from "../workers/spatialGrid"
import type { IndexedRoad } from "../map/roadGeometry"
import { SceneQueue } from "../workers/sceneQueue"

export interface WorkerFrame {
  segmentIndices: Uint32Array
  count: number
  positions: Float32Array
  angles: Float32Array
  lanes: Float32Array
  colors: Uint8Array
  weights: Float32Array
  truncated: boolean
  version: number
  /** Metadata paired with this frame while the next live snapshot is indexing. */
  segments: SegmentsTable
}
type FrameRequest = { currentTick: number; bounds: Bounds }
type Dataset = {
  segments: SegmentsTable
  freeSpeedLookup: Map<string, number>
  roads?: Map<string, IndexedRoad>
  laneCounts?: Map<string, number>
}

/** Persistent worker shared by all representations. Camera requests and live
 * snapshots coalesce; buffer construction and indexing run off the UI thread. */
export function useVehicleWorker(
  segments: SegmentsTable,
  freeSpeedLookup: Map<string, number>,
  currentTick: number,
  bounds: Bounds | null,
  roads?: Map<string, IndexedRoad>,
  laneCounts?: Map<string, number>
): WorkerFrame | null {
  const queueRef = useRef<SceneQueue<Dataset, FrameRequest> | null>(null)
  const revision = useRef(0)
  const source = useRef(segments)
  const frameVersion = useRef(0)
  const requestId = useRef(0)
  const [frame, setFrame] = useState<WorkerFrame | null>(null)
  useEffect(() => {
    const worker = new Worker(
      new URL("../workers/vehicleWorker.ts", import.meta.url),
      { type: "module" }
    )
    let lastConfiguration: Dataset | undefined
    const queue = new SceneQueue<Dataset, FrameRequest>(
      (dataset) => {
        source.current = dataset.segments
        if (
          !lastConfiguration ||
          lastConfiguration.freeSpeedLookup !== dataset.freeSpeedLookup ||
          lastConfiguration.roads !== dataset.roads ||
          lastConfiguration.laneCounts !== dataset.laneCounts
        ) {
          worker.postMessage({
            type: "configure",
            configuration: {
              freeSpeedLookup: dataset.freeSpeedLookup,
              roads: dataset.roads,
              laneCounts: dataset.laneCounts,
            },
          })
        }
        lastConfiguration = dataset
        worker.postMessage({
          type: "init",
          datasetVersion: ++revision.current,
          segments: dataset.segments,
        })
      },
      (request) => {
        worker.postMessage({
          type: "frame",
          requestId: ++requestId.current,
          ...request,
        })
      }
    )
    queueRef.current = queue
    worker.onmessage = ({ data: msg }: MessageEvent) => {
      if (msg.datasetVersion !== revision.current) return
      if (msg.type === "ready") queue.completeInit()
      else if (msg.type === "frame") {
        setFrame({
          ...msg,
          version: ++frameVersion.current,
          segments: source.current,
        })
        queue.completeFrame()
      }
    }
    return () => {
      worker.terminate()
      queueRef.current = null
    }
  }, [])
  useEffect(() => {
    queueRef.current?.updateDataset({
      segments,
      freeSpeedLookup,
      roads,
      laneCounts,
    })
  }, [segments, freeSpeedLookup, roads, laneCounts])
  useEffect(() => {
    if (bounds) queueRef.current?.updateFrame({ currentTick, bounds })
  }, [currentTick, bounds, segments, freeSpeedLookup, roads, laneCounts])
  return frame
}

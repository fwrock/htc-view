import type { WorkerFrame } from "../data/useVehicleWorker"
import type { VehiclePosition } from "./layers/vehicleScatterLayer"

/** Materialize only visible, active vehicles; interpolation stays in the worker. */
export function workerVehiclePositions(
  frame: WorkerFrame,
  speeds: Map<string, number>
): VehiclePosition[] {
  const s = frame.segments
  return Array.from({ length: frame.count }, (_, j) => {
    const i = frame.segmentIndices[j]!
    return {
      vehicleId: s.vehicleId[i]!,
      vehicleKind: s.vehicleKind[i]!,
      linkId: s.linkId[i]!,
      position: [frame.positions[j * 2]!, frame.positions[j * 2 + 1]!] as [
        number,
        number,
      ],
      angle: frame.angles[j]!,
      lane: Number.isNaN(frame.lanes[j]!) ? undefined : frame.lanes[j]!,
      speedKmh: s.speedKmh[i]!,
      freeSpeedKmh: speeds.get(s.linkId[i]!) ?? 40,
      co2Grams: s.co2Grams[i]!,
      noxGrams: s.noxGrams[i]!,
      pm25Grams: s.pm25Grams[i]!,
    }
  })
}

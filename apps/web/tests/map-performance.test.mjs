import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import test from "node:test"
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (error) {
      if (
        error.code === "ERR_MODULE_NOT_FOUND" &&
        specifier.startsWith(".") &&
        context.parentURL?.includes("/components/live/")
      )
        return next(`${specifier}.ts`, context)
      throw error
    }
  },
})
const { buildSpatialGrid, buildBoundsGrid, queryGrid } =
  await import("../components/live/workers/spatialGrid.ts")
const { SceneQueue } = await import("../components/live/workers/sceneQueue.ts")
const { LiveClock } = await import("../components/live/timeline/liveClock.ts")
const { indexRoad } = await import("../components/live/map/roadGeometry.ts")
const { workerVehiclePositions } =
  await import("../components/live/map/workerVehiclePositions.ts")
const { computeVehiclePositions } =
  await import("../components/live/map/layers/vehicleScatterLayer.ts")
const view = { west: 1.9999, east: 2.0001, south: 47.9999, north: 48.0001 }

test("index finds long crossing links once, including overflow and outside extents", () => {
  const grid = buildSpatialGrid([48, 47], [0, 0], [48, 49], [10, 10])
  assert.deepEqual([...queryGrid(grid, view)], [0, 1])
  assert.equal(
    [...queryGrid(grid, { west: 12, east: 13, south: 48, north: 49 })].length,
    0
  )
  const small = buildBoundsGrid(
    new Float64Array([0, 0, 0.01, 0.01, 1, 1, 1, 1])
  )
  assert.deepEqual(
    [...queryGrid(small, { west: 0, east: 0.02, south: 0, north: 0.02 })],
    [0]
  )
  assert.deepEqual(
    [...queryGrid(buildBoundsGrid(new Float64Array()), view)],
    []
  )
})

test("snapshots and paused camera views coalesce without starving frames", () => {
  const sent = []
  const queue = new SceneQueue(
    (d) => sent.push(["init", d]),
    (f) => sent.push(["frame", f])
  )
  queue.updateDataset("initial")
  queue.updateFrame("first")
  queue.updateDataset("old snapshot")
  queue.updateDataset("latest snapshot")
  queue.completeInit()
  assert.deepEqual(sent, [
    ["init", "initial"],
    ["frame", "first"],
  ])
  queue.updateFrame("intermediate camera")
  queue.updateFrame("final camera")
  queue.completeFrame()
  assert.deepEqual(sent.at(-1), ["init", "latest snapshot"])
  queue.updateDataset("next snapshot")
  queue.completeInit()
  assert.deepEqual(sent.at(-1), ["frame", "final camera"])
  queue.completeFrame()
  assert.deepEqual(sent.at(-1), ["init", "next snapshot"])
  queue.completeInit()
  queue.updateFrame("paused final view")
  assert.deepEqual(sent.at(-1), ["frame", "paused final view"])
})

test("live clock interpolates observations, freezes without data and resets on rewind", () => {
  const clock = new LiveClock(10)
  clock.observe(20, 1000)
  assert.equal(clock.at(1000), 10)
  assert.equal(clock.at(1250), 15)
  assert.equal(clock.at(3000), 20)
  clock.observe(30, 3000)
  assert.equal(clock.at(3500), 25)
  clock.observe(5, 3500)
  assert.equal(clock.at(3500), 5)
  assert.equal(clock.at(10000), 5)
})

function segments(rows) {
  const numberColumn = (key) => Float64Array.from(rows, (r) => r[key] ?? 0)
  return {
    length: rows.length,
    vehicleId: rows.map((r) => r.id ?? "car"),
    vehicleKind: rows.map(() => "Car"),
    linkId: rows.map((r) => r.link ?? "curve"),
    startTick: numberColumn("start"),
    endTick: numberColumn("end"),
    startFrac: numberColumn("from"),
    endFrac: numberColumn("to"),
    lat0: new Float32Array(rows.length).fill(48),
    lat1: new Float32Array(rows.length).fill(48),
    lon0: new Float32Array(rows.length).fill(1),
    lon1: new Float32Array(rows.length).fill(3),
    speedKmh: new Float32Array(rows.length).fill(30),
    co2Grams: new Float32Array(rows.length).fill(2),
    noxGrams: new Float32Array(rows.length).fill(1),
    pm25Grams: new Float32Array(rows.length).fill(0.1),
  }
}
const messages = []
const scope = { postMessage: (message) => messages.push(message) }
const previousSelf = globalThis.self
try {
  globalThis.self = scope
  await import("../components/live/workers/vehicleWorker.ts")
} finally {
  if (previousSelf === undefined) delete globalThis.self
  else globalThis.self = previousSelf
}
const send = (data) => scope.onmessage({ data })

test("worker culls curved routes, preserves reverse headings, emissions and snapshot identity", () => {
  // The curve reaches the viewport away from its endpoint chord.
  const curve = indexRoad({
    coordinates: [
      [1, 47],
      [2, 48],
      [3, 47],
    ],
  })
  const data = segments([{ start: 0, end: 10, from: 1, to: 0 }])
  const speeds = new Map([["curve", 40]]),
    roads = new Map([["curve", curve]])
  send({
    type: "init",
    datasetVersion: 7,
    segments: data,
    freeSpeedLookup: speeds,
    roads,
  })
  send({ type: "frame", requestId: 1, currentTick: 5, bounds: view })
  const frame = messages.at(-1)
  assert.equal(frame.datasetVersion, 7)
  assert.equal(frame.count, 1)
  const expected = computeVehiclePositions(data, 5, speeds, roads)[0]
  const actual = workerVehiclePositions({ ...frame, segments: data }, speeds)[0]
  assert.ok(Math.abs(actual.angle - expected.angle) < 1e-4)
  assert.ok(Math.abs(actual.position[0] - expected.position[0]) < 1e-5)
  assert.equal(actual.co2Grams, 2)
  send({
    type: "frame",
    requestId: 2,
    currentTick: 5,
    bounds: { west: 20, east: 21, south: 20, north: 21 },
  })
  assert.equal(messages.at(-1).count, 0)
  const next = segments([{ id: "next-car", start: 0, end: 10, from: 0, to: 1 }])
  send({
    type: "init",
    datasetVersion: 8,
    segments: next,
    freeSpeedLookup: speeds,
    roads,
  })
  send({ type: "frame", requestId: 3, currentTick: 5, bounds: view })
  assert.equal(messages.at(-1).datasetVersion, 8)
  // A retained frame still resolves against its original metadata.
  assert.equal(
    workerVehiclePositions({ ...frame, segments: data }, speeds)[0].vehicleId,
    "car"
  )
})

test("worker chooses one segment at a shared event boundary in every representation", () => {
  const data = segments([
    { start: 0, end: 10, from: 0, to: 0.5 },
    { start: 10, end: 20, from: 0.5, to: 1 },
  ])
  send({
    type: "init",
    datasetVersion: 9,
    segments: data,
    freeSpeedLookup: new Map(),
  })
  send({ type: "frame", requestId: 4, currentTick: 10, bounds: view })
  assert.equal(messages.at(-1).count, 1)
  assert.equal(messages.at(-1).segmentIndices[0], 1)
})

test("spatial query bounds work to the visible region on a city-sized curved network", () => {
  const boxes = new Float64Array(40000 * 4)
  for (let i = 0; i < 40000; i++) {
    const x = i % 200,
      y = Math.floor(i / 200)
    boxes.set([x, y, x + 0.1, y + 0.1], i * 4)
  }
  const index = buildBoundsGrid(boxes)
  assert.deepEqual(
    [
      ...queryGrid(index, {
        west: 100.02,
        east: 100.08,
        south: 100.02,
        north: 100.08,
      }),
    ],
    [20100]
  )
})

const { TimeIndex } = await import("../components/live/workers/timeIndex.ts")
test("temporal index supports seeks, inclusive boundaries and long-running intervals", () => {
  const starts = Float64Array.from([0, 5, 10, 1000]),
    ends = Float64Array.from([5, 10, 10000, 1001])
  const index = new TimeIndex(starts, ends)
  const active = (tick) =>
    [...index.query(tick)]
      .filter((i) => starts[i] <= tick && ends[i] >= tick)
      .sort((a, b) => a - b)
  assert.deepEqual(active(5), [0, 1])
  assert.deepEqual(active(10), [1, 2])
  assert.deepEqual(active(1000), [2, 3])
  assert.deepEqual(active(0), [0])
  assert.deepEqual(active(-1), [])
  assert.deepEqual(active(10001), [])
  assert.equal(
    new TimeIndex(new Float64Array(), new Float64Array()).sizeAt(0),
    0
  )
})

const { buildRailStrokes } =
  await import("../components/live/map/layers/railLinkLayer.ts")
test("rail base buffers survive camera changes and sleepers are clipped on long links", () => {
  const rail = {
    length: 1,
    linkId: ["rail"],
    lat0: new Float32Array([48]),
    lat1: new Float32Array([48]),
    lon0: new Float32Array([0]),
    lon1: new Float32Array([10]),
    lanes: new Int32Array([1]),
    subwayLine: [""],
  }
  const base = buildRailStrokes(rail, null),
    near = buildRailStrokes(rail, view)
  assert.equal(base.bed, near.bed)
  assert.equal(base.fine, buildRailStrokes(rail, null).fine)
  assert.ok(near.fine.length > 2 && near.fine.length < 100)
})

test("worker selects the active time slice when the viewport covers the entire history", () => {
  const data = segments(
    Array.from({ length: 1000 }, (_, i) => ({
      id: String(i),
      start: i * 10,
      end: i * 10 + 5,
      from: 0,
      to: 1,
    }))
  )
  send({
    type: "init",
    datasetVersion: 10,
    segments: data,
    freeSpeedLookup: new Map(),
  })
  send({
    type: "frame",
    requestId: 5,
    currentTick: 5002,
    bounds: { west: 0, east: 4, south: 47, north: 49 },
  })
  assert.equal(messages.at(-1).count, 1)
  assert.equal(messages.at(-1).segmentIndices[0], 500)
})

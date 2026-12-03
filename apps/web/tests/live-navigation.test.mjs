import assert from "node:assert/strict"
import test from "node:test"
import { liveMapHref } from "../lib/live-navigation.ts"
const query = options => new URL(liveMapHref(options), "http://localhost").searchParams

test("live OSM entry stays available with no scenario after a platform restart", () => {
  const params = query({})
  assert.equal(params.get("background"), "osm")
  assert.equal(params.has("scenario"), false)
  assert.equal(params.has("simulationId"), false)
})
test("refresh restores the loaded scenario and exact live run identity", () => {
  const params = query({ loadedScenario: "tl_100pct_meso", simulationId: "active-run" })
  assert.equal(params.get("scenario"), "tl_100pct_meso")
  assert.equal(params.get("simulationId"), "active-run")
  assert.equal(params.get("background"), "osm")
})
test("selected scenario can open before loading without binding a previous run", () => {
  const params = query({ selectedScenario: "beluga:tl_100pct_meso", simulationId: "old-run" })
  assert.equal(params.get("scenario"), "tl_100pct_meso")
  assert.equal(params.has("simulationId"), false)
})
test("the loaded engine scenario wins over a different draft selection", () => {
  const params = query({ loadedScenario: "tl_100pct_meso", selectedScenario: "beluga:tl_100pct_micro", simulationId: "active-run" })
  assert.equal(params.get("scenario"), "tl_100pct_meso")
  assert.equal(params.get("simulationId"), "active-run")
})

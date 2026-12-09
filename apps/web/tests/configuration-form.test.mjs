import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { schemaInitialValue, schemaMatches, updateConfiguration } from "../lib/configuration-form.ts"

const contracts = name => JSON.parse(readFileSync(new URL(`../../../../htc-scenarios/schemas/configuration/${name}.schema.json`, import.meta.url), "utf8"))

test("editing a dotted HTC key preserves unrelated keys and the source object", () => {
  const doc = { models: { parameters: { "htc.meso.carry-rounding": true, "htc.routing.cache-strategy": "disabled" } } }
  const changed = updateConfiguration(doc, ["models", "parameters", "htc.meso.carry-rounding"], false)
  assert.equal(changed.models.parameters["htc.meso.carry-rounding"], false)
  assert.equal(doc.models.parameters["htc.meso.carry-rounding"], true)
  assert.equal(changed.models.parameters["htc.routing.cache-strategy"], "disabled")
  assert.equal("htc.meso.carry-rounding" in updateConfiguration(changed, ["models", "parameters", "htc.meso.carry-rounding"], undefined).models.parameters, false)
})

test("optional blocks are built from required fields and leave optional policy unset", () => {
  const schema = contracts("simulation")
  const initial = schemaInitialValue(schema)
  assert.equal(initial.format, "htc.simulation.v2")
  assert.equal(typeof initial.clock.duration, "number")
  assert.equal(initial.models.namespace, "hybrid")
  assert.equal("parameters" in initial.models, false)
  assert.equal("executionSettingsFile" in initial, false)
})

test("canonical schema drives execution choices and search, without model parameters", () => {
  const schema = contracts("simulation.settings")
  assert.deepEqual(schema.properties.synchronization.properties.timeManagerType.enum, ["discrete-event", "time-warp"])
  assert.equal(schemaMatches(schema, [], "htc.time-manager.total-instances"), true)
  assert.equal(schemaMatches(schema, [], "htc.meso.carry-rounding"), false)
  assert.equal(schemaMatches(contracts("simulation"), [], "htc.meso.carry-rounding"), true)
})

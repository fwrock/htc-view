import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { configurationSchema, modelInstanceSchema, schemaInitialValue, schemaMatches, updateConfiguration } from "../lib/configuration-form.ts"

const root = new URL("../../../../htc-scenarios/schemas/configuration/", import.meta.url)
const load = name => JSON.parse(readFileSync(new URL(name,root),"utf8"))
const modules = load("models/index.json").models.map(module => ({...module,parameters:load(`models/${module.parameters}`)}))
const contracts = {simulation:load("simulation.schema.json"),execution_settings:load("simulation.settings.schema.json"),models:modules}

test("editing array instances preserves dotted keys, bindings, siblings and the source", () => {
  const doc = {models:[{id:"transport",namespaces:["mobility"],parameters:{"htc.meso.carry-rounding":true,"htc.routing.cache-strategy":"disabled"}},
    {id:"society",namespaces:["civil"],parameters:{}}]}
  const changed = updateConfiguration(doc,["models","0","parameters","htc.meso.carry-rounding"],false)
  assert.equal(changed.models[0].parameters["htc.meso.carry-rounding"],false)
  assert.equal(doc.models[0].parameters["htc.meso.carry-rounding"],true)
  assert.equal(changed.models[0].parameters["htc.routing.cache-strategy"],"disabled")
  assert.deepEqual(changed.models[1],doc.models[1])
  const removed = updateConfiguration(changed,["models","0","parameters","htc.meso.carry-rounding"],undefined)
  assert.equal("htc.meso.carry-rounding" in removed.models[0].parameters,false)
  assert.deepEqual(updateConfiguration(doc,["models","0"],undefined).models,[doc.models[1]])
})

test("required arrays initialize from the current catalog without a format version", () => {
  const initial = schemaInitialValue(configurationSchema(contracts))
  assert.equal(initial.format,"htc.simulation")
  assert.equal(typeof initial.clock.duration,"number")
  assert.equal(initial.models.length,1)
  assert.deepEqual(initial.models[0].namespaces,["mobility"])
  assert.equal("executionSettingsFile" in initial,false)
  assert.equal(schemaInitialValue({type:"number",exclusiveMinimum:0}),1)
})

test("catalog parameters are searchable inside model arrays and stay out of execution", () => {
  assert.deepEqual(contracts.execution_settings.properties.synchronization.properties.timeManagerType.enum,["discrete-event","time-warp"])
  assert.equal(schemaMatches(contracts.execution_settings,[],"htc.time-manager.total-instances"),true)
  assert.equal(schemaMatches(contracts.execution_settings,[],"htc.meso.carry-rounding"),false)
  assert.equal(schemaMatches(configurationSchema(contracts),[],"htc.meso.carry-rounding"),true)
})

test("each model gets its registered parameter and resource vocabulary", () => {
  const model = {id:"transport",namespaces:["mobility"]}
  const schema = modelInstanceSchema(model,modules,[model],[{id:"roads",loader:"road-network"},{id:"other",loader:"other"}],contracts.simulation.properties.models.items)
  assert.ok(schema.properties.parameters.properties["htc.mobility.meso.bicycle-speed-mps"])
  assert.equal("htc.civil.enabled" in schema.properties.parameters.properties,false)
  assert.deepEqual(schema.properties.resources.properties.roadNetwork.enum,["roads"])
  assert.equal("parameters" in contracts.simulation.properties.models.items.properties,true)
})

test("couplings require bindings to compatible model instance ids", () => {
  const models = [{id:"transport",namespaces:["mobility"]},{id:"society",namespaces:["civil"]},{id:"coupling",namespaces:["civil-mobility"]}]
  const schema = modelInstanceSchema(models[2],modules,models,[],contracts.simulation.properties.models.items)
  assert.deepEqual(schema.properties.bindings.required.sort(),["civil","mobility"])
  assert.deepEqual(schema.properties.bindings.properties.mobility.enum,["transport"])
  assert.deepEqual(schema.properties.bindings.properties.civil.enum,["society"])
  assert.ok(schema.required.includes("bindings"))
})

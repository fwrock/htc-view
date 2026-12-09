import test from "node:test"
import assert from "node:assert/strict"
import { defaultActor, setPath } from "../lib/actor-contract-form.ts"

function schema(namespace, cls = `${namespace}.actor.Car`) {
  return { title: cls, "x-htc-class": cls, "x-htc-model-namespace": namespace,
    "x-htc-dependencies": [{name:"from_node",class:"Node",required:true,relation:"reference"}],
    properties: {data: {properties: {dataType: {const: `model.${namespace}.entity.state.CarState`}}}} }
}

test("actor defaults and dependency classes keep the scenario's model namespace", () => {
  const actor = defaultActor(schema("mobility"), [], 12)
  assert.equal(actor.typeActor, "mobility.actor.Car")
  assert.equal(actor.data.dataType, "model.mobility.entity.state.CarState")
  assert.equal(actor.dependencies.from_node.classType, "mobility.actor.Node")
  assert.equal(defaultActor(schema("hybrid"), [], 13).dependencies.from_node.classType, "hybrid.actor.Node")
})

test("civil aliases select the state preferred by the scenario contract", () => {
  const civil = schema("mobility", "civil.actor.Police")
  civil.properties.data.properties.dataType = {enum:["model.hybrid.entity.state.PersonState", "model.mobility.entity.state.PersonState"],default:"model.mobility.entity.state.PersonState"}
  assert.equal(defaultActor(civil, [], 14).data.dataType, "model.mobility.entity.state.PersonState")
})

test("runtime fields never become editable actor defaults", () => {
  const fields=[{path:"data.content.microState",editable:false,type:"object",types:["object"]},
    {path:"data.content.size",editable:true,type:"number",types:["number"],exclusiveMinimum:0}]
  const actor = defaultActor(schema("hybrid"), fields, 15)
  assert.equal("microState" in actor.data.content,false)
  assert.equal(actor.data.content.size,1)
})

test("editing a nested actor field preserves the original document", () => {
  const original={data:{content:{civil:{config:{enabled:false}}}}}
  const changed=setPath(original,"data.content.civil.config.enabled",true)
  assert.equal(changed.data.content.civil.config.enabled,true)
  assert.equal(original.data.content.civil.config.enabled,false)
})

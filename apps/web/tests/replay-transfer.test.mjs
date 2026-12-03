import assert from "node:assert/strict"
import test from "node:test"
import { gunzipSync } from "node:zlib"
import { acceptsGzip, compressedArtifact } from "../lib/replay-transfer.ts"
import { ApiReplayScenarioSource } from "../components/live/data/replayScenarioSource.ts"

test("gzip negotiation respects explicit exclusions and unsupported encodings", () => {
  assert.equal(acceptsGzip("gzip, deflate, br"), true)
  assert.equal(acceptsGzip("br"), false)
  assert.equal(acceptsGzip(null), false)
  assert.equal(acceptsGzip("gzip;q=0, *;q=1"), false)
  assert.equal(acceptsGzip("*;q=1, gzip;q=0"), false)
  assert.equal(acceptsGzip("*;q=0.5"), true)
  assert.equal(acceptsGzip("gzip;q=invalid"), false)
})
test("compressed artifacts round trip and coalesce concurrent clients by file version", async () => {
  const bytes = Buffer.from("MESO road geometry and repeated columns\n".repeat(5000))
  const [a, b] = await Promise.all([compressedArtifact("fixture-v1", bytes), compressedArtifact("fixture-v1", bytes)])
  assert.equal(a, b)
  assert.deepEqual(gunzipSync(a), bytes)
  assert.ok(a.length < bytes.length / 5)
  const changed = Buffer.from("updated geometry".repeat(1000))
  assert.deepEqual(gunzipSync(await compressedArtifact("fixture-v2", changed)), changed)
})
test("missing optional geometry is a successful empty response rather than an error", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }))
  assert.equal(await new ApiReplayScenarioSource("tl_100pct_meso", true).fetchText("road_network.json"), null)
})
test("streamed artifacts report progress and retain exact decoded bytes", async t => {
  const payload = new TextEncoder().encode("geometry payload")
  const calls = []
  t.mock.method(globalThis, "fetch", async url => {
    calls.push(url)
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(payload.slice(0, 4)); controller.enqueue(payload.slice(4)); controller.close()
    } }), { headers: { "X-Artifact-Uncompressed-Bytes": String(payload.length) } })
  })
  const progress = []
  const source = new ApiReplayScenarioSource("tl_100pct_meso", true, p => progress.push(p))
  const bytes = await source.fetchBinary("links.arrow")
  assert.deepEqual(new Uint8Array(bytes), payload)
  assert.equal(calls[0], "/api/replay/tl_100pct_meso/links.arrow?mode=live")
  assert.equal(progress[0].received, 0)
  assert.deepEqual(progress.at(-1), { file: "links.arrow", received: payload.length, total: payload.length, complete: true })
})
test("server and authorization errors are surfaced instead of treated as absent optional data", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("failed", { status: 503 }))
  await assert.rejects(new ApiReplayScenarioSource("fixture").fetchText("manifest.json"), /HTTP 503/)
})

import { acceptsGzip, compressedArtifact } from "@/lib/replay-transfer"
import { NextResponse } from "next/server"
import { readFile, stat } from "node:fs/promises"
import path from "node:path"
import {
  getReplayConfig,
  REPLAY_ARTIFACT_FILES,
  scenarioOutDir,
  liveGeometryOutDir,
} from "@/lib/replay-config"
import {
  nativeReplayDescriptor,
  nativeReplayManifestMatches,
  nativeReplayRunId,
  validReplayName,
} from "@/lib/native-replay"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Fallback location for scenarios whose ETL output was already bundled into the app. */
const BUNDLED_DATA_DIR = path.join(process.cwd(), "public", "data")

async function readIfExists(p: string): Promise<Buffer | null> {
  try {
    return await readFile(p)
  } catch {
    return null
  }
}

function contentType(file: string): string {
  return file.endsWith(".json")
    ? "application/json"
    : "application/octet-stream"
}

/** Serves one replay artifact for a scenario — freshly generated ETL output first, then the
 *  bundled copy under `public/data/`. Only the known artifact filenames are ever read. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ scenario: string; file: string }> }
) {
  const { scenario, file } = await params
  if (!validReplayName(scenario))
    return NextResponse.json(
      { error: "invalid scenario name" },
      { status: 400 }
    )
  if (!REPLAY_ARTIFACT_FILES.includes(file)) {
    return NextResponse.json(
      { error: "unknown artifact", file },
      { status: 404 }
    )
  }

  const cfg = getReplayConfig()
  let nativeRun = false
  try {
    nativeRun = nativeReplayRunId(scenario) !== null
    if (nativeRun) {
      const descriptor = await nativeReplayDescriptor(scenario)
      const manifestBytes = await readIfExists(
        path.join(scenarioOutDir(cfg, scenario), "manifest.json")
      )
      if (
        !manifestBytes ||
        !nativeReplayManifestMatches(
          JSON.parse(manifestBytes.toString()),
          descriptor
        )
      ) {
        return NextResponse.json(
          { error: "native replay has not been generated for this run" },
          { status: 404 }
        )
      }
    }
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 503 })
  }
  const live = new URL(req.url).searchParams.get("mode") === "live"
  const candidates = [path.join(live ? liveGeometryOutDir(cfg, scenario) : scenarioOutDir(cfg, scenario), file)]
  if (!nativeRun) candidates.push(path.join(BUNDLED_DATA_DIR, scenario, file))

  for (const p of candidates) {
    const info = await stat(p).catch(() => null)
    if (!info?.isFile()) continue
    const gzip = info.size >= 1024 && acceptsGzip(req.headers.get("accept-encoding"))
    const etag = `"${info.size}-${info.mtimeMs}-${gzip ? "gzip" : "raw"}"`
    const headers: Record<string, string> = {
      "Content-Type": contentType(file),
      "Cache-Control": "private, max-age=0, must-revalidate",
      "Vary": "Accept-Encoding",
      "ETag": etag,
      "X-Artifact-Uncompressed-Bytes": String(info.size),
    }
    if (req.headers.get("if-none-match") === etag)
      return new NextResponse(null, { status: 304, headers })
    const raw = await readIfExists(p)
    if (!raw) continue
    const buf = gzip ? await compressedArtifact(`${p}:${etag}`, raw) : raw
    if (gzip) headers["Content-Encoding"] = "gzip"
    headers["Content-Length"] = String(buf.byteLength)
    return new NextResponse(new Uint8Array(buf), { headers })
  }

  if (["road_network.json", "placements.json", "persons.json", "person_events.json"].includes(file))
    return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } })

  return NextResponse.json(
    { error: "artifact not found", scenario, file },
    { status: 404 }
  )
}

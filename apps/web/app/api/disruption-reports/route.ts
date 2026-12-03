import { NextResponse } from "next/server"
import path from "node:path"
import { getReplayConfig } from "@/lib/replay-config"
import { validDisruptionReportId } from "@/lib/disruption-reports"
import { listDisruptionReports, readDisruptionReport } from "@/lib/disruption-reports-server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export async function GET(request: Request) {
  const directory = process.env.HTC_DISRUPTION_REPORTS_DIR ?? path.resolve(getReplayConfig().parquetDir, "..", "disruption-reports")
  const id = new URL(request.url).searchParams.get("id")
  if (id !== null && !validDisruptionReportId(id)) return NextResponse.json({error:"Invalid incident report ID"},{status:400})
  try {
    return NextResponse.json(id ? { report: await readDisruptionReport(directory, id) } : await listDisruptionReports(directory))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return NextResponse.json({error:code ? "Incident report catalogue is unavailable" : (error as Error).message}, {status:code === "ENOENT" ? 404 : code ? 503 : 422})
  }
}

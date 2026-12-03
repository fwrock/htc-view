import { readFile, readdir, realpath, stat } from "node:fs/promises"
import path from "node:path"
import { MAX_DISRUPTION_REPORT_BYTES, parseDisruptionReport, validDisruptionReportId } from "./disruption-reports"

export async function readDisruptionReport(directory: string, id: string) {
  if (!validDisruptionReportId(id)) throw new Error("Invalid incident report ID")
  const root = await realpath(directory), file = await realpath(path.join(root, `${id}.json`))
  if (!file.startsWith(root + path.sep)) throw new Error("Incident report is outside its catalogue")
  const info = await stat(file)
  if (!info.isFile() || info.size > MAX_DISRUPTION_REPORT_BYTES) throw new Error("Incident report exceeds 2 MiB")
  const bytes = await readFile(file)
  if (bytes.length > MAX_DISRUPTION_REPORT_BYTES) throw new Error("Incident report exceeds 2 MiB")
  return parseDisruptionReport(JSON.parse(bytes.toString("utf8")), id)
}
export async function listDisruptionReports(directory: string) {
  let files: string[]
  try { files = await readdir(directory) }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { enabled: false, reports: [], invalidReports: 0 }; throw error }
  const candidates = files.filter(f => f.endsWith(".json") && validDisruptionReportId(f.slice(0,-5))).sort().slice(0,200)
  let invalidReports = 0
  const reports = []
  for (const file of candidates) {
    try {
      const report = await readDisruptionReport(directory, file.slice(0,-5))
      reports.push({ id: report.id, checkedAt: report.checkedAt, source: report.cohort.source, persons: report.cohort.persons, cars: report.cohort.cars })
    } catch { invalidReports++ }
  }
  reports.sort((a,b) => Date.parse(b.checkedAt)-Date.parse(a.checkedAt) || a.id.localeCompare(b.id))
  return { enabled: true, reports, invalidReports }
}

import type { ExportData } from "./metrics-export"

export const MAX_DISRUPTION_REPORT_BYTES = 2 * 1024 * 1024
export const validDisruptionReportId = (id: string) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(id)
type Counts = Record<string, number>
export interface EffectStats { count: number; mean: number | null; median: number | null; p95: number | null }
export interface DisruptionOutcomes { instrumentationVersion: 1; completedWaitIntervals: number; completedWaitSeconds: number; truncatedWaitIntervals: number; truncatedWaitSeconds: number; canceledActivities: number; skippedActivities: number }
interface Run {
  execution: { simulationId: string; wallSeconds: number; imageTag: string; failedSamples: number; storageErrors: number; outcome: string; finalStatus: { status: string; currentTick: number; progressRatio: number } }
  summary: { disruptionOutcomes: DisruptionOutcomes | null; completedTrips: number; completedSchedules: number; affectedPersonCount: number; uncompletedStartedTripCount: number; horizonTripInfoReportCount: number; eventCounts: Counts; personDecisionCounts: Counts; personDecisionReasons: Counts; teleportOrVaporization: unknown[] }
}
export interface DisruptionReport {
  id: string; status: "completed"; checkedAt: string
  cohort: { source: string; persons: number; cars: number; seed: number; horizonTicks: number; secondsPerTick: number; scope: string }
  controls: { sameRuntimeSettings: boolean; sameNodeResources: boolean; configurationAndDemandAudit: string }
  reference: Run; incident: Run
  comparison: { matchedCarTrips: number; matchedCarTripsWithObservedIncidents: number; affectedPersonCount: number; excludedScheduleMismatchPersonIds: string[]; carTripElapsedDeltaTicks: EffectStats; carTripDistanceDeltaMeters: EffectStats; observedTripElapsedDeltaTicks: EffectStats; observedTripDistanceDeltaMeters: EffectStats }
  incidents: { linkId: number; baselineEntriesInWindow: number; beginTick: number; endTick: number; event: { id: string; cause: string; speedFactor?: number; closeEntry?: boolean; blockPassage?: boolean } }[]
}
const object = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("Invalid incident report object")
  return v as Record<string, unknown>
}
const string = (v: unknown) => { if (typeof v !== "string" || !v.length || v.length > 4096) throw new Error("Invalid incident report text"); return v }
const number = (v: unknown) => { if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("Invalid incident report number"); return v }
const count = (v: unknown) => { const n = number(v); if (!Number.isSafeInteger(n) || n < 0) throw new Error("Invalid incident report count"); return n }
const counts = (v: unknown): Counts => Object.fromEntries(Object.entries(object(v)).map(([k, v]) => [string(k), count(v)]))
const array = (v: unknown): unknown[] => { if (!Array.isArray(v) || v.length > 10000) throw new Error("Invalid incident report list"); return v }
function stats(v: unknown): EffectStats {
  const s = object(v), n = count(s.count)
  const value = (v: unknown) => v == null ? null : number(v)
  const result = { count: n, mean: value(s.mean), median: value(s.median), p95: value(s.p95) }
  if (n > 0 && Object.values(result).some(v => v === null)) throw new Error("Missing measured incident effect")
  if (n === 0 && [result.mean,result.median,result.p95].some(v => v !== null)) throw new Error("Incident effect has values without observations")
  return result
}
function outcomes(v: unknown): DisruptionOutcomes | null {
  if (v == null) return null
  const o = object(v)
  if (o.instrumentationVersion !== 1) throw new Error("Unsupported incident outcomes version")
  const result: DisruptionOutcomes = { instrumentationVersion: 1,
    completedWaitIntervals: count(o.completedWaitIntervals), completedWaitSeconds: number(o.completedWaitSeconds),
    truncatedWaitIntervals: count(o.truncatedWaitIntervals), truncatedWaitSeconds: number(o.truncatedWaitSeconds),
    canceledActivities: count(o.canceledActivities), skippedActivities: count(o.skippedActivities) }
  if (result.completedWaitSeconds < 0 || result.truncatedWaitSeconds < 0 ||
    (!result.completedWaitIntervals && result.completedWaitSeconds !== 0) ||
    (!result.truncatedWaitIntervals && result.truncatedWaitSeconds !== 0)) throw new Error("Inconsistent measured incident waiting")
  return result
}
function run(v: unknown, horizon: number): Run {
  const r = object(v), e = object(r.execution), s = object(r.summary), final = object(e.finalStatus)
  if (e.outcome !== "completed" || final.status !== "Stopped" || final.currentTick !== horizon || final.progressRatio !== 1) throw new Error("Incident report contains an incomplete execution")
  const wall = number(e.wallSeconds)
  if (wall < 0) throw new Error("Invalid recorded duration")
  const summary = { disruptionOutcomes: outcomes(s.disruptionOutcomes), completedTrips: count(s.completedTrips), completedSchedules: count(s.completedSchedules), affectedPersonCount: count(s.affectedPersonCount), uncompletedStartedTripCount: count(s.uncompletedStartedTripCount), horizonTripInfoReportCount: count(s.horizonTripInfoReportCount), eventCounts: counts(s.eventCounts), personDecisionCounts: counts(s.personDecisionCounts), personDecisionReasons: counts(s.personDecisionReasons), teleportOrVaporization: array(s.teleportOrVaporization) }
  if (Object.values(summary.personDecisionCounts).reduce((a,b) => a+b, 0) !== (summary.eventCounts.person_entry_decision ?? 0)) throw new Error("Incident decisions disagree with their source events")
  return { execution: { simulationId: string(e.simulationId), wallSeconds: wall, imageTag: string(e.imageTag), failedSamples: count(e.failedSamples), storageErrors: count(e.storageErrors), outcome: "completed", finalStatus: { status: "Stopped", currentTick: horizon, progressRatio: 1 } }, summary }
}
/** Accept the audited campaign record, never convert missing measurements into zeros. */
export function parseDisruptionReport(value: unknown, id: string): DisruptionReport {
  if (!validDisruptionReportId(id)) throw new Error("Invalid incident report ID")
  const r = object(value), c = object(r.cohort), controls = object(r.controls), p = object(r.comparison)
  if (r.status !== "completed") throw new Error("Incident comparison is not completed")
  const checkedAt = string(r.checkedAt)
  if (!Number.isFinite(Date.parse(checkedAt))) throw new Error("Invalid incident report date")
  const horizon = count(c.horizonTicks), clock = number(c.secondsPerTick)
  if (!horizon || clock <= 0) throw new Error("Invalid incident simulation clock")
  if (controls.sameRuntimeSettings !== true || controls.sameNodeResources !== true) throw new Error("Incident comparison controls do not match")
  const reference = run(r.reference, horizon), incident = run(r.incident, horizon)
  if (reference.execution.simulationId === incident.execution.simulationId || reference.execution.imageTag !== incident.execution.imageTag) throw new Error("Incident execution identities do not match the paired design")
  const comparison = { matchedCarTrips: count(p.matchedCarTrips), matchedCarTripsWithObservedIncidents: count(p.matchedCarTripsWithObservedIncidents), affectedPersonCount: count(p.affectedPersonCount), excludedScheduleMismatchPersonIds: array(p.excludedScheduleMismatchPersonIds).map(string), carTripElapsedDeltaTicks: stats(p.carTripElapsedDeltaTicks), carTripDistanceDeltaMeters: stats(p.carTripDistanceDeltaMeters), observedTripElapsedDeltaTicks: stats(p.observedTripElapsedDeltaTicks), observedTripDistanceDeltaMeters: stats(p.observedTripDistanceDeltaMeters) }
  if (comparison.affectedPersonCount !== incident.summary.affectedPersonCount || comparison.matchedCarTripsWithObservedIncidents > comparison.matchedCarTrips || comparison.matchedCarTrips > Math.min(reference.summary.completedTrips, incident.summary.completedTrips)) throw new Error("Inconsistent incident comparison population")
  if ([comparison.carTripElapsedDeltaTicks.count, comparison.carTripDistanceDeltaMeters.count].some(n => n !== comparison.matchedCarTrips) || [comparison.observedTripElapsedDeltaTicks.count, comparison.observedTripDistanceDeltaMeters.count].some(n => n !== comparison.matchedCarTripsWithObservedIncidents)) throw new Error("Inconsistent incident effect sample counts")
  if (new Set(comparison.excludedScheduleMismatchPersonIds).size !== comparison.excludedScheduleMismatchPersonIds.length) throw new Error("Duplicate incident exclusions")
  const incidents = array(r.incidents).map(value => {
    const i = object(value), e = object(i.event), begin = count(i.beginTick), end = count(i.endTick)
    if (end <= begin || end > horizon) throw new Error("Invalid incident interval")
    if ((e.beginTick !== undefined && e.beginTick !== begin) || (e.endTick !== undefined && e.endTick !== end)) throw new Error("Incident interval disagrees with its event")
    const event: DisruptionReport["incidents"][number]["event"] = { id: string(e.id), cause: string(e.cause) }
    if (e.speedFactor !== undefined) { event.speedFactor = number(e.speedFactor); if (event.speedFactor <= 0 || event.speedFactor > 1) throw new Error("Invalid incident speed factor") }
    for (const key of ["closeEntry", "blockPassage"] as const) if (e[key] !== undefined) { if (typeof e[key] !== "boolean") throw new Error("Invalid incident restriction"); event[key] = e[key] }
    return { linkId: count(i.linkId), baselineEntriesInWindow: count(i.baselineEntriesInWindow), beginTick: begin, endTick: end, event }
  })
  return { id, status: "completed", checkedAt, cohort: { source: string(c.source), persons: count(c.persons), cars: count(c.cars), seed: count(c.seed), horizonTicks: horizon, secondsPerTick: clock, scope: string(c.scope) }, controls: { sameRuntimeSettings: true, sameNodeResources: true, configurationAndDemandAudit: string(controls.configurationAndDemandAudit) }, reference, incident, comparison, incidents }
}
export interface DisruptionPanel { title: string; data: ExportData }
type Translate = (key: string) => string
/** Export the same values and exclusions shown on screen, with explicit physical units. */
export function disruptionPanels(r: DisruptionReport, t: Translate = s => s): DisruptionPanel[] {
  const b = r.reference, v = r.incident, p = r.comparison, clock = r.cohort.secondsPerTick
  const table = (title: string, columns: string[], rows: (string | number | null)[][]): DisruptionPanel => ({ title: t(title), data: { kind: "table", columns: columns.map(t), rows } })
  const effect = (label: string, time: EffectStats, distance: EffectStats) => [t(label), time.count, time.mean === null ? null : time.mean*clock, time.median === null ? null : time.median*clock, time.p95 === null ? null : time.p95*clock, distance.mean]
  return [
    table("Incident execution comparison", ["Measure", "Without incidents", "With incidents"], [
      [t("Recorded wall time (s)"), b.execution.wallSeconds, v.execution.wallSeconds],
      [t("Completed trips"), b.summary.completedTrips, v.summary.completedTrips],
      [t("Reported completed schedules"), b.summary.completedSchedules, v.summary.completedSchedules],
      [t("Unfinished started trips"), b.summary.uncompletedStartedTripCount, v.summary.uncompletedStartedTripCount],
      [t("Persons with observed incidents"), b.summary.affectedPersonCount, v.summary.affectedPersonCount],
      [t("Entry offers"), b.summary.eventCounts.link_entry_offer ?? 0, v.summary.eventCounts.link_entry_offer ?? 0],
      [t("Entry refusals"), b.summary.eventCounts.link_disruption_entry_denied ?? 0, v.summary.eventCounts.link_disruption_entry_denied ?? 0],
      [t("Teleport/vaporization reports"), b.summary.teleportOrVaporization.length, v.summary.teleportOrVaporization.length],
    ]),
    { title: t("Before-entry decisions"), data: { kind: "bars", items: Object.entries(v.summary.personDecisionCounts).map(([label,value]) => ({label:t(label),value})), unit:t("decisions") } },
    table("Decision reasons", ["Reason", "Decisions"], Object.entries(v.summary.personDecisionReasons).map(([label,n]) => [t(label),n])),
    table("Matched trip effects", ["Group", "Matched trips", "Mean time delta (s)", "Median time delta (s)", "P95 time delta (s)", "Mean distance delta (m)"], [effect("All audited Car trips", p.carTripElapsedDeltaTicks, p.carTripDistanceDeltaMeters), effect("Trips with observed incidents", p.observedTripElapsedDeltaTicks, p.observedTripDistanceDeltaMeters)]),
    table("Measured waiting and activity changes", ["Measure", "Without incidents", "With incidents"], [
      [t("Completed waiting intervals"), b.summary.disruptionOutcomes?.completedWaitIntervals ?? null, v.summary.disruptionOutcomes?.completedWaitIntervals ?? null],
      [t("Measured completed waiting (s)"), b.summary.disruptionOutcomes?.completedWaitSeconds ?? null, v.summary.disruptionOutcomes?.completedWaitSeconds ?? null],
      [t("Waiting intervals truncated at horizon"), b.summary.disruptionOutcomes?.truncatedWaitIntervals ?? null, v.summary.disruptionOutcomes?.truncatedWaitIntervals ?? null],
      [t("Observed waiting before horizon (s)"), b.summary.disruptionOutcomes?.truncatedWaitSeconds ?? null, v.summary.disruptionOutcomes?.truncatedWaitSeconds ?? null],
      [t("Activities canceled by return to origin"), b.summary.disruptionOutcomes?.canceledActivities ?? null, v.summary.disruptionOutcomes?.canceledActivities ?? null],
      [t("Activities skipped"), b.summary.disruptionOutcomes?.skippedActivities ?? null, v.summary.disruptionOutcomes?.skippedActivities ?? null],
    ]),
    table("Configured incidents", ["Road", "Start (simulated s)", "End (simulated s)", "Condition", "Reference entries"], r.incidents.map(i => [i.linkId, i.beginTick*clock, i.endTick*clock, [t(i.event.cause), ...(i.event.speedFactor !== undefined ? [`${t("Speed factor")} × ${i.event.speedFactor}`] : []), ...(i.event.closeEntry ? [t("Entry closed")] : []), ...(i.event.blockPassage ? [t("Passage blocked")] : [])].join(" · "), i.baselineEntriesInWindow])),
    table("Incident scope and quality", ["Item", "Value"], [
      [t("Source cohort"), r.cohort.source], [t("Cohort scope"), t(r.cohort.scope)], [t("Persons / Cars"), `${r.cohort.persons} / ${r.cohort.cars}`],
      [t("Seed"),r.cohort.seed], [t("Simulated duration (s)"),r.cohort.horizonTicks*clock],
      [t("Reference execution"),b.execution.simulationId], [t("Incident execution"),v.execution.simulationId], [t("Engine release"),v.execution.imageTag],
      [t("Excluded persons with inconsistent totals"),p.excludedScheduleMismatchPersonIds.length],
      [t("Paired controls"),t("Same configuration, demand and resources; only incidents differ.")],
      [t("Measurement method"),t("Original departure to final arrival; interrupted segment distances are included.")],
      [t("Failed metric samples (reference / incident)"),`${b.execution.failedSamples} / ${v.execution.failedSamples}`],
      [t("Storage errors (reference / incident)"),`${b.execution.storageErrors} / ${v.execution.storageErrors}`],
      [t("Exact waiting duration"),t(b.summary.disruptionOutcomes && v.summary.disruptionOutcomes ? "Measured wait intervals and executed plan edits (v1)" : "Not instrumented")],
      [t("Canceled/skipped activities"),t(b.summary.disruptionOutcomes && v.summary.disruptionOutcomes ? "Measured wait intervals and executed plan edits (v1)" : "Not instrumented")],
      [t("Reference outcome instrumentation"),t(b.summary.disruptionOutcomes ? "Measured wait intervals and executed plan edits (v1)" : "Not instrumented")],
      [t("Incident outcome instrumentation"),t(v.summary.disruptionOutcomes ? "Measured wait intervals and executed plan edits (v1)" : "Not instrumented")],
      [t("Waiting interpretation"),t("Completed intervals measure actual waiting; horizon intervals are censored elapsed waiting, not predicted total duration.")],
      [t("Interpretation"),t("Single synthetic pilot pair; missing trips and exclusions remain separate from matched outcomes.")],
    ]),
  ]
}

"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useI18n } from "@/components/i18n-provider"
import { MAX_DISRUPTION_REPORT_BYTES, disruptionPanels, parseDisruptionReport, type DisruptionReport } from "@/lib/disruption-reports"
import { fmtNum, lines, total, type MetricsStore } from "@/lib/metrics-store"
import { ExportContext, BarList, Empty, LineChart, Panel, Stat } from "./charts"
import type { ExportMeta } from "@/lib/metrics-export"

interface Entry { id: string; source: string; checkedAt: string }
export function useDisruptionReports() {
  const [available, setAvailable] = useState<Entry[]>([])
  const [report, setReport] = useState<DisruptionReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(0)
  const selected = useRef<string | null>(null), request = useRef(0)
  useEffect(() => () => { request.current++ }, [])
  const select = useCallback(async (id: string) => {
    const token = ++request.current
    selected.current = id; setReport(null); setLoading(true); setError(null)
    try {
      const response = await fetch(`/api/disruption-reports?id=${encodeURIComponent(id)}`, {cache:"no-store"})
      const body = await response.json()
      if (!response.ok) throw new Error(body.error ?? "Cannot read incident report")
      const parsed = parseDisruptionReport(body.report, id)
      if (token === request.current) setReport(parsed)
    } catch (e) { if (token === request.current) setError((e as Error).message) }
    finally { if (token === request.current) setLoading(false) }
  }, [])
  const refresh = useCallback(async () => {
    const token = ++request.current
    setLoading(true); setError(null)
    try {
      const response = await fetch("/api/disruption-reports", {cache:"no-store"}), body = await response.json()
      if (!response.ok) throw new Error(body.error ?? "Cannot read incident reports")
      if (!Array.isArray(body.reports) || body.reports.some((r: Entry) => typeof r.id !== "string" || typeof r.source !== "string" || !Number.isFinite(Date.parse(r.checkedAt))) || !Number.isSafeInteger(body.invalidReports) || body.invalidReports < 0) throw new Error("Invalid incident report catalogue")
      if (token !== request.current) return
      setAvailable(body.reports); setInvalid(body.invalidReports)
      const id = selected.current?.startsWith("import-") ? null : body.reports.some((r: Entry) => r.id === selected.current) ? selected.current : body.reports[0]?.id
      if (id) { await select(id); return }
      if (!selected.current?.startsWith("import-")) { setReport(null); selected.current = null }
    } catch (e) { if (token === request.current) setError((e as Error).message) }
    finally { if (token === request.current) setLoading(false) }
  }, [select])
  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => { if (active) void refresh() })
    return () => { active = false }
  }, [refresh]) // Catalogue loads before any all-section report collection.
  async function importFile(file: File) {
    const token = ++request.current
    setLoading(true); setError(null)
    try {
      if (file.size > MAX_DISRUPTION_REPORT_BYTES) throw new Error("Incident report exceeds 2 MiB")
      const parsed = parseDisruptionReport(JSON.parse(await file.text()), `import-${Date.now()}`)
      if (token === request.current) { selected.current = parsed.id; setReport(parsed) }
    } catch(e) { if (token === request.current) setError((e as Error).message) }
    finally { if (token === request.current) setLoading(false) }
  }
  return {available,report,loading,error,invalid,select,refresh,importFile}
}
export type DisruptionState = ReturnType<typeof useDisruptionReports>
export function DisruptionMetrics({ state, report, store, since, frozen, liveMeta }: { state: DisruptionState; report: DisruptionReport | null; store: MetricsStore | null; since?: number; frozen: boolean; liveMeta: ExportMeta }) {
  const { t, intlLocale } = useI18n()
  const number = (v: string | number | null) => v === null ? "—" : typeof v === "number" ? new Intl.NumberFormat(intlLocale,{maximumFractionDigits:2}).format(v) : v
  const historicalMeta: ExportMeta = report ? { ...liveMeta, source:`Parquet · ${report.id} · ${report.reference.execution.simulationId} / ${report.incident.execution.simulationId}`, windowLabel:t("Complete recorded executions"), generatedAt:Date.parse(report.checkedAt), section:t("Incidents") } : liveMeta
  const panels = report ? disruptionPanels(report, key => t(key)) : []
  const live = [
    {event:"LinkEntryOffer",label:t("Entry offers")},
    {event:"DisruptionEntryDenied",label:t("Entry refusals")},
    {event:"VehicleEntryDecisionRequest",label:t("Decision requests")},
    {event:"VehicleEntryDecisionReply",label:t("Decision replies")},
  ]
  const liveRows = live.map(item => [item.label, store ? total(store,"htc_messages_sent_total",{event_type:item.event}) : null] as [string,number|null])
  const outcomes = store ? [
    [t("Measured completed waiting (s)"), total(store,"htc_disruption_wait_seconds_sum",{outcome:"resumed"})],
    [t("Completed waiting intervals"), total(store,"htc_disruption_wait_seconds_count",{outcome:"resumed"})],
    [t("Observed waiting before horizon (s)"), total(store,"htc_disruption_wait_seconds_sum",{outcome:"horizon"})],
    [t("Waiting intervals truncated at horizon"), total(store,"htc_disruption_wait_seconds_count",{outcome:"horizon"})],
    [t("Activities canceled by return to origin"), total(store,"htc_disruption_removed_activities_total",{response:"ReturnToOrigin"})],
    [t("Activities skipped"), total(store,"htc_disruption_removed_activities_total",{response:"SkipActivity"})],
  ] as [string,number|null][] : []
  const liveSeries = store ? live.flatMap(item => lines(store,"htc_messages_sent_total",{by:"node",where:{event_type:item.event},since}).map(line => ({...line,label:`${item.label} · ${line.label}`}))) : []
  return <div className="flex flex-col gap-3">
    <h2 className="text-sm font-semibold">{t("Completed incident comparisons")}</h2>
    <div className="flex flex-wrap items-center gap-3 text-xs" data-export-ignore>
      <label>{t("Comparison")} <select aria-label={t("Incident comparison")} className="h-8 max-w-full rounded-sm border border-input bg-background px-2" disabled={frozen||state.loading} value={report?.id??""} onChange={e=>void state.select(e.target.value)}>
        <option value="">{t("Select a comparison")}</option>
        {report?.id.startsWith("import-")&&<option value={report.id}>{t("Imported comparison")} · {report.cohort.source}</option>}
        {state.available.map(item=><option key={item.id} value={item.id}>{item.source} · {new Date(item.checkedAt).toLocaleDateString(intlLocale)} · {item.id}</option>)}
      </select></label>
      <button className="rounded-sm border border-border px-3 py-1.5 hover:bg-muted disabled:opacity-50" disabled={frozen||state.loading} onClick={()=>void state.refresh()}>{t("Refresh comparisons")}</button>
      <label>{t("Import comparison JSON")} <input aria-label={t("Import comparison JSON")} type="file" accept="application/json,.json" disabled={frozen||state.loading} className="max-w-56 text-xs" onChange={e=>{const file=e.target.files?.[0];if(file)void state.importFile(file);e.target.value=""}}/></label>
    </div>
    {state.loading&&<p role="status" className="text-xs">{t("Loading incident comparisons…")}</p>}
    {state.error&&<p role="alert" className="text-xs text-destructive">{t(state.error)}</p>}
    {!!state.invalid&&<p role="status" className="text-xs text-amber-700">{t("Invalid comparisons skipped: {0}",{0:state.invalid})}</p>}
    <ExportContext.Provider value={historicalMeta}>
      {report ? <>
        <p className="text-xs text-muted-foreground">{report.cohort.source} · {t("Recorded at {0}",{0:new Date(report.checkedAt).toLocaleString(intlLocale)})}</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={t("Persons with observed incidents")} value={number(report.comparison.affectedPersonCount)} />
          <Stat label={t("Matched trips with observed incidents")} value={number(report.comparison.matchedCarTripsWithObservedIncidents)} />
          <Stat label={t("Mean time delta (s)")} value={number(report.comparison.observedTripElapsedDeltaTicks.mean===null?null:report.comparison.observedTripElapsedDeltaTicks.mean*report.cohort.secondsPerTick)} />
          <Stat label={t("Mean distance delta (m)")} value={number(report.comparison.observedTripDistanceDeltaMeters.mean)} />
        </div>
        <p role="status" className="rounded-sm border border-amber-500/40 bg-amber-500/10 p-3 text-xs">{t("Excluded persons with inconsistent totals: {0}",{0:report.comparison.excludedScheduleMismatchPersonIds.length})} {t("Single synthetic pilot pair; missing trips and exclusions remain separate from matched outcomes.")}</p>
        {panels.map(panel=><Panel key={panel.title} title={panel.title} data={panel.data}>
          {panel.data.kind==="bars" ? <BarList items={panel.data.items}/> : panel.data.kind==="table" ? <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr>{panel.data.columns.map(c=><th key={c} className="px-2 py-2 text-left font-semibold">{c}</th>)}</tr></thead><tbody>{panel.data.rows.map((row,i)=><tr key={i} className="border-t border-border">{row.map((v,j)=><td key={j} className="max-w-xl whitespace-normal break-words px-2 py-2 align-top">{number(v)}</td>)}</tr>)}</tbody></table></div> : null}
        </Panel>)}
      </> : !state.loading&&<Panel title={t("Incident comparison availability")} data={{kind:"table",columns:[t("Status")],rows:[[t("No completed incident comparison available. Import a validated comparison or publish one on the server.")]]}}><Empty>{t("No completed incident comparison available. Import a validated comparison or publish one on the server.")}</Empty></Panel>}
    </ExportContext.Provider>
    <ExportContext.Provider value={liveMeta}>
      <h2 className="text-sm font-semibold">{t("Live incident protocol")}</h2>
      <Panel title={t("Live protocol counters")} data={{kind:"table",columns:[t("Message"),t("Count since process start")],rows:liveRows}}>
        <p className="text-[11px] text-muted-foreground">{t("Protocol messages are process counters, not traveler decisions. Missing series are unavailable, not zero.")}</p>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{liveRows.map(([label,value])=><Stat key={label} label={label} value={value===null?"—":fmtNum(value,0)}/>)}</div>
      </Panel>
      <Panel title={t("Live measured waiting and activity changes")} data={{kind:"table",columns:[t("Measure"),t("Count or simulated seconds since process start")],rows:outcomes}}>
        <p className="text-[11px] text-muted-foreground">{t("Completed intervals measure actual waiting; horizon intervals are censored elapsed waiting, not predicted total duration.")}</p>
        {outcomes.length ? <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">{outcomes.map(([label,value])=><Stat key={label} label={label} value={value===null?"—":number(value)}/>)}</div> : <Empty>{t("Unavailable")}</Empty>}
      </Panel>
      <Panel title={t("Live protocol scope")} data={{kind:"table",columns:[t("Item"),t("Value")],rows:[
        [t("Measurement method"),t("Protocol messages are process counters, not traveler decisions. Missing series are unavailable, not zero.")],
        [t("Live metric source"),liveMeta.source || t("Unavailable")],
        [t("Metric coverage"),store?.warnings?.length ? store.warnings.join(" · ") : store ? t("No collection warnings in the latest observation") : t("Unavailable")],
      ]}}><p className="text-[11px] text-muted-foreground">{store?.warnings?.length ? store.warnings.join(" · ") : store ? t("No collection warnings in the latest observation") : t("Unavailable")}</p></Panel>
      <Panel title={t("Live protocol history")} data={{kind:"series",series:liveSeries,unit:t("messages")}}><LineChart series={liveSeries}/></Panel>
    </ExportContext.Provider>
  </div>
}

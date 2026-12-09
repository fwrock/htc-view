"use client"

import { useEffect, useState } from "react"
import { useI18n } from "@/components/i18n-provider"
import { artifactUrl, type RunDetail } from "@/lib/experiment-api"
import { INPUT, LABEL } from "./fields"

type Comparison = { coverage_pct: number; n_paired: number; per_series_error: Record<string, { mape: number | null }> }
const METRICS = [
  ["average_speed", "Velocidade"], ["percentage_of_track", "Ocupação"],
  ["average_vehicles", "Veículos"], ["km_traveled", "Km trafegados"],
] as const
const number = (v: number | null | undefined, locale: string) =>
  typeof v === "number" && Number.isFinite(v) ? v.toLocaleString(locale, { maximumFractionDigits: 2 }) : "—"

/** Select an estimate by condition/strategy/percentage; show every completed variant, including missing metrics. */
export function EstimateResults({ id, detail }: { id: string; detail: RunDetail }) {
  const { t, intlLocale } = useI18n()
  const estimates = Object.entries(detail.outputs).filter(([iid, out]) =>
    detail.state?.instances[iid]?.type === "estimate" && typeof out.output_dir === "string")
  const [picked, setPicked] = useState("")
  const selected = estimates.find(([iid]) => iid === picked) ?? estimates[0]
  const selectedId = selected?.[0]
  const folder = selected?.[1].output_dir
  const [data, setData] = useState<Record<string, Comparison> | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!selectedId || typeof folder !== "string") return
    let alive = true
    fetch(artifactUrl(id, `${folder.replace(/\/$/, "")}/compare_summary.json`))
      .then(async (res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json() as Promise<Record<string, Comparison>> })
      .then((r) => { if (alive) { setData(r); setError(null) } })
      .catch((e: Error) => { if (alive) { setData(null); setError(e.message) } })
    return () => { alive = false }
  }, [id, selectedId, folder])
  if (!selected) return null
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={t("Estimativas do experimento")}>
      <h3 className="text-xs font-semibold">{t("Estimativas do experimento")}</h3>
      <label htmlFor="estimate-instance" className={LABEL}>{t("Condição, estratégia e porcentagem")}</label>
      <select id="estimate-instance" className={INPUT} value={selected[0]} onChange={(e) => { setPicked(e.target.value); setData(null); setError(null) }}>
        {estimates.map(([iid]) => <option key={iid} value={iid}>{iid}</option>)}
      </select>
      <p className="text-[11px] text-muted-foreground">{t("MAPE (%) por variante e métrica. Menor erro é melhor; — indica valor indisponível.")}</p>
      <p className="text-[11px] font-mono">{t("Referência")}: {String(selected[1].reference ?? "base")}</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {!data && !error && <p role="status" className="text-xs">{t("Carregando…")}</p>}
      {data && <div className="max-h-80 overflow-auto rounded-sm border border-border">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-muted"><tr>
            <th className="p-2 text-left">{t("Variante")}</th>
            {METRICS.map(([key, label]) => <th key={key} className="p-2 text-right">{t(label)}</th>)}
            <th className="p-2 text-right">{t("Cobertura (%)")}</th>
          </tr></thead>
          <tbody>{Object.entries(data).map(([key, row]) => <tr key={key} className="border-t border-border">
            <td className="p-2 font-mono">{key}</td>
            {METRICS.map(([metric]) => <td key={metric} className="p-2 text-right tabular-nums">{number(row.per_series_error[metric]?.mape, intlLocale)}</td>)}
            <td className="p-2 text-right tabular-nums">{number(row.coverage_pct, intlLocale)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>
  )
}

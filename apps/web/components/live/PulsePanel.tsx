"use client"

import { PULSE_COLORS } from "./map/layers/pulseLayer"
import type { PulseSnapshot } from "./live/personActivityStore"

const LABELS = ["em casa", "no trabalho", "na escola", "outras atividades", "em deslocamento"]
const ORDER = [1, 2, 3, 0] // KPI order, like the reference: trabalho, escola, outras, casa
const rgb = (i: number) => `rgb(${PULSE_COLORS[i]!.join(",")})`
const fmt = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(2)} mi` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} mil` : String(n)

export function formatClock(tick: number, ticksPerSecond: number): string {
  const s = Math.floor(tick / Math.max(ticksPerSecond, 1e-9)) % 86400
  const p = (n: number) => String(n).padStart(2, "0")
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}`
}

export function PulsePanel({ pulse, ticksPerSecond, dayTicks }: { pulse: PulseSnapshot; ticksPerSecond: number; dayTicks: number }) {
  const total = Math.max(pulse.population, 1)
  const W = 320, H = 64
  const tl = pulse.timeline
  const x = (t: number) => Math.min(1, t / dayTicks) * W
  const areas = [0, 3, 2, 1, 4].map((cat, k, order) => {
    // stacked bottom→top: home, other, school, work, traveling
    const lower = order.slice(0, k), top: string[] = [], bottom: string[] = []
    tl.forEach(s => {
      const sum = (cats: number[]) => cats.reduce((a, c) => a + s.counts[c]!, 0)
      const t = Math.max(1, s.counts.reduce((a, b) => a + b, 0))
      top.push(`${x(s.tick)},${H - ((sum(lower) + s.counts[cat]!) / t) * H}`)
      bottom.push(`${x(s.tick)},${H - (sum(lower) / t) * H}`)
    })
    return { cat, d: tl.length > 1 ? `M${top.join("L")}L${bottom.reverse().join("L")}Z` : "" }
  })
  return (
    <div style={{ position: "absolute", left: 12, top: 48, width: 352, color: "white", background: "rgba(14,18,24,.97)",
      border: "1px solid #2a3340", borderRadius: 8, padding: 12, zIndex: 3, fontFamily: "ui-monospace, monospace" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <b style={{ fontSize: 22, fontFamily: "system-ui" }}>Pulso</b>
        <span style={{ fontSize: 40, fontWeight: 700, letterSpacing: -1 }}>{formatClock(pulse.tick, ticksPerSecond)}</span>
      </div>
      <div style={{ display: "flex", height: 6, margin: "8px 0", borderRadius: 3, overflow: "hidden" }}>
        {[0, 2, 3, 1, 4].map(i => <div key={i} style={{ width: `${(pulse.totals[i]! / total) * 100}%`, background: rgb(i) }} />)}
      </div>
      <div style={{ fontSize: 20 }}><span style={{ color: rgb(4) }}>■</span> {fmt(pulse.totals[4]!)} <small style={{ color: "#9aa" }}>em deslocamento</small></div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, marginTop: 6, fontSize: 14 }}>
        {ORDER.map(i => <div key={i}><span style={{ color: rgb(i) }}>■</span> {fmt(pulse.totals[i]!)}<div style={{ fontSize: 10, color: "#9aa" }}>{LABELS[i]}</div></div>)}
      </div>
      <svg width={W} height={H + 14} style={{ marginTop: 8, display: "block" }}>
        <rect y={0} width={W} height={H} fill="#10161d" />
        {areas.map(a => a.d && <path key={a.cat} d={a.d} fill={rgb(a.cat)} />)}
        <line x1={x(pulse.tick)} x2={x(pulse.tick)} y1={0} y2={H} stroke="white" />
        {[0, 6, 12, 18].map(h => <text key={h} x={x((h * 3600) * ticksPerSecond)} y={H + 11} fontSize={9} fill="#9aa">{String(h).padStart(2, "0")}h</text>)}
      </svg>
      <div style={{ fontSize: 10, color: "#9aa", marginTop: 4 }}>{pulse.expected > pulse.population ? `${fmt(pulse.population)} de ${fmt(pulse.expected)} pessoas localizadas (as demais aparecem no próximo evento delas)` : `${fmt(pulse.population)} pessoas com atividade reportada`}</div>
    </div>
  )
}

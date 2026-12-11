"use client"

import { useSmoothLiveTick } from "./timeline/useSmoothLiveTick"
import { useI18n } from "@/components/i18n-provider"

import { useEffect, useMemo, useState } from "react"
import "maplibre-gl/dist/maplibre-gl.css"

import { loadManifest } from "./data/loadManifest"
import { loadLinks, loadNodes, loadSignals, loadStops, loadRailLinks, buildFreeSpeedLookup } from "./data/loadFrames"
import { ApiReplayScenarioSource, type ArtifactProgress } from "./data/replayScenarioSource"
import { listBundledScenarios } from "./data/listBundledScenarios"
import type { LinksTable, Manifest, NodesTable, RailLinksTable, StopConfig, TrafficSignalConfig } from "./types/replay"
import { MapView, type VehicleRepresentation } from "./map/MapView"
import { SpeedLegend } from "./map/SpeedLegend"
import { useLiveSegments } from "./live/useLiveSegments"
import { PulsePanel } from "./PulsePanel"
import type { PersonStart } from "./live/personActivityStore"
import { cellMetersFor, usePulseLayers } from "./PulseControls"
import { ChartToggles, NO_CHARTS, SeriesPanel, useCongestionLayer, useSeries, useTransitLoadLayer, wantsTilt, type ChartToggleState } from "./ChartLayers"
import { getSimulationStatus, getSimulationConfig } from "@/lib/htc-api"
import { latestRecordedBase, liveStreamUrl } from "@/lib/live-session"
import { getSimulations } from "@/lib/simedape-api"
import { LIVE_WS_URL } from "@/lib/live-config"

interface StaticData {
  manifest: Manifest
  links: LinksTable
  nodes: NodesTable
  signals: TrafficSignalConfig[]
  stops: StopConfig[]
  railLinks: RailLinksTable
  personStarts: PersonStart[]
}

/** Geometry comes from bundled artifacts or a geometry-only ETL of a mounted scenario. */
function scenarioIdFromUrl(): string {
  if (typeof window === "undefined") return ""
  return new URLSearchParams(window.location.search).get("scenario") ?? ""
}

const emptyNodes: NodesTable = { length: 0, nodeId: [], lat: new Float32Array(0), lon: new Float32Array(0), hasSignal: new Int32Array(0) }
const emptyLinks: LinksTable = {
  length: 0,
  linkId: [],
  lat0: new Float32Array(0),
  lon0: new Float32Array(0),
  lat1: new Float32Array(0),
  lon1: new Float32Array(0),
  lengthM: new Float32Array(0),
  lanes: new Int32Array(0),
  simulationMode: [],
  freeSpeedKmh: new Float32Array(0),
}

export function LiveViewer() {
  const { t: translateText } = useI18n()

  const [scenarioId, setScenarioId] = useState<string>(scenarioIdFromUrl)
  const [reportId, setReportId] = useState<string | null>(() => typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("simulationId"))
  const [bundledScenarios, setBundledScenarios] = useState<string[]>([])
  const [staticData, setStaticData] = useState<StaticData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [geometryStage, setGeometryStage] = useState<"preparing" | "downloading" | "rendering">("preparing")
  const [geometryTransfer, setGeometryTransfer] = useState({ received: 0, total: 0, complete: 0 })
  const [representation, setRepresentation] = useState<VehicleRepresentation>("sprite")

  useEffect(() => {
    let cancelled = false
    const poll = async () => {
      try {
        const [status, config] = await Promise.all([getSimulationStatus(), getSimulationConfig()])
        const id = String((config.config as unknown as { id?: string } | null)?.id ?? "")
        if (!cancelled && !scenarioId && status.apiConfigLoaded && id) {
          setScenarioId(id)
          setReportId(status.simulationId ?? null)
          return
        }
        if (!cancelled && status.simulationId && (id === scenarioId || id.startsWith(scenarioId + "-"))) {
          setReportId(status.simulationId)
          return
        }
        // Experiments own a separate engine. Its recorded report UUID is discoverable as soon as flow events flush.
        const latest = latestRecordedBase((await getSimulations()).simulations, scenarioId)
        if (!cancelled && latest) setReportId(latest)
      } catch { /* keep captured data if the engine temporarily restarts */ }
    }
    void poll()
    const timer = setInterval(poll, 2000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [scenarioId])

  useEffect(() => {
    listBundledScenarios().then(setBundledScenarios)
  }, [])

  useEffect(() => {
    if (!scenarioId) return
    let cancelled = false
    const required = new Set(["manifest.json", "links.arrow", "nodes.arrow", "signals.json", "stops.json", "rail_links.arrow"])
    const progress = new Map<string, ArtifactProgress>()
    const source = new ApiReplayScenarioSource(scenarioId, true, update => {
      if (cancelled || !required.has(update.file)) return
      progress.set(update.file, update)
      const values = [...progress.values()]
      setGeometryTransfer({ received: values.reduce((n, p) => n + p.received, 0), total: values.reduce((n, p) => n + (p.total ?? 0), 0), complete: values.filter(p => p.complete).length })
    })
    setStaticData(null)
    setError(null)
    setGeometryStage("preparing")
    setGeometryTransfer({ received: 0, total: 0, complete: 0 })
    const prepare = async () => {
      const endpoint = `/api/replay/${encodeURIComponent(scenarioId)}?mode=live`
      const checked = await fetch(endpoint)
      const existing = await checked.json()
      if (checked.ok && existing.status === "ready") return
      const started = await fetch(endpoint, { method: "POST" })
      const result = await started.json()
      if (!started.ok) throw new Error(result.error ?? result.message ?? "Geometry generation failed")
      for (let i = 0; i < 600 && !cancelled; i++) {
        const response = await fetch(endpoint)
        const state = await response.json()
        if (state.status === "ready") return
        if (!response.ok || state.status === "error") throw new Error(state.message ?? state.error ?? "Geometry generation failed")
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
      if (!cancelled) throw new Error("Geometry generation timed out")
    }
    prepare().then(() => {
      if (cancelled) return null
      setGeometryStage("downloading")
      return Promise.all([
      loadManifest(source),
      loadLinks(source),
      loadNodes(source),
      loadSignals(source),
      loadStops(source),
      loadRailLinks(source),
    ])
    })
      .then(async data => {
        if (cancelled || !data) return
        setGeometryStage("rendering")
        // Paint the final preparation phase before constructing the large scene.
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
        if (cancelled) return
        const [manifest, links, nodes, signals, stops, railLinks] = data
        // Optional artifact: absent (404/204) for scenarios without persons.
        const personStarts: PersonStart[] = await source.fetchText("persons.json").then(t => t ? JSON.parse(t) : []).catch(() => [])
        setStaticData({ manifest, links, nodes, signals, stops, railLinks, personStarts })
      })
      .catch((e: Error) => !cancelled && setError(e.message))
    return () => {
      cancelled = true
    }
  }, [scenarioId])

  const [charts, setCharts] = useState<ChartToggleState>(NO_CHARTS)
  const pulseMode = charts.pulse || charts.arcs
  const { segments, latestTick, connectionState, transit, pulse } = useLiveSegments(
    liveStreamUrl(LIVE_WS_URL, reportId ?? ""),
    staticData?.links ?? emptyLinks,
    staticData?.nodes ?? emptyNodes,
    staticData?.manifest.ticksPerSecond ?? 1,
    { enabled: !!staticData && !!reportId, simulationId: reportId ?? undefined, railLinks: staticData?.railLinks, windowTicks: Math.max(2, (staticData?.manifest.ticksPerSecond ?? 1) * 2), pulse: true, pulseVisible: pulseMode, personStarts: staticData?.personStarts }
  )

  const currentTick = useSmoothLiveTick(latestTick)

  const pulseLayers = usePulseLayers(pulseMode ? pulse : undefined, currentTick, staticData?.manifest.boundingBox, staticData?.manifest.ticksPerSecond ?? 1, { columns: charts.pulse, arcs: charts.arcs })

  const freeSpeedLookup = useMemo(
    () => (staticData ? buildFreeSpeedLookup(staticData.links) : new Map<string, number>()),
    [staticData]
  )

  const tps = staticData?.manifest.ticksPerSecond ?? 1
  const cellM = cellMetersFor(staticData?.manifest.boundingBox)
  const transitLayers = useTransitLoadLayer(transit, staticData?.stops ?? [], currentTick, tps, cellM, charts.transit)
  const congestionLayers = useCongestionLayer(staticData?.links ?? emptyLinks, segments, currentTick, tps, freeSpeedLookup, cellM, charts.congestion)
  const series = useSeries(segments, currentTick, tps, pulse?.totals[4] ?? 0, charts.series)

  function handleScenarioChange(id: string) {
    setScenarioId(id)
    setReportId(null)
    const params = new URLSearchParams(window.location.search)
    params.set("scenario", id)
    window.history.replaceState(null, "", `?${params.toString()}`)
  }

  const scenarioPicker = (
    <label className="flex flex-col gap-2 text-sm">
      {translateText("Cenário")}
      <select aria-label={translateText("Cenário para visualização ao vivo")}
        className="rounded border border-border bg-background p-2 text-foreground"
        value={scenarioId} onChange={(event) => handleScenarioChange(event.target.value)}>
        <option value="" disabled>{translateText("Selecione um cenário")}</option>
        {[...new Set([scenarioId, ...bundledScenarios])].filter(Boolean).map(id => <option key={id} value={id}>{id}</option>)}
      </select>
    </label>
  )
  if (!scenarioId) {
    return <CenteredMessage><div className="flex max-w-md flex-col gap-4 text-left">
      <h1 className="text-lg font-semibold">{translateText("Visualização ao vivo")}</h1>
      <p>{translateText("Escolha o cenário para abrir o mapa. A conexão ao vivo acompanha a execução desse cenário.")}</p>
      {scenarioPicker}
    </div></CenteredMessage>
  }
  if (error) {
    return <CenteredMessage><div className="flex max-w-md flex-col gap-4 text-left">
      <p role="alert">{translateText("Erro ao carregar geometria do cenário")}{" "}{scenarioId}: {error}</p>
      {scenarioPicker}
    </div></CenteredMessage>
  }
  if (!staticData) {
    return <CenteredMessage><div role="status" className="flex max-w-lg flex-col gap-3 text-center">
      <p>{translateText("Carregando geometria do cenário")}: {scenarioId}</p>
      <p>{geometryStage === "preparing"
        ? translateText("Preparando arquivos de geometria no servidor…")
        : geometryStage === "rendering" ? translateText("Preparando visualização…")
        : translateText("Baixando geometria: {0} de {1} MB ({2}/6 arquivos)", {
          0: (geometryTransfer.received / 1048576).toFixed(1),
          1: (geometryTransfer.total / 1048576).toFixed(1),
          2: geometryTransfer.complete,
        })}</p>
    </div></CenteredMessage>
  }

  return (
    <div className="absolute inset-0">
      <MapView
        links={staticData.links}
        nodes={staticData.nodes}
        signals={staticData.signals}
        stops={staticData.stops}
        railLinks={staticData.railLinks}
        segments={segments}
        transit={transit}
        transitConnection={connectionState}
        boundingBox={staticData.manifest.boundingBox}
        currentTick={currentTick}
        hasEmissions={false}
        emissionKind="co2Grams"
        representation={representation}
        freeSpeedLookup={freeSpeedLookup}
        extraLayers={[...congestionLayers, ...transitLayers, ...pulseLayers]}
        initialPitch={wantsTilt(charts) ? 55 : undefined}
      />
      {charts.pulse && pulse && <PulsePanel pulse={pulse} ticksPerSecond={staticData.manifest.ticksPerSecond} dayTicks={86400 * staticData.manifest.ticksPerSecond} />}
      {charts.series && <SeriesPanel samples={series} tick={currentTick} dayTicks={86400 * tps} />}
      <ChartToggles value={charts} onChange={setCharts} available={{}} />
      <LiveStatusBadge connectionState={connectionState} tick={currentTick} edgeTick={latestTick} vehicleCount={segments.length} />
      <SpeedLegend />
      <ScenarioControls
        scenarioId={scenarioId}
        bundledScenarios={bundledScenarios}
        onScenarioChange={handleScenarioChange}
        representation={representation}
        onRepresentationChange={setRepresentation}
      />
    </div>
  )
}

function ScenarioControls({
  scenarioId,
  bundledScenarios,
  onScenarioChange,
  representation,
  onRepresentationChange,
}: {
  scenarioId: string
  bundledScenarios: string[]
  onScenarioChange: (id: string) => void
  representation: VehicleRepresentation
  onRepresentationChange: (r: VehicleRepresentation) => void
}) {
  const { t: translateText } = useI18n()

  const options = [...new Set([scenarioId, ...bundledScenarios])]
  return (
    <div
      style={{
        position: "absolute",
        top: 12,
        right: 12,
        padding: "6px 10px",
        background: "rgba(20,20,24,0.78)",
        color: "white",
        borderRadius: 6,
        fontSize: 12,
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 6,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span>{translateText("Geometria (cenário):")}</span>
        <select value={scenarioId} onChange={(e) => onScenarioChange(e.target.value)}>
          {options.map((id) => (
            <option key={id} value={id}>
              {translateText(id)}
            </option>
          ))}
        </select>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span>{translateText("Veículos (zoom in):")}</span>
        <select value={representation} onChange={(e) => onRepresentationChange(e.target.value as VehicleRepresentation)}>
          <option value="sprite">{translateText("Desenhos · escala da via")}</option>
          <option value="shape">{translateText("Forma + cor por velocidade")}</option>
          <option value="circle">{translateText("Só cor por velocidade")}</option>
        </select>
      </div>
    </div>
  )
}

function LiveStatusBadge({
  connectionState,
  tick,
  edgeTick,
  vehicleCount,
}: {
  connectionState: string
  tick: number
  edgeTick: number
  vehicleCount: number
}) {
  const { t: translateText, intlLocale } = useI18n()

  const color = connectionState === "open" ? "#2ecc71" : connectionState === "connecting" ? "#f1c40f" : "#e74c3c"
  return (
    <div
      style={{
        position: "absolute",
        top: 12,
        left: 12,
        padding: "6px 10px",
        background: "rgba(20,20,24,0.78)",
        color: "white",
        borderRadius: 6,
        fontSize: 12,
        display: "flex",
        alignItems: "center",
        gap: 8,
      }}
    >
      <span style={{ width: 8, height: 8, borderRadius: "50%", background: color, display: "inline-block" }} />
      <span>{translateText("live · ")}{translateText(connectionState)}{translateText(" · tick ")}{Math.round(tick).toLocaleString(intlLocale)} / {Math.round(edgeTick).toLocaleString(intlLocale)} · {vehicleCount}{translateText(" segmentos ativos")}</span>
    </div>
  )
}

function CenteredMessage({ children }: { children: React.ReactNode }) {
  

  return (
    <div
      className="absolute inset-0 flex flex-col items-center justify-center text-sm text-muted-foreground"
      style={{ background: "#111" }}
    >
      {children}
    </div>
  )
}

"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useI18n } from "@/components/i18n-provider"
import { Button } from "@workspace/ui/components/button"
import {
  getScenarioConfig,
  type ScenarioConfig,
  type ScenarioConfigDoc,
} from "@/lib/simedape-api"
import { StructuredConfigEditor } from "./structured-config-editor"

export function ConfigEditor({
  scenarioRef,
  engineConfigJson,
  onApplyToEngine,
  onClearEngine,
}: {
  scenarioRef: string
  engineConfigJson: string
  onApplyToEngine: (config: ScenarioConfig) => Promise<void>
  onClearEngine: () => Promise<void>
}) {
  const { t } = useI18n()
  const [selection, setSelection] = useState<{
    ref: string
    source: "scenario" | "engine"
  }>({ ref: scenarioRef, source: scenarioRef ? "scenario" : "engine" })
  const source =
    selection.ref === scenarioRef
      ? selection.source
      : scenarioRef
        ? "scenario"
        : "engine"
  const setSource = (source: "scenario" | "engine") =>
    setSelection({ ref: scenarioRef, source })
  const [loaded, setLoaded] = useState<{
    ref: string
    doc: ScenarioConfigDoc
  } | null>(null)
  const doc = loaded?.ref === scenarioRef ? loaded.doc : null
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const sequence = useRef(0)
  const load = useCallback(() => {
    const request = ++sequence.current
    if (!scenarioRef) return Promise.resolve()
    return getScenarioConfig(scenarioRef)
      .then((result) => {
        if (request === sequence.current) {
          setError("")
          setLoaded({ ref: scenarioRef, doc: result })
          setRevision((value) => value + 1)
        }
      })
      .catch((problem: Error) => {
        if (request === sequence.current) {
          setLoaded(null)
          setError(problem.message)
        }
      })
  }, [scenarioRef])
  useEffect(() => {
    const counter = sequence
    void load()
    return () => {
      counter.current++
    }
  }, [load, scenarioRef])
  let engine = engineConfigJson
  try {
    engine = JSON.stringify(JSON.parse(engineConfigJson), null, 2)
  } catch {
    /* Display unavailable data as received. */
  }

  return (
    <div className="flex flex-col gap-3">
      <div
        role="group"
        aria-label={t("Origem da configuração")}
        className="flex gap-2"
      >
        <Button
          size="sm"
          variant={source === "scenario" ? "default" : "outline"}
          disabled={!scenarioRef}
          onClick={() => setSource("scenario")}
        >
          {t("Cenário selecionado")}
        </Button>
        <Button
          size="sm"
          variant={source === "engine" ? "default" : "outline"}
          onClick={() => setSource("engine")}
        >
          {t("Override atual do engine")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {doc && (
        <div hidden={source !== "scenario"}>
          <StructuredConfigEditor
            key={`${doc.ref}:${revision}`}
            doc={doc}
            reload={load}
            onApplyToEngine={onApplyToEngine}
            onInspectEngine={() => setSource("engine")}
          />
        </div>
      )}
      {source === "scenario" && !doc && !error && (
        <p className="text-xs">{t("Carregando...")}</p>
      )}
      {source === "engine" && (
        <>
          <pre className="max-h-[65vh] overflow-auto rounded-sm border p-3 text-xs">
            {engine}
          </pre>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setError("")
              try {
                await onClearEngine()
              } catch (problem) {
                setError((problem as Error).message)
              } finally {
                setBusy(false)
              }
            }}
          >
            {t("Limpar override do engine")}
          </Button>
        </>
      )}
    </div>
  )
}

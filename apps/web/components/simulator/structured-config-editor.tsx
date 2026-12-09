"use client"

import { useEffect, useState } from "react"
import { useI18n } from "@/components/i18n-provider"
import { Button } from "@workspace/ui/components/button"
import {
  getConfigurationContracts,
  getEngineConfig,
  saveScenarioConfig,
  validateScenarioConfig,
  type ConfigurationContracts,
  type ConfigurationSchema,
  type ScenarioConfig,
  type ScenarioConfigDoc,
} from "@/lib/simedape-api"
import {
  schemaInitialValue,
  schemaMatches,
  updateConfiguration,
} from "@/lib/configuration-form"

const input =
  "w-full rounded-sm border border-input bg-background px-2 py-1.5 text-xs"
type DocumentName = "simulation" | "execution_settings"

function JsonInput({
  value,
  onChange,
  onError,
  label,
}: {
  value: unknown
  onChange: (value: unknown) => void
  onError: (error: boolean) => void
  label: string
}) {
  const { t } = useI18n()
  const [text, setText] = useState(() => JSON.stringify(value, null, 2))
  const [invalid, setInvalid] = useState(false)
  return (
    <div>
      <textarea
        className={`${input} min-h-24 font-mono`}
        aria-label={label}
        aria-invalid={invalid}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          try {
            const parsed: unknown = JSON.parse(e.target.value)
            onChange(parsed)
            setInvalid(false)
            onError(false)
          } catch {
            setInvalid(true)
            onError(true)
          }
        }}
      />
      {invalid && (
        <p role="alert" className="text-xs text-destructive">
          {t("JSON inválido")}
        </p>
      )}
    </div>
  )
}

function NumberInput({
  value,
  schema,
  label,
  onChange,
  onError,
}: {
  value: unknown
  schema: ConfigurationSchema
  label: string
  onChange: (value: number) => void
  onError: (invalid: boolean) => void
}) {
  const [text, setText] = useState(
    typeof value === "number" ? String(value) : ""
  )
  const types = Array.isArray(schema.type) ? schema.type : [schema.type]
  return (
    <input
      className={input}
      aria-label={label}
      type="number"
      step={types.includes("integer") ? 1 : "any"}
      min={schema.minimum}
      max={schema.maximum}
      value={text}
      onChange={(event) => {
        setText(event.target.value)
        const number = event.target.valueAsNumber
        onError(!Number.isFinite(number))
        if (Number.isFinite(number)) onChange(number)
      }}
    />
  )
}

function SchemaFields({
  schema,
  value,
  path,
  onChange,
  onError,
  query,
  locked = false,
}: {
  schema: ConfigurationSchema
  value: unknown
  path: string[]
  onChange: (path: string[], value: unknown) => void
  onError: (path: string[], error: boolean) => void
  query: string
  locked?: boolean
}) {
  const { t } = useI18n()
  const object =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as ScenarioConfig)
      : {}
  if (schema.type === "object" && schema.properties)
    return (
      <div className="flex flex-col gap-2">
        {Object.entries(schema.properties)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, child]) => {
            const childPath = [...path, key]
            if (!schemaMatches(child, childPath, query)) return null
            const required = schema.required?.includes(key)
            const present = key in object
            const fixed =
              child.const !== undefined || key === "executionSettingsFile"
            const label = childPath.join(" / ")
            return (
              <div key={key} className="rounded-sm border border-border p-2">
                <div className="mb-1 flex items-center gap-2 text-xs">
                  {!required && !fixed && (
                    <input
                      type="checkbox"
                      aria-label={t("Definir {0}", { 0: label })}
                      checked={present}
                      disabled={locked}
                      onChange={(e) => {
                        onError(childPath, false)
                        onChange(
                          childPath,
                          e.target.checked
                            ? schemaInitialValue(child)
                            : undefined
                        )
                      }}
                    />
                  )}
                  <span className="font-mono break-all">
                    {key}
                    {required ? " *" : ""}
                  </span>
                  {!present && (
                    <span className="text-muted-foreground">
                      {t("omitido")}
                    </span>
                  )}
                </div>
                {present && (
                  <SchemaFields
                    schema={child}
                    value={object[key]}
                    path={childPath}
                    onChange={onChange}
                    onError={onError}
                    query={query}
                    locked={locked || fixed}
                  />
                )}
                {child.description && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {child.description}
                  </p>
                )}
              </div>
            )
          })}
      </div>
    )
  const label = path.join(" / ")
  const types = Array.isArray(schema.type) ? schema.type : [schema.type]
  let control
  if (locked)
    control = (
      <pre className="overflow-auto text-xs">{JSON.stringify(value)}</pre>
    )
  else if (schema.enum)
    control = (
      <select
        className={input}
        aria-label={label}
        value={JSON.stringify(value)}
        onChange={(e) => onChange(path, JSON.parse(e.target.value))}
      >
        {schema.enum.map((option) => (
          <option key={JSON.stringify(option)} value={JSON.stringify(option)}>
            {String(option)}
          </option>
        ))}
      </select>
    )
  else if (value === null)
    control = <span className="text-xs text-muted-foreground">null</span>
  else if (types.includes("boolean"))
    control = (
      <select
        className={input}
        aria-label={label}
        value={String(value)}
        onChange={(e) => onChange(path, e.target.value === "true")}
      >
        <option value="true">true</option>
        <option value="false">false</option>
      </select>
    )
  else if (types.includes("number") || types.includes("integer"))
    control = (
      <NumberInput
        value={value}
        schema={schema}
        label={label}
        onChange={(number) => onChange(path, number)}
        onError={(error) => onError(path, error)}
      />
    )
  else if (types.includes("string"))
    control = (
      <input
        className={input}
        aria-label={label}
        value={String(value ?? "")}
        onChange={(e) => onChange(path, e.target.value)}
      />
    )
  else
    control = (
      <JsonInput
        label={label}
        value={value}
        onChange={(v) => onChange(path, v)}
        onError={(error) => onError(path, error)}
      />
    )
  return (
    <div>
      {control}
      {!locked && types.includes("null") && (
        <label className="mt-1 flex gap-2 text-xs">
          <input
            type="checkbox"
            checked={value === null}
            onChange={(e) =>
              onChange(
                path,
                e.target.checked ? null : schemaInitialValue(schema)
              )
            }
          />
          {t("Valor nulo")}
        </label>
      )}
    </div>
  )
}

export function StructuredConfigEditor({
  doc,
  reload,
  onApplyToEngine,
  onInspectEngine,
}: {
  doc: ScenarioConfigDoc
  reload: () => Promise<void>
  onApplyToEngine: (config: ScenarioConfig) => Promise<void>
  onInspectEngine: () => void
}) {
  const { t } = useI18n()
  const [contracts, setContracts] = useState<ConfigurationContracts | null>(
    null
  )
  const [drafts, setDrafts] = useState<Record<DocumentName, ScenarioConfig>>({
    simulation: doc.config,
    execution_settings: doc.execution_settings?.config ?? {},
  })
  const [savedDrafts, setSavedDrafts] = useState(drafts)
  const [revisions, setRevisions] = useState({
    simulation: doc.sha256,
    settings: doc.execution_settings?.sha256,
  })
  const [active, setActive] = useState<DocumentName>("simulation")
  const [jsonMode, setJsonMode] = useState(false)
  const [query, setQuery] = useState("")
  const [errors, setErrors] = useState<Record<string, boolean>>({})
  const [problems, setProblems] = useState(doc.problems)
  const [status, setStatus] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let current = true
    getConfigurationContracts()
      .then((c) => {
        if (current) setContracts(c)
      })
      .catch((e) => {
        if (current) setStatus((e as Error).message)
      })
    return () => {
      current = false
    }
  }, [])
  const settings = doc.execution_settings
    ? drafts.execution_settings
    : undefined
  const dirty = !!(
    JSON.stringify(drafts.simulation) !==
      JSON.stringify(savedDrafts.simulation) ||
    (doc.execution_settings &&
      JSON.stringify(drafts.execution_settings) !==
        JSON.stringify(savedDrafts.execution_settings))
  )
  const invalidJson = Object.values(errors).some(Boolean)
  const editError = (path: string[], error: boolean) => {
    const key = JSON.stringify([active, ...path])
    setErrors((previous) => {
      const next = { ...previous }
      for (const candidate of Object.keys(next)) {
        const parts: string[] = JSON.parse(candidate)
        if (parts[0] === active && path.every((p, i) => parts[i + 1] === p))
          delete next[candidate]
      }
      next[key] = error
      return next
    })
  }
  const update = (path: string[], value: unknown) => {
    setDrafts((previous) => ({
      ...previous,
      [active]: path.length
        ? updateConfiguration(previous[active], path, value)
        : (value as ScenarioConfig),
    }))
    setStatus("")
    setProblems([])
  }
  async function perform(action: "validate" | "save" | "prepare") {
    setBusy(true)
    setStatus("")
    try {
      const validation = await validateScenarioConfig(
        doc.ref,
        drafts.simulation,
        settings
      )
      setProblems(validation.problems)
      if (!validation.ok) return
      if (action === "save") {
        const saved = await saveScenarioConfig(
          doc.ref,
          drafts.simulation,
          revisions.simulation,
          settings,
          revisions.settings
        )
        setRevisions({
          simulation: saved.sha256,
          settings: saved.settings_sha256,
        })
        setSavedDrafts(drafts)
        setStatus(
          t(
            "Arquivos salvos com backup. A execução atual permanece com sua configuração."
          )
        )
      } else if (action === "prepare") {
        const result = await getEngineConfig(
          doc.ref,
          drafts.simulation,
          settings
        )
        await onApplyToEngine(result.config)
        setStatus(
          t(
            "Configuração enviada para a próxima preparação do motor. Os arquivos não foram salvos."
          )
        )
      } else
        setStatus(
          t(
            "Configuração válida para preparação. O motor também valida na carga."
          )
        )
    } catch (e) {
      setStatus((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div
      className="flex flex-col gap-3"
      aria-label={t("Configuração estruturada")}
    >
      <p className="text-xs text-muted-foreground">
        {t(
          "Modelo e observações em simulation.json; sincronização, reporters e alocação em simulation.settings.json. Alterações valem na próxima preparação."
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={active === "simulation" ? "default" : "outline"}
          disabled={busy || invalidJson}
          onClick={() => {
            setActive("simulation")
            setQuery("")
          }}
        >
          simulation.json
        </Button>
        {doc.execution_settings && (
          <Button
            size="sm"
            variant={active === "execution_settings" ? "default" : "outline"}
            disabled={busy || invalidJson}
            onClick={() => {
              setActive("execution_settings")
              setQuery("")
            }}
          >
            simulation.settings.json
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={busy || invalidJson}
          onClick={() => setJsonMode(!jsonMode)}
        >
          {jsonMode ? t("Formulário") : "JSON"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void reload()}
        >
          {t("Recarregar")}
        </Button>
        <Button size="sm" variant="outline" onClick={onInspectEngine}>
          {t("Override atual do engine")}
        </Button>
      </div>
      <p className="font-mono text-xs break-all text-muted-foreground">
        {active === "simulation" ? doc.path : doc.execution_settings?.path}
        {dirty ? ` · ${t("alterações não salvas")}` : ""}
      </p>
      {!doc.writable && (
        <p className="text-xs">
          {t(
            "Localização somente para leitura. Copie o cenário para uma localização local para salvar."
          )}
        </p>
      )}
      {!doc.execution_settings && (
        <p className="text-xs">
          {t(
            "Cenário sem executionSettingsFile. Os parâmetros de execução usam os defaults da implantação."
          )}
        </p>
      )}
      {contracts && (
        <details className="text-xs">
          <summary>
            {t("Contratos e escopos")} · {contracts.catalog.settings.length}{" "}
            {t("parâmetros")}
          </summary>
          <p className="my-2">
            {t(
              "Modelo/observação: preparação. Execução: preparação. Infraestrutura: inicialização do processo, configurada na implantação."
            )}
          </p>
          {(["simulation", "execution_settings", "catalog"] as const).map(
            (key) => (
              <a
                key={key}
                className="mr-3 underline"
                download={`${key}.json`}
                href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(contracts[key], null, 2))}`}
              >
                {t("Baixar {0}", { 0: key })}
              </a>
            )
          )}
        </details>
      )}
      <fieldset disabled={busy} className="min-w-0">
        {jsonMode ? (
          <JsonInput
            key={active}
            label={`JSON ${active}`}
            value={drafts[active]}
            onChange={(v) => {
              if (!v || typeof v !== "object" || Array.isArray(v))
                throw new Error("Expected object")
              update([], v)
            }}
            onError={(e) => editError([], e)}
          />
        ) : contracts ? (
          <>
            <input
              className={`${input} mb-3`}
              type="search"
              disabled={invalidJson}
              placeholder={t("Buscar campo ou parâmetro")}
              aria-label={t("Buscar campo ou parâmetro")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <SchemaFields
              schema={contracts[active]}
              value={drafts[active]}
              path={[]}
              onChange={update}
              onError={editError}
              query={query}
            />
          </>
        ) : (
          <p className="text-xs">{t("Carregando contratos…")}</p>
        )}
      </fieldset>
      {invalidJson && (
        <p className="text-xs text-destructive" role="alert">
          {t("Corrija os campos inválidos antes de validar, salvar ou enviar.")}
        </p>
      )}
      {problems.length > 0 && (
        <ul
          className="list-inside list-disc text-xs text-destructive"
          role="alert"
        >
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {status && (
        <p role="status" className="text-xs">
          {status}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={busy || invalidJson || !contracts}
          onClick={() => void perform("validate")}
        >
          {t("Validar")}
        </Button>
        <Button
          size="sm"
          disabled={
            busy || invalidJson || !contracts || !doc.writable || !dirty
          }
          onClick={() => void perform("save")}
        >
          {t("Salvar arquivos")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || invalidJson || !contracts}
          onClick={() => void perform("prepare")}
        >
          {t("Enviar para próxima preparação")}
        </Button>
      </div>
    </div>
  )
}

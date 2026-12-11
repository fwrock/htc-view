/** Paths are arrays: dotted model parameters remain a single key. */
import type {
  ConfigurationContracts,
  ConfigurationSchema,
  ModelModuleContract,
} from "./simedape-api.ts"

export function schemaInitialValue(schema: ConfigurationSchema): unknown {
  if (schema.const !== undefined) return schema.const
  if (schema.enum?.length) return schema.enum[0]
  const type = Array.isArray(schema.type)
    ? schema.type.find((t) => t !== "null")
    : schema.type
  if (type === "object")
    return Object.fromEntries(
      (schema.required ?? []).map((key) => [
        key,
        schemaInitialValue(schema.properties?.[key] ?? {}),
      ])
    )
  if (type === "array")
    return Array.from({ length: Number(schema.minItems ?? 0) }, () =>
      schemaInitialValue(schema.items ?? {})
    )
  if (type === "boolean") return false
  if (type === "number" || type === "integer")
    return (
      schema.minimum ??
      (typeof schema.exclusiveMinimum === "number"
        ? schema.exclusiveMinimum + 1
        : 0)
    )
  return ""
}

export function updateConfiguration(
  root: Record<string, unknown>,
  path: string[],
  value: unknown
): Record<string, unknown> {
  function update(current: unknown, parts: string[]): unknown {
    if (!parts.length) return value
    const [key, ...rest] = parts
    if (Array.isArray(current)) {
      const next = [...current],
        index = Number(key)
      if (!Number.isInteger(index) || index < 0 || index >= next.length)
        throw new Error("Invalid configuration index")
      if (!rest.length && value === undefined) next.splice(index, 1)
      else next[index] = update(next[index], rest)
      return next
    }
    const next =
      current && typeof current === "object"
        ? { ...(current as Record<string, unknown>) }
        : {}
    if (!rest.length && value === undefined) delete next[key!]
    else next[key!] = update(next[key!], rest)
    return next
  }
  return update(root, path) as Record<string, unknown>
}

export function schemaMatches(
  schema: ConfigurationSchema,
  path: string[],
  query: string
): boolean {
  if (
    !query ||
    [...path, schema.description ?? ""]
      .join(" ")
      .toLowerCase()
      .includes(query.toLowerCase())
  )
    return true
  return (
    Object.entries(schema.properties ?? {}).some(([key, child]) =>
      schemaMatches(child, [...path, key], query)
    ) || !!(schema.items && schemaMatches(schema.items, path, query))
  )
}

export function modelInstanceSchema(
  value: unknown,
  modules: ModelModuleContract[],
  instances: Record<string, unknown>[],
  sources: Record<string, unknown>[],
  base: ConfigurationSchema
): ConfigurationSchema {
  const model =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  const namespaces = Array.isArray(model.namespaces) ? model.namespaces : []
  const selected = modules.filter((module) =>
    namespaces.includes(module.namespace)
  )
  const parameters = Object.assign(
    {},
    ...selected.map((module) => module.parameters.properties ?? {})
  )
  const resources: Record<string, ConfigurationSchema> = {},
    bindings: Record<string, ConfigurationSchema> = {}
  for (const provider of selected) {
    for (const [role, loaders] of Object.entries(provider.resources))
      resources[role] = {
        type: "string",
        enum: sources
          .filter((source) => loaders.includes(String(source.loader)))
          .map((source) => source.id),
      }
    for (const [role, namespace] of Object.entries(provider.bindings))
      bindings[role] = {
        type: "string",
        enum: instances
          .filter(
            (instance) =>
              instance.id !== model.id &&
              Array.isArray(instance.namespaces) &&
              instance.namespaces.includes(namespace)
          )
          .map((instance) => instance.id),
      }
  }
  return {
    ...base,
    properties: {
      ...base.properties,
      namespaces: {
        ...base.properties?.namespaces,
        items: {
          type: "string",
          enum: modules.map((module) => module.namespace),
        },
      },
      parameters:
        selected.length === 1
          ? selected[0]!.parameters
          : {
              type: "object",
              properties: parameters,
              additionalProperties: false,
            },
      resources: {
        type: "object",
        properties: resources,
        additionalProperties: false,
      },
      bindings: {
        type: "object",
        properties: bindings,
        required: Object.keys(bindings),
        additionalProperties: false,
      },
    },
    required: [
      "id",
      "namespaces",
      ...(Object.keys(bindings).length ? ["bindings"] : []),
    ],
  }
}

export function configurationSchema(
  contracts: ConfigurationContracts
): ConfigurationSchema {
  const schema = structuredClone(contracts.simulation)
  const model = schema.properties!.models!.items!
  model.properties!.namespaces!.items = {
    type: "string",
    enum: contracts.models.map((module) => module.namespace),
  }
  model.properties!.parameters = {
    type: "object",
    properties: Object.assign(
      {},
      ...contracts.models.map((module) => module.parameters.properties ?? {})
    ),
  }
  schema.properties!.resources!.properties!.globalDataSources!.items!.properties!.loader =
    {
      type: "string",
      enum: [
        ...new Set(
          contracts.models.flatMap((module) =>
            Object.values(module.resources).flat()
          )
        ),
      ],
    }
  return schema
}

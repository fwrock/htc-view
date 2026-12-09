/** Schema form helpers. Paths are arrays: dotted HTC keys remain a single key. */
import type { ConfigurationSchema } from "./simedape-api.ts"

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
  if (type === "array") return []
  if (type === "boolean") return false
  if (type === "number" || type === "integer") return schema.minimum ?? 0
  return ""
}

export function updateConfiguration(
  root: Record<string, unknown>,
  path: string[],
  value: unknown
): Record<string, unknown> {
  if (!path.length) return root
  const [key, ...rest] = path
  const out = { ...root }
  if (rest.length) {
    const child = root[key!]
    out[key!] = updateConfiguration(
      child && typeof child === "object" && !Array.isArray(child)
        ? (child as Record<string, unknown>)
        : {},
      rest,
      value
    )
  } else if (value === undefined) delete out[key!]
  else out[key!] = value
  return out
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
  return Object.entries(schema.properties ?? {}).some(([key, child]) =>
    schemaMatches(child, [...path, key], query)
  )
}

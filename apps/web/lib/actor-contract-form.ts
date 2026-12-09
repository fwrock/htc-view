import type { ActorSchema, FieldInfo, ScenarioActor } from "./simedape-api.ts"

export function getPath(obj: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (cur, k) =>
        cur && typeof cur === "object"
          ? (cur as Record<string, unknown>)[k]
          : undefined,
      obj
    )
}
export function setPath<T>(obj: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split(".")
  const o = { ...((obj ?? {}) as Record<string, unknown>) }
  o[head!] = rest.length ? setPath(o[head!], rest.join("."), value) : value
  return o as T
}
export function defaultActor(
  schema: ActorSchema,
  catalog: FieldInfo[],
  id: number
): ScenarioActor {
  let actor = {
    id,
    typeActor: schema["x-htc-class"],
    data: {
      dataType:
        schema.properties?.data?.properties?.dataType?.const ??
        schema.properties?.data?.properties?.dataType?.default ??
        schema.properties?.data?.properties?.dataType?.enum?.[0] ??
        "",
      content: {} as Record<string, unknown>,
    },
    dependencies: {} as Record<
      string,
      { id: number; classType: string; relation?: string }
    >,
  } as ScenarioActor
  for (const f of catalog.filter((x) => x.editable)) {
    let v: unknown
    if (f.enum) v = f.enum[0]
    else if (f.types.includes("integer") || f.types.includes("number"))
      v = f.exclusiveMinimum != null ? f.exclusiveMinimum + 1 : (f.minimum ?? 0)
    else if (f.type === "boolean") v = false
    else if (f.type === "string") v = ""
    else if (f.type === "array") v = []
    else if (f.type === "object") v = {}
    else v = null
    actor = setPath(actor, f.path, v)
  }
  for (const d of schema["x-htc-dependencies"]) {
    if (d.required && d.name !== "*")
      actor = setPath(actor, `dependencies.${d.name}`, {
        id: 0,
        classType: `${schema["x-htc-model-namespace"] ?? "hybrid"}.actor.${d.class}`,
        relation: d.relation,
      })
  }
  return actor
}

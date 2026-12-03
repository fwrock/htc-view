/** Keep map navigation available even before loading a scenario. The viewer then
 * offers a picker rather than silently loading a fixture unrelated to this engine. */
export function liveMapHref({
  loadedScenario,
  selectedScenario,
  simulationId,
}: {
  loadedScenario?: string | null
  selectedScenario?: string | null
  simulationId?: string | null
}): string {
  const scenario = loadedScenario || selectedScenario?.slice(selectedScenario.indexOf(":") + 1)
  const params = new URLSearchParams({ background: "osm" })
  if (scenario) params.set("scenario", scenario)
  if (loadedScenario && simulationId) params.set("simulationId", simulationId)
  return `/simulator/live?${params}`
}

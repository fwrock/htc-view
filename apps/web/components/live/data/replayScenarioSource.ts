import type { ScenarioSource } from "./scenarioSource"

export interface ArtifactProgress {
  file: string
  received: number
  total: number | null
  complete: boolean
}

/** Read generated geometry/replay through the server bridge. Fetch transparently
 * decompresses HTTP gzip; progress is measured in decoded artifact bytes. */
export class ApiReplayScenarioSource implements ScenarioSource {
  readonly scenarioId: string
  private readonly liveGeometry: boolean
  private readonly onProgress?: (progress: ArtifactProgress) => void
  constructor(scenarioId: string, liveGeometry = false, onProgress?: (progress: ArtifactProgress) => void) {
    this.scenarioId = scenarioId
    this.liveGeometry = liveGeometry
    this.onProgress = onProgress
  }
  get label(): string { return this.scenarioId }
  private url(file: string): string {
    return `/api/replay/${encodeURIComponent(this.scenarioId)}/${file}${this.liveGeometry ? "?mode=live" : ""}`
  }
  private async bytes(response: Response, file: string): Promise<ArrayBuffer> {
    if (!this.onProgress || !response.body) return response.arrayBuffer()
    const total = Number(response.headers.get("X-Artifact-Uncompressed-Bytes") ?? response.headers.get("content-length")) || null
    const chunks: Uint8Array[] = []
    const reader = response.body.getReader()
    let received = 0, lastUpdate = 0
    this.onProgress({ file, received, total, complete: false })
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value)
        received += value.byteLength
        const now = performance.now()
        if (now - lastUpdate >= 150) {
          this.onProgress({ file, received, total, complete: false })
          lastUpdate = now
        }
      }
    } finally { reader.releaseLock() }
    const buffer = new Uint8Array(received)
    let offset = 0
    for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength }
    this.onProgress({ file, received, total: total ?? received, complete: true })
    return buffer.buffer
  }
  async fetchText(file: string): Promise<string | null> {
    const response = await fetch(this.url(file))
    if (response.status === 404 || response.status === 204) return null
    if (!response.ok) throw new Error(`failed to fetch '${this.url(file)}': HTTP ${response.status}`)
    return new TextDecoder().decode(await this.bytes(response, file))
  }
  async fetchBinary(file: string): Promise<ArrayBuffer> {
    const response = await fetch(this.url(file))
    if (!response.ok) throw new Error(`failed to fetch '${this.url(file)}': HTTP ${response.status}`)
    return this.bytes(response, file)
  }
}

import { gzip } from "node:zlib"
import { promisify } from "node:util"
const zip = promisify(gzip)
const cache = new Map<string, { bytes: number; pending: Promise<Buffer> }>()
const CACHE_LIMIT = 64 * 1024 * 1024
let cachedBytes = 0

export function acceptsGzip(header: string | null): boolean {
  let wildcard = false
  for (const token of (header ?? "").split(",")) {
    const [name, ...parameters] = token.trim().toLowerCase().split(";")
    const quality = parameters.find(p => p.trim().startsWith("q="))?.trim().slice(2)
    const q = quality === undefined ? 1 : Number(quality)
    const accepted = Number.isFinite(q) && q > 0 && q <= 1
    if (name === "gzip") return accepted
    if (name === "*") wildcard = accepted
  }
  return wildcard
}

/** A bounded cache keyed by file identity/mtime/size, shared by concurrent clients. */
export async function compressedArtifact(key: string, bytes: Buffer): Promise<Buffer> {
  const previous = cache.get(key)
  if (previous) {
    cache.delete(key); cache.set(key, previous)
    return previous.pending
  }
  const entry = { bytes: 0, pending: zip(bytes, { level: 1 }) }
  cache.set(key, entry)
  try {
    const output = await entry.pending
    entry.bytes = output.byteLength
    cachedBytes += entry.bytes
    for (const [oldKey, old] of cache) {
      if (cachedBytes <= CACHE_LIMIT) break
      if (!old.bytes) continue
      cache.delete(oldKey); cachedBytes -= old.bytes
    }
    return output
  } catch (error) {
    cache.delete(key)
    throw error
  }
}

const DEFAULT_STUN: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
]

function envValue(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

function splitUrls(value: string | undefined): string[] {
  return envValue(value)
    .split(',')
    .map((url) => url.trim())
    .filter((url) => url.length > 0)
}

function makeServer(
  urls: string[],
  username?: string,
  credential?: string,
): RTCIceServer | null {
  if (urls.length === 0) return null
  const user = envValue(username)
  const secret = envValue(credential)
  if (!user || !secret) return { urls }
  return { urls, username: user, credential: secret }
}

function parseJsonServers(value: string | undefined): RTCIceServer[] {
  const raw = envValue(value)
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    const list = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' &&
          parsed !== null &&
          Array.isArray((parsed as { iceServers?: unknown }).iceServers)
        ? (parsed as { iceServers: unknown[] }).iceServers
        : []
    const servers: RTCIceServer[] = []
    for (const item of list) {
      if (typeof item !== 'object' || item === null) continue
      const record = item as Record<string, unknown>
      const urls = record.urls
      if (
        typeof urls === 'string' ||
        (Array.isArray(urls) && urls.every((url) => typeof url === 'string'))
      ) {
        servers.push({
          urls: urls as string | string[],
          username:
            typeof record.username === 'string' ? record.username : undefined,
          credential:
            typeof record.credential === 'string' ? record.credential : undefined,
        })
      }
    }
    return servers
  } catch {
    return []
  }
}

function dedupe(servers: RTCIceServer[]): RTCIceServer[] {
  const seen = new Set<string>()
  const result: RTCIceServer[] = []
  for (const server of servers) {
    const urls = Array.isArray(server.urls) ? server.urls.join(',') : server.urls
    const key = `${urls}|${server.username ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(server)
  }
  return result
}

/**
 * Build the synchronous part of the ICE chain:
 * STUN -> optional TURN provider A (ExpressTURN) -> optional TURN provider B
 * (Metered/Open Relay) -> optional legacy JSON override.
 *
 * The browser tries these in order; it does not stop at the first provider.
 */
export function buildStaticIceServers(
  env: Partial<ImportMetaEnv> = import.meta.env,
): RTCIceServer[] {
  const servers: RTCIceServer[] = [...DEFAULT_STUN]

  const configuredStun = splitUrls(env.VITE_STUN_URLS)
  for (const url of configuredStun) servers.push({ urls: url })

  const turnA = makeServer(
    splitUrls(env.VITE_TURN_A_URLS),
    env.VITE_TURN_A_USERNAME,
    env.VITE_TURN_A_CREDENTIAL,
  )
  if (turnA) servers.push(turnA)

  const turnB = makeServer(
    splitUrls(env.VITE_TURN_B_URLS),
    env.VITE_TURN_B_USERNAME,
    env.VITE_TURN_B_CREDENTIAL,
  )
  if (turnB) servers.push(turnB)

  servers.push(...parseJsonServers(env.VITE_PEER_ICE_SERVERS))
  return dedupe(servers)
}

export interface LoadIceOptions {
  env?: Partial<ImportMetaEnv>
  fetchImpl?: typeof fetch
  timeoutMs?: number
  /** Tests and offline builds can skip the credentials request. */
  skipCredentials?: boolean
}

function normalizeFetched(value: unknown): RTCIceServer[] {
  if (Array.isArray(value)) return parseJsonServers(JSON.stringify(value))
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>
    if (Array.isArray(record.iceServers)) {
      return parseJsonServers(JSON.stringify(record.iceServers))
    }
  }
  return []
}

/**
 * Full ICE chain. The optional same-origin endpoint is tried first so a
 * Netlify Function can mint short-lived TURN credentials without exposing a
 * long-lived secret in the client bundle.
 */
export async function loadIceServers(
  options: LoadIceOptions = {},
): Promise<RTCIceServer[]> {
  const env = options.env ?? import.meta.env
  const staticServers = buildStaticIceServers(env)
  if (options.skipCredentials) return staticServers

  const endpoint =
    envValue(env.VITE_TURN_CREDENTIALS_URL) || '/api/turn-credentials'
  const fetchImpl =
    options.fetchImpl ??
    (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined)
  if (!fetchImpl) return staticServers

  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller
    ? setTimeout(() => controller.abort(), options.timeoutMs ?? 3000)
    : null

  try {
    const response = await fetchImpl(endpoint, {
      headers: { accept: 'application/json' },
      signal: controller?.signal,
    })
    if (!response.ok) return staticServers
    const fetched = normalizeFetched(await response.json())
    return dedupe([...fetched, ...staticServers])
  } catch {
    return staticServers
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

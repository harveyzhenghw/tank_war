/**
 * Development-only network condition simulator.
 *
 * Real mobile networks add delay, jitter and loss; local Wi-Fi in the same
 * room hides every netcode bug. Query parameters such as
 * `?lag=150&jitter=50&loss=5` make the send path behave like a worse link so
 * prediction, interpolation and reconnection can be observed honestly.
 *
 * The simulator only delays and drops application messages (`k: 'app'`).
 * Heartbeats and roster control messages stay reliable, otherwise the room
 * would "disconnect" because of an artificial drop before the game logic ever
 * runs. That is deliberate: this is a gameplay-path simulator, not a full
 * WebRTC fault injector.
 */
export interface NetworkConditions {
  /** One-way delay applied to every outgoing gameplay message. */
  lagMs: number
  /** Maximum random variation added to the delay, +/- this value. */
  jitterMs: number
  /** Percentage of outgoing gameplay messages to drop, 0-100. */
  lossPercent: number
}

const MAX_LAG_MS = 2000
const MAX_JITTER_MS = 1000

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function readNumber(
  params: URLSearchParams,
  key: string,
  max: number,
): number | null {
  const raw = params.get(key)
  if (raw === null || raw.trim() === '') return null
  const value = Number(raw)
  if (!Number.isFinite(value)) return null
  return clamp(Math.round(value), 0, max)
}

/**
 * Read the simulator from a query string. Returns `null` when no simulator
 * parameter is present, so production builds pay nothing.
 */
export function parseNetworkConditions(
  search: string = typeof window === 'undefined' ? '' : window.location.search,
): NetworkConditions | null {
  const params = new URLSearchParams(search)
  const lag = readNumber(params, 'lag', MAX_LAG_MS)
  const jitter = readNumber(params, 'jitter', MAX_JITTER_MS)
  const loss = readNumber(params, 'loss', 100)
  if (lag === null && jitter === null && loss === null) return null
  return {
    lagMs: lag ?? 0,
    jitterMs: jitter ?? 0,
    lossPercent: loss ?? 0,
  }
}

/** True when `?relay=1` asks the browser to use TURN for every candidate. */
export function relayOnlyFromSearch(
  search: string = typeof window === 'undefined' ? '' : window.location.search,
): boolean {
  const value = new URLSearchParams(search).get('relay')
  return value === '1' || value === 'true'
}

/** True when `?debug=1` (or `?debug`) asks for the net overlay. */
export function debugFromSearch(
  search: string = typeof window === 'undefined' ? '' : window.location.search,
): boolean {
  const value = new URLSearchParams(search).get('debug')
  return value === '1' || value === 'true' || value === ''
}

export function describeConditions(conditions: NetworkConditions): string {
  const parts: string[] = []
  if (conditions.lagMs > 0) parts.push(`${conditions.lagMs}ms lag`)
  if (conditions.jitterMs > 0) parts.push(`±${conditions.jitterMs}ms jitter`)
  if (conditions.lossPercent > 0) parts.push(`${conditions.lossPercent}% loss`)
  return parts.length > 0 ? parts.join(' · ') : 'simulator idle'
}

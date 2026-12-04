/**
 * Transport-agnostic networking types.
 *
 * Everything in `src/net/` talks to this interface. PeerJS is one
 * implementation; a Colyseus implementation can be dropped in later without
 * touching gameplay code.
 */

import type { NetworkConditions } from './simulate'

export type PlayerId = string
export type RoomCode = string

export interface PlayerInfo {
  id: PlayerId
  name: string
  isHost: boolean
  joinedAt: number
}

export type RoomPhase =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'closed'
  | 'error'

export type SignalingState = 'connecting' | 'connected' | 'lost' | 'closed'

export interface RoomStatus {
  phase: RoomPhase
  signaling: SignalingState
  /** Human-readable detail for the current phase. */
  message?: string
}

export interface RoomStats {
  startedAt: number
  bytesSent: number
  bytesReceived: number
  messagesSent: number
  messagesReceived: number
  /** Application messages dropped by the development simulator. */
  messagesDropped: number
  /** Host migration epoch; increases each time a new host takes over. */
  epoch: number
  rttMs: number | null
  peers: number
}

export interface RoomHandlers {
  onMessage?: (from: PlayerId, data: unknown) => void
  onJoin?: (player: PlayerInfo) => void
  onLeave?: (player: PlayerInfo) => void
  onRejoin?: (player: PlayerInfo) => void
  onDrop?: (player: PlayerInfo) => void
  onStatus?: (status: RoomStatus) => void
  onHostChanged?: (hostId: PlayerId) => void
}

export interface Room {
  readonly code: RoomCode
  readonly myId: PlayerId
  readonly isHost: boolean
  readonly hostId: PlayerId
  readonly players: readonly PlayerInfo[]
  readonly status: RoomStatus
  readonly stats: RoomStats

  /** Send an application message to one player. */
  send(to: PlayerId, data: unknown): void
  /** Alias for `send`, kept because the public API names both. */
  sendTo(to: PlayerId, data: unknown): void
  /** Send an application message to every other player. */
  broadcast(data: unknown, except?: PlayerId): void
  close(): void
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

export interface TransportFailure {
  type: string
  message: string
  /** A fatal failure cannot be retried on the same signaling server. */
  fatal: boolean
}

export interface TransportLink {
  readonly peerId: string
  readonly open: boolean
  send(data: unknown): void
  close(): void
  onOpen(handler: () => void): () => void
  onData(handler: (data: unknown) => void): () => void
  onClose(handler: () => void): () => void
  onError(handler: (error: unknown) => void): () => void
}

export type TransportEvent =
  | { type: 'open'; id: string }
  | { type: 'connection'; link: TransportLink }
  | { type: 'error'; error: TransportFailure }
  | { type: 'close' }
  | { type: 'disconnected' }
  | { type: 'reconnected'; id: string }
  | { type: 'fallback'; from: string; to: string }

export interface Transport {
  readonly id: string | null
  readonly open: boolean
  connect(peerId: string): TransportLink
  destroy(): void
  on(handler: (event: TransportEvent) => void): () => void
}

export interface SignalingConfig {
  label: string
  host?: string
  port?: number
  path?: string
  secure?: boolean
  key?: string
}

export interface TransportOptions {
  iceServers: RTCIceServer[]
  signaling: SignalingConfig[]
  debug?: number
  /** Force ICE to use TURN (`iceTransportPolicy: 'relay'`). */
  relayOnly?: boolean
}

export type TransportFactory = (
  id: string | null,
  options: TransportOptions,
) => Transport

export interface RoomOptions {
  /** Override the stable local player ID (tests only). */
  playerId?: PlayerId
  /** Display name shown in the roster. */
  name?: string
  /** Hard cap, 2-4 for tank games. */
  maxPlayers?: number
  /** Pre-built ICE servers; skips the credentials fetch. */
  iceServers?: RTCIceServer[]
  /** Signaling fallback chain; defaults to PeerJS Cloud then self-hosted. */
  signaling?: SignalingConfig[]
  /** Inject a transport for tests or a future Colyseus implementation. */
  transportFactory?: TransportFactory
  connectTimeoutMs?: number
  heartbeatIntervalMs?: number
  linkTimeoutMs?: number
  slotRetentionMs?: number
  reconnectDelayMs?: number
  maxReconnectAttempts?: number
  /** Enable host migration; defaults to VITE_HOST_MIGRATION === 'true'. */
  hostMigration?: boolean
  /** How long the successor waits for the old host before taking over. */
  takeoverWindowMs?: number
  /** Development-only lag/jitter/loss simulator; defaults to URL params. */
  conditions?: NetworkConditions | null
  /** Force TURN (`?relay=1`); defaults to the URL parameter. */
  relayOnly?: boolean
}

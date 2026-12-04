import type { PlayerId, PlayerInfo } from './types'
import { isPlayerId } from './ids'

export const NET_PROTOCOL_VERSION = 1

export type RejectReason = 'full' | 'version' | 'duplicate' | 'invalid'

export interface HelloEnvelope {
  k: 'hello'
  v: typeof NET_PROTOCOL_VERSION
  playerId: PlayerId
  name: string
}

export interface WelcomeEnvelope {
  k: 'welcome'
  v: typeof NET_PROTOCOL_VERSION
  you: PlayerId
  hostId: PlayerId
  epoch: number
  maxPlayers: number
  players: PlayerInfo[]
}

export interface RejectEnvelope {
  k: 'reject'
  v: typeof NET_PROTOCOL_VERSION
  reason: RejectReason
}

export interface JoinEnvelope {
  k: 'join'
  v: typeof NET_PROTOCOL_VERSION
  player: PlayerInfo
}

export interface LeaveEnvelope {
  k: 'leave'
  v: typeof NET_PROTOCOL_VERSION
  playerId: PlayerId
}

export interface RejoinEnvelope {
  k: 'rejoin'
  v: typeof NET_PROTOCOL_VERSION
  player: PlayerInfo
}

export interface DropEnvelope {
  k: 'drop'
  v: typeof NET_PROTOCOL_VERSION
  playerId: PlayerId
}

export interface HostEnvelope {
  k: 'host'
  v: typeof NET_PROTOCOL_VERSION
  hostId: PlayerId
  epoch: number
}

export interface AppEnvelope {
  k: 'app'
  v: typeof NET_PROTOCOL_VERSION
  from: PlayerId
  data: unknown
}

export interface PingEnvelope {
  k: 'ping'
  v: typeof NET_PROTOCOL_VERSION
  id: number
  sentAt: number
}

export interface PongEnvelope {
  k: 'pong'
  v: typeof NET_PROTOCOL_VERSION
  id: number
  sentAt: number
}

export type Envelope =
  | HelloEnvelope
  | WelcomeEnvelope
  | RejectEnvelope
  | JoinEnvelope
  | LeaveEnvelope
  | RejoinEnvelope
  | DropEnvelope
  | HostEnvelope
  | AppEnvelope
  | PingEnvelope
  | PongEnvelope

const MAX_MESSAGE_LENGTH = 64_000
const MAX_PLAYERS = 8

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const isInteger = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= min &&
  value <= max

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 24

function parsePlayerInfo(value: unknown): PlayerInfo | null {
  if (!isRecord(value)) return null
  if (
    !isPlayerId(value.id) ||
    !isName(value.name) ||
    typeof value.isHost !== 'boolean' ||
    !isInteger(value.joinedAt, 0, Number.MAX_SAFE_INTEGER)
  ) {
    return null
  }
  return {
    id: value.id,
    name: value.name,
    isHost: value.isHost,
    joinedAt: value.joinedAt,
  }
}

function parsePlayers(value: unknown): PlayerInfo[] | null {
  if (!Array.isArray(value) || value.length > MAX_PLAYERS) return null
  const players: PlayerInfo[] = []
  const seen = new Set<string>()
  for (const item of value) {
    const player = parsePlayerInfo(item)
    if (!player || seen.has(player.id)) return null
    seen.add(player.id)
    players.push(player)
  }
  return players
}

function isRejectReason(value: unknown): value is RejectReason {
  return (
    value === 'full' ||
    value === 'version' ||
    value === 'duplicate' ||
    value === 'invalid'
  )
}

/**
 * Validate an untrusted PeerJS payload. Application payloads (`k: 'app'`) are
 * passed through untouched; gameplay code is responsible for validating them.
 */
export function parseEnvelope(raw: unknown): Envelope | null {
  let payload: unknown = raw
  if (typeof raw === 'string') {
    if (raw.length > MAX_MESSAGE_LENGTH) return null
    try {
      payload = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!isRecord(payload)) return null
  if (payload.v !== NET_PROTOCOL_VERSION) return null

  switch (payload.k) {
    case 'hello':
      if (!isPlayerId(payload.playerId) || !isName(payload.name)) return null
      return {
        k: 'hello',
        v: NET_PROTOCOL_VERSION,
        playerId: payload.playerId,
        name: payload.name,
      }

    case 'welcome': {
      if (
        !isPlayerId(payload.you) ||
        !isPlayerId(payload.hostId) ||
        !isInteger(payload.epoch, 0, Number.MAX_SAFE_INTEGER) ||
        !isInteger(payload.maxPlayers, 2, MAX_PLAYERS)
      ) {
        return null
      }
      const players = parsePlayers(payload.players)
      if (!players) return null
      return {
        k: 'welcome',
        v: NET_PROTOCOL_VERSION,
        you: payload.you,
        hostId: payload.hostId,
        epoch: payload.epoch,
        maxPlayers: payload.maxPlayers,
        players,
      }
    }

    case 'reject':
      if (!isRejectReason(payload.reason)) return null
      return {
        k: 'reject',
        v: NET_PROTOCOL_VERSION,
        reason: payload.reason,
      }

    case 'join': {
      const player = parsePlayerInfo(payload.player)
      if (!player) return null
      return { k: 'join', v: NET_PROTOCOL_VERSION, player }
    }

    case 'leave':
      if (!isPlayerId(payload.playerId)) return null
      return {
        k: 'leave',
        v: NET_PROTOCOL_VERSION,
        playerId: payload.playerId,
      }

    case 'rejoin': {
      const player = parsePlayerInfo(payload.player)
      if (!player) return null
      return { k: 'rejoin', v: NET_PROTOCOL_VERSION, player }
    }

    case 'drop':
      if (!isPlayerId(payload.playerId)) return null
      return {
        k: 'drop',
        v: NET_PROTOCOL_VERSION,
        playerId: payload.playerId,
      }

    case 'host':
      if (!isPlayerId(payload.hostId)) return null
      if (!isInteger(payload.epoch, 0, Number.MAX_SAFE_INTEGER)) return null
      return {
        k: 'host',
        v: NET_PROTOCOL_VERSION,
        hostId: payload.hostId,
        epoch: payload.epoch,
      }

    case 'app':
      if (!isPlayerId(payload.from)) return null
      return {
        k: 'app',
        v: NET_PROTOCOL_VERSION,
        from: payload.from,
        data: payload.data,
      }

    case 'ping':
      if (
        !isInteger(payload.id, 0, Number.MAX_SAFE_INTEGER) ||
        !isFiniteNumber(payload.sentAt)
      ) {
        return null
      }
      return {
        k: 'ping',
        v: NET_PROTOCOL_VERSION,
        id: payload.id,
        sentAt: payload.sentAt,
      }

    case 'pong':
      if (
        !isInteger(payload.id, 0, Number.MAX_SAFE_INTEGER) ||
        !isFiniteNumber(payload.sentAt)
      ) {
        return null
      }
      return {
        k: 'pong',
        v: NET_PROTOCOL_VERSION,
        id: payload.id,
        sentAt: payload.sentAt,
      }

    default:
      return null
  }
}

/** Approximate wire size used for the bytes/s statistic. */
export function envelopeSize(envelope: Envelope): number {
  try {
    return JSON.stringify(envelope).length
  } catch {
    return 0
  }
}

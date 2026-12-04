import { clamp } from '../engine/math'
import type { SteerMode } from '../engine/types'
import type { PlayerId } from '../net/types'
import type {
  BulletState,
  MatchPhase,
  MatchPlayer,
  PlayerInput,
  PlayerSlot,
  TankState,
} from '../sim/arena'
import { MAX_PLAYERS } from '../sim/arena'
import { ARENA_HEIGHT, ARENA_WIDTH } from '../sim/map'

export const PROTOCOL_VERSION = 3

export interface StartMessage {
  t: 'start'
  v: typeof PROTOCOL_VERSION
  players: MatchPlayer[]
  wins?: Record<PlayerId, number>
}

export interface InputMessage extends PlayerInput {
  t: 'input'
  v: typeof PROTOCOL_VERSION
}

export interface SnapshotMessage {
  t: 'snap'
  v: typeof PROTOCOL_VERSION
  tick: number
  /** Highest input sequence the host has processed, per player. */
  ack: Record<PlayerId, number>
  phase: MatchPhase
  countdown: number
  winner: PlayerId | null
  matchWinner: PlayerId | null
  players: PlayerSlot[]
  bullets: BulletState[]
}

export interface RematchMessage {
  t: 'rematch'
  v: typeof PROTOCOL_VERSION
}

/** Host returns everyone to the lobby without closing the room. */
export interface LobbyMessage {
  t: 'lobby'
  v: typeof PROTOCOL_VERSION
}

/** Host went to the background; clients freeze instead of dead-reckoning. */
export interface PauseMessage {
  t: 'pause'
  v: typeof PROTOCOL_VERSION
}

export interface ResumeMessage {
  t: 'resume'
  v: typeof PROTOCOL_VERSION
}

/**
 * Wire form of a snapshot. Player and bullet objects are flattened to arrays so
 * the repeated key names disappear from the ~20 Hz stream. The parser expands
 * both this and the object form, which keeps tests and debugging readable.
 */
export interface CompactSnapshot {
  t: 'snap'
  v: typeof PROTOCOL_VERSION
  tick: number
  ack: Record<PlayerId, number>
  phase: MatchPhase
  countdown: number
  winner: PlayerId | null
  matchWinner: PlayerId | null
  /** [id, name, color, wins, x, y, vx, vy, hull, turret, hp, alive, cooldown, muzzle, hitFlash] */
  p: Array<
    [
      PlayerId,
      string,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      boolean,
      number,
      number,
      number,
    ]
  >
  /** [id, owner, x, y, vx, vy, life] */
  b: Array<[string, PlayerId, number, number, number, number, number]>
}

export type NetMessage =
  | StartMessage
  | InputMessage
  | SnapshotMessage
  | RematchMessage
  | LobbyMessage
  | PauseMessage
  | ResumeMessage

export function createStartMessage(
  players: MatchPlayer[],
  wins?: Record<PlayerId, number>,
): StartMessage {
  return {
    t: 'start',
    v: PROTOCOL_VERSION,
    players: players.map((player) => ({ ...player })),
    wins: wins ? { ...wins } : undefined,
  }
}

export function serializeSnapshot(
  state: {
    tick: number
    phase: MatchPhase
    countdown: number
    winner: PlayerId | null
    matchWinner: PlayerId | null
    order: PlayerId[]
    players: Record<PlayerId, PlayerSlot>
    bullets: BulletState[]
  },
  ack: Record<PlayerId, number>,
): SnapshotMessage {
  return {
    t: 'snap',
    v: PROTOCOL_VERSION,
    tick: state.tick,
    ack: { ...ack },
    phase: state.phase,
    countdown: state.countdown,
    winner: state.winner,
    matchWinner: state.matchWinner,
    players: state.order
      .map((id) => state.players[id])
      .filter((slot): slot is PlayerSlot => Boolean(slot))
      .map((slot) => ({ ...slot, tank: { ...slot.tank } })),
    bullets: state.bullets.map((bullet) => ({ ...bullet })),
  }
}

/** Compact snapshot for the wire; `parseNetMessage` expands it back. */
export function serializeSnapshotCompact(
  state: {
    tick: number
    phase: MatchPhase
    countdown: number
    winner: PlayerId | null
    matchWinner: PlayerId | null
    order: PlayerId[]
    players: Record<PlayerId, PlayerSlot>
    bullets: BulletState[]
  },
  ack: Record<PlayerId, number>,
): CompactSnapshot {
  return {
    t: 'snap',
    v: PROTOCOL_VERSION,
    tick: state.tick,
    ack: { ...ack },
    phase: state.phase,
    countdown: state.countdown,
    winner: state.winner,
    matchWinner: state.matchWinner,
    p: state.order
      .map((id) => state.players[id])
      .filter((slot): slot is PlayerSlot => Boolean(slot))
      .map((slot) => [
        slot.id,
        slot.name,
        slot.color,
        slot.wins,
        slot.tank.x,
        slot.tank.y,
        slot.tank.vx,
        slot.tank.vy,
        slot.tank.hullAngle,
        slot.tank.turretAngle,
        slot.tank.hp,
        slot.tank.alive,
        slot.tank.cooldown,
        slot.tank.muzzle,
        slot.tank.hitFlash,
      ]),
    b: state.bullets.map((bullet) => [
      bullet.id,
      bullet.owner,
      bullet.x,
      bullet.y,
      bullet.vx,
      bullet.vy,
      bullet.life,
    ]),
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isPhase = (value: unknown): value is MatchPhase =>
  value === 'countdown' ||
  value === 'playing' ||
  value === 'roundOver' ||
  value === 'matchOver'

const isSteerMode = (value: unknown): value is SteerMode =>
  value === 'assisted' || value === 'tank'

const isBool = (value: unknown): value is boolean => typeof value === 'boolean'

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const inRange = (value: unknown, min: number, max: number): value is number =>
  finite(value) && value >= min && value <= max

const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max

const angle = (value: unknown): value is number =>
  finite(value) && value >= -Math.PI * 8 && value <= Math.PI * 8

const isPlayerId = (value: unknown): value is PlayerId =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/.test(value)

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 24

function parseTank(value: unknown): TankState | null {
  if (!isRecord(value)) return null
  if (
    !inRange(value.x, -20, ARENA_WIDTH + 20) ||
    !inRange(value.y, -20, ARENA_HEIGHT + 20) ||
    !inRange(value.vx, -2000, 2000) ||
    !inRange(value.vy, -2000, 2000) ||
    !angle(value.hullAngle) ||
    !angle(value.turretAngle) ||
    !inRange(value.hp, 0, 1000) ||
    !isBool(value.alive) ||
    !inRange(value.cooldown, 0, 10) ||
    !inRange(value.muzzle, 0, 1) ||
    !inRange(value.hitFlash, 0, 1)
  ) {
    return null
  }
  return {
    x: value.x,
    y: value.y,
    vx: value.vx,
    vy: value.vy,
    hullAngle: value.hullAngle,
    turretAngle: value.turretAngle,
    hp: value.hp,
    alive: value.alive,
    cooldown: value.cooldown,
    muzzle: value.muzzle,
    hitFlash: value.hitFlash,
  }
}

function parseSlot(value: unknown): PlayerSlot | null {
  if (!isRecord(value)) return null
  if (
    !isPlayerId(value.id) ||
    !isName(value.name) ||
    !integer(value.color, 0, 7) ||
    !integer(value.wins, 0, 9999)
  ) {
    return null
  }
  const tank = parseTank(value.tank)
  if (!tank) return null
  return {
    id: value.id,
    name: value.name,
    color: value.color,
    wins: value.wins,
    tank,
  }
}

function parseBullet(value: unknown): BulletState | null {
  if (!isRecord(value)) return null
  if (
    typeof value.id !== 'string' ||
    value.id.length < 1 ||
    value.id.length > 64 ||
    !isPlayerId(value.owner) ||
    !inRange(value.x, -50, ARENA_WIDTH + 50) ||
    !inRange(value.y, -50, ARENA_HEIGHT + 50) ||
    !inRange(value.vx, -2000, 2000) ||
    !inRange(value.vy, -2000, 2000) ||
    !inRange(value.life, 0, 10)
  ) {
    return null
  }
  return {
    id: value.id,
    owner: value.owner,
    x: value.x,
    y: value.y,
    vx: value.vx,
    vy: value.vy,
    life: value.life,
  }
}

function parseAck(value: unknown): Record<PlayerId, number> | null {
  if (!isRecord(value)) return null
  const entries = Object.entries(value)
  if (entries.length > 8) return null
  const ack: Record<PlayerId, number> = {}
  for (const [id, seq] of entries) {
    if (!isPlayerId(id) || !integer(seq, 0, Number.MAX_SAFE_INTEGER)) return null
    ack[id] = seq
  }
  return ack
}

function parsePlayers(value: unknown, min: number): PlayerSlot[] | null {
  if (!Array.isArray(value) || value.length < min || value.length > MAX_PLAYERS) {
    return null
  }
  const players: PlayerSlot[] = []
  const seen = new Set<PlayerId>()
  for (const item of value) {
    const slot = parseSlot(item)
    if (!slot || seen.has(slot.id)) return null
    seen.add(slot.id)
    players.push(slot)
  }
  return players
}

/**
 * Expand the compact array form into the object form so both wire shapes share
 * one validation path. Returns null if the compact arrays are malformed.
 */
function expandCompact(
  msg: Record<string, unknown>,
): Record<string, unknown> | null {
  if (!Array.isArray(msg.p) && !Array.isArray(msg.b)) return msg
  if (!Array.isArray(msg.p) || !Array.isArray(msg.b)) return null

  const players: unknown[] = []
  for (const row of msg.p) {
    if (!Array.isArray(row) || row.length !== 15) return null
    const [
      id,
      name,
      color,
      wins,
      x,
      y,
      vx,
      vy,
      hullAngle,
      turretAngle,
      hp,
      alive,
      cooldown,
      muzzle,
      hitFlash,
    ] = row
    players.push({
      id,
      name,
      color,
      wins,
      tank: {
        x,
        y,
        vx,
        vy,
        hullAngle,
        turretAngle,
        hp,
        alive,
        cooldown,
        muzzle,
        hitFlash,
      },
    })
  }

  const bullets: unknown[] = []
  for (const row of msg.b) {
    if (!Array.isArray(row) || row.length !== 7) return null
    const [id, owner, x, y, vx, vy, life] = row
    bullets.push({ id, owner, x, y, vx, vy, life })
  }

  return { ...msg, players, bullets }
}

function parseSnapshot(input: Record<string, unknown>): SnapshotMessage | null {
  const msg = expandCompact(input)
  if (!msg) return null
  if (
    !integer(msg.tick, 0, Number.MAX_SAFE_INTEGER) ||
    !isPhase(msg.phase) ||
    !inRange(msg.countdown, 0, 10) ||
    !(msg.winner === null || isPlayerId(msg.winner)) ||
    !(msg.matchWinner === null || isPlayerId(msg.matchWinner))
  ) {
    return null
  }
  const ack = parseAck(msg.ack)
  const players = parsePlayers(msg.players, 1)
  if (!ack || !players) return null
  const ids = new Set(players.map((player) => player.id))
  if (msg.winner !== null && !ids.has(msg.winner)) return null
  if (msg.matchWinner !== null && !ids.has(msg.matchWinner)) return null

  if (!Array.isArray(msg.bullets) || msg.bullets.length > 96) return null
  const bullets: BulletState[] = []
  for (const item of msg.bullets) {
    const bullet = parseBullet(item)
    if (!bullet || !ids.has(bullet.owner)) return null
    bullets.push(bullet)
  }

  return {
    t: 'snap',
    v: PROTOCOL_VERSION,
    tick: msg.tick,
    ack,
    phase: msg.phase,
    countdown: msg.countdown,
    winner: msg.winner,
    matchWinner: msg.matchWinner,
    players,
    bullets,
  }
}

function parseInput(msg: Record<string, unknown>): InputMessage | null {
  if (
    !integer(msg.seq, 0, Number.MAX_SAFE_INTEGER) ||
    !finite(msg.moveX) ||
    !finite(msg.moveY) ||
    !isBool(msg.fire) ||
    !finite(msg.aimX) ||
    !finite(msg.aimY) ||
    !isSteerMode(msg.steerMode) ||
    !finite(msg.turretTurn)
  ) {
    return null
  }
  return {
    t: 'input',
    v: PROTOCOL_VERSION,
    seq: msg.seq,
    moveX: clamp(msg.moveX, -1, 1),
    moveY: clamp(msg.moveY, -1, 1),
    fire: msg.fire,
    aimX: clamp(msg.aimX, -10000, 10000),
    aimY: clamp(msg.aimY, -10000, 10000),
    steerMode: msg.steerMode,
    turretTurn: clamp(msg.turretTurn, -1, 1),
  }
}

function parseStart(msg: Record<string, unknown>): StartMessage | null {
  if (!Array.isArray(msg.players) || msg.players.length < 2 || msg.players.length > MAX_PLAYERS) {
    return null
  }
  const players: MatchPlayer[] = []
  const seen = new Set<PlayerId>()
  for (const item of msg.players) {
    if (!isRecord(item) || !isPlayerId(item.id) || !isName(item.name)) return null
    if (seen.has(item.id)) return null
    seen.add(item.id)
    players.push({ id: item.id, name: item.name })
  }
  let wins: Record<PlayerId, number> | undefined
  if (msg.wins !== undefined) {
    if (!isRecord(msg.wins)) return null
    wins = {}
    for (const [id, value] of Object.entries(msg.wins)) {
      if (!isPlayerId(id) || !integer(value, 0, 9999)) return null
      wins[id] = value
    }
  }
  return { t: 'start', v: PROTOCOL_VERSION, players, wins }
}

/** Parse and validate an untrusted application payload. */
export function parseNetMessage(raw: unknown): NetMessage | null {
  let payload: unknown = raw
  if (typeof raw === 'string') {
    if (raw.length > 64_000) return null
    try {
      payload = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!isRecord(payload)) return null
  if (payload.v !== PROTOCOL_VERSION) return null

  switch (payload.t) {
    case 'start':
      return parseStart(payload)
    case 'input':
      return parseInput(payload)
    case 'snap':
      return parseSnapshot(payload)
    case 'rematch':
      return { t: 'rematch', v: PROTOCOL_VERSION }
    case 'lobby':
      return { t: 'lobby', v: PROTOCOL_VERSION }
    case 'pause':
      return { t: 'pause', v: PROTOCOL_VERSION }
    case 'resume':
      return { t: 'resume', v: PROTOCOL_VERSION }
    default:
      return null
  }
}

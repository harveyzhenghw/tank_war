import { clamp } from '../engine/math'
import type {
  PickupKind,
  SkinId,
  SfxName,
  SteerMode,
  Tank,
  WeaponId,
} from '../engine/types'
import { WEAPON_ORDER } from '../data/weapons'
import type { PlayerId } from '../net/types'
import { normalizeOnlineConfig, type OnlineConfig } from './config'
import type { OnlineMatch, OnlinePlayer } from './worldSim'
import { ONLINE_MAX_HUMANS } from './worldSim'

export const PROTOCOL_VERSION = 6

const WEAPON_IDS = new Set<string>(WEAPON_ORDER)
const PICKUP_IDS = new Set<string>(['health', 'armor', 'damage', 'speed', 'ammo', 'shield'])
const SKIN_IDS = new Set<string>([
  'field',
  'desert',
  'arctic',
  'urban',
  'crimson',
  'void',
  'toxic',
  'gold',
])

export interface StartMessage {
  t: 'start'
  v: typeof PROTOCOL_VERSION
  players: OnlinePlayer[]
  config: OnlineConfig
  seed: number
}

export interface InputMessage {
  t: 'input'
  v: typeof PROTOCOL_VERSION
  /** Changes when the sender restarts its input stream after a reconnect. */
  session: number
  seq: number
  moveX: number
  moveY: number
  fire: boolean
  aimX: number
  aimY: number
  steerMode: SteerMode
  turretTurn: number
  overdrive: boolean
  cycle: number
  selectWeapon: WeaponId | null
}

export interface NetTank {
  id: number
  playerIndex: number | null
  isBot: boolean
  name: string
  team: number
  x: number
  y: number
  vx: number
  vy: number
  hullAngle: number
  turretAngle: number
  hp: number
  maxHp: number
  alive: boolean
  weapon: WeaponId
  weapons: WeaponId[]
  /** -1 means unlimited ammo. */
  ammo: Record<WeaponId, number>
  color: string
  skin: SkinId | null
  cooldown: number
  recoil: number
  hitFlash: number
  spawnProtection: number
  shield: number
  overdriveCooldown: number
  kills: number
  deaths: number
  respawnAt: number | null
  radius: number
  trackPhase: number
  damageBoost: number
  speedBoost: number
  armorBoost: number
}

export interface NetProjectile {
  id: number
  ownerId: number
  team: number
  weapon: WeaponId
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  color: string
}

export interface NetPickup {
  id: number
  kind: PickupKind
  x: number
  y: number
  bob: number
  life: number
  alive: boolean
}

export interface NetObstacle {
  id: number
  /** -1 means indestructible. */
  hp: number
  alive: boolean
}

export interface SnapshotMessage {
  t: 'snap'
  v: typeof PROTOCOL_VERSION
  tick: number
  ack: Record<PlayerId, number>
  time: number
  countdown: number
  message: string
  messageTimer: number
  finished: boolean
  winnerName: string
  winnerPlayerId: PlayerId | null
  winnerTeam: number | null
  round: number
  rounds: number
  roundWins: number[]
  roundDelay: number
  sfx: SfxName[]
  tanks: NetTank[]
  projectiles: NetProjectile[]
  pickups: NetPickup[]
  obstacles: NetObstacle[]
}

export interface RematchMessage {
  t: 'rematch'
  v: typeof PROTOCOL_VERSION
}

export interface LobbyMessage {
  t: 'lobby'
  v: typeof PROTOCOL_VERSION
}

export interface PauseMessage {
  t: 'pause'
  v: typeof PROTOCOL_VERSION
}

export interface ResumeMessage {
  t: 'resume'
  v: typeof PROTOCOL_VERSION
}

/** Compact wire snapshot. `parseNetMessage` expands it to `SnapshotMessage`. */
export interface CompactSnapshot {
  t: 'snap'
  v: typeof PROTOCOL_VERSION
  tick: number
  ack: Record<PlayerId, number>
  time: number
  countdown: number
  message: string
  messageTimer: number
  finished: boolean
  winnerName: string
  winnerPlayerId: PlayerId | null
  winnerTeam: number | null
  round: number
  rounds: number
  roundWins: number[]
  roundDelay: number
  sfx: SfxName[]
  /** Tank tuples; see `serializeSnapshotCompact`. */
  k: unknown[][]
  /** [id, ownerId, team, weapon, x, y, vx, vy, radius, color] */
  p: unknown[][]
  /** [id, kind, x, y, bob, life, alive] */
  u: unknown[][]
  /** Flat triples [id, hp, alive] */
  o: number[]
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
  players: OnlinePlayer[],
  config: OnlineConfig,
  seed: number,
): StartMessage {
  return {
    t: 'start',
    v: PROTOCOL_VERSION,
    players: players.map((player) => ({ ...player })),
    config: { ...config },
    seed,
  }
}

function encodeAmmo(tank: Tank): number[] {
  return WEAPON_ORDER.map((id) => {
    const value = tank.ammo[id]
    return Number.isFinite(value) ? value : -1
  })
}

function encodeTank(tank: Tank): unknown[] {
  return [
    tank.id,
    tank.playerIndex ?? -1,
    tank.name,
    Math.round(tank.x * 10) / 10,
    Math.round(tank.y * 10) / 10,
    Math.round(tank.vx * 10) / 10,
    Math.round(tank.vy * 10) / 10,
    Math.round(tank.hullAngle * 1000) / 1000,
    Math.round(tank.turretAngle * 1000) / 1000,
    Math.round(tank.hp * 10) / 10,
    tank.maxHp,
    tank.alive ? 1 : 0,
    tank.weapon,
    tank.weapons,
    encodeAmmo(tank),
    tank.color,
    tank.skin,
    tank.team,
    Math.round(tank.cooldown * 100) / 100,
    Math.round(tank.recoil * 10) / 10,
    Math.round(tank.hitFlash * 100) / 100,
    Math.round(tank.spawnProtection * 100) / 100,
    Math.round(tank.shield * 100) / 100,
    Math.round(tank.overdriveCooldown * 100) / 100,
    tank.kills,
    tank.deaths,
    tank.respawnAt === null ? -1 : Math.round(tank.respawnAt * 100) / 100,
    tank.radius,
    Math.round(tank.trackPhase * 100) / 100,
    Math.round(tank.damageBoost * 10) / 10,
    Math.round(tank.speedBoost * 10) / 10,
    Math.round(tank.armorBoost * 10) / 10,
    tank.isBot ? 1 : 0,
  ]
}

function decodeTank(row: unknown[]): NetTank {
  const ammo = {} as Record<WeaponId, number>
  const encodedAmmo = row[14] as number[]
  WEAPON_ORDER.forEach((id, index) => {
    ammo[id] = encodedAmmo[index] ?? 0
  })
  const respawnAt = row[26] as number
  return {
    id: row[0] as number,
    playerIndex: (row[1] as number) < 0 ? null : (row[1] as number),
    isBot: row[32] === 1,
    name: row[2] as string,
    x: row[3] as number,
    y: row[4] as number,
    vx: row[5] as number,
    vy: row[6] as number,
    hullAngle: row[7] as number,
    turretAngle: row[8] as number,
    hp: row[9] as number,
    maxHp: row[10] as number,
    alive: row[11] === 1,
    weapon: row[12] as WeaponId,
    weapons: (row[13] as WeaponId[]).slice(),
    ammo,
    color: row[15] as string,
    skin: row[16] as SkinId | null,
    team: row[17] as number,
    cooldown: row[18] as number,
    recoil: row[19] as number,
    hitFlash: row[20] as number,
    spawnProtection: row[21] as number,
    shield: row[22] as number,
    overdriveCooldown: row[23] as number,
    kills: row[24] as number,
    deaths: row[25] as number,
    respawnAt: respawnAt < 0 ? null : respawnAt,
    radius: row[27] as number,
    trackPhase: row[28] as number,
    damageBoost: row[29] as number,
    speedBoost: row[30] as number,
    armorBoost: row[31] as number,
  }
}

export function serializeSnapshot(
  match: OnlineMatch,
  ack: Record<PlayerId, number>,
): SnapshotMessage {
  const w = match.world
  return {
    t: 'snap',
    v: PROTOCOL_VERSION,
    tick: match.tick,
    ack: { ...ack },
    time: Math.round(w.time * 100) / 100,
    countdown: Math.round(w.countdown * 100) / 100,
    message: w.message,
    messageTimer: Math.round(w.messageTimer * 100) / 100,
    finished: match.finished,
    winnerName: match.winnerName,
    winnerPlayerId: match.winnerPlayerId,
    winnerTeam: match.winnerTeam,
    round: match.round,
    rounds: match.config.rounds,
    roundWins: match.roundWins.slice(),
    roundDelay: Math.round(match.roundDelay * 100) / 100,
    sfx: match.sfx.slice(),
    tanks: w.tanks.map((tank) => decodeTank(encodeTank(tank))),
    projectiles: w.projectiles.map((p) => ({
      id: p.id,
      ownerId: p.ownerId,
      team: p.team,
      weapon: p.weapon,
      x: Math.round(p.x * 10) / 10,
      y: Math.round(p.y * 10) / 10,
      vx: Math.round(p.vx * 10) / 10,
      vy: Math.round(p.vy * 10) / 10,
      radius: p.radius,
      color: p.color,
    })),
    pickups: w.pickups.map((p) => ({
      id: p.id,
      kind: p.kind,
      x: Math.round(p.x * 10) / 10,
      y: Math.round(p.y * 10) / 10,
      bob: Math.round(p.bob * 100) / 100,
      life: Math.round(p.life * 10) / 10,
      alive: p.alive,
    })),
    obstacles: w.obstacles.map((o) => ({
      id: o.id,
      hp: Number.isFinite(o.hp) ? Math.round(o.hp * 10) / 10 : -1,
      alive: o.alive,
    })),
  }
}

export function serializeSnapshotCompact(
  match: OnlineMatch,
  ack: Record<PlayerId, number>,
): CompactSnapshot {
  const w = match.world
  const obstacles: number[] = []
  for (const o of w.obstacles) {
    obstacles.push(
      o.id,
      Number.isFinite(o.hp) ? Math.round(o.hp * 10) / 10 : -1,
      o.alive ? 1 : 0,
    )
  }
  return {
    t: 'snap',
    v: PROTOCOL_VERSION,
    tick: match.tick,
    ack: { ...ack },
    time: Math.round(w.time * 100) / 100,
    countdown: Math.round(w.countdown * 100) / 100,
    message: w.message,
    messageTimer: Math.round(w.messageTimer * 100) / 100,
    finished: match.finished,
    winnerName: match.winnerName,
    winnerPlayerId: match.winnerPlayerId,
    winnerTeam: match.winnerTeam,
    round: match.round,
    rounds: match.config.rounds,
    roundWins: match.roundWins.slice(),
    roundDelay: Math.round(match.roundDelay * 100) / 100,
    sfx: match.sfx.slice(),
    k: w.tanks.map(encodeTank),
    p: w.projectiles.map((p) => [
      p.id,
      p.ownerId,
      p.team,
      p.weapon,
      Math.round(p.x * 10) / 10,
      Math.round(p.y * 10) / 10,
      Math.round(p.vx * 10) / 10,
      Math.round(p.vy * 10) / 10,
      p.radius,
      p.color,
    ]),
    u: w.pickups.map((p) => [
      p.id,
      p.kind,
      Math.round(p.x * 10) / 10,
      Math.round(p.y * 10) / 10,
      Math.round(p.bob * 100) / 100,
      Math.round(p.life * 10) / 10,
      p.alive ? 1 : 0,
    ]),
    o: obstacles,
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const inRange = (value: unknown, min: number, max: number): value is number =>
  finite(value) && value >= min && value <= max

const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max

const isBool = (value: unknown): value is boolean => typeof value === 'boolean'

const isPlayerId = (value: unknown): value is PlayerId =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/.test(value)

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 24

const isWeapon = (value: unknown): value is WeaponId =>
  typeof value === 'string' && WEAPON_IDS.has(value)

const isSteer = (value: unknown): value is SteerMode =>
  value === 'assisted' || value === 'tank'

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

function parseRoundWins(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length > 8) return null
  const wins: number[] = []
  for (const item of value) {
    if (!integer(item, 0, 5)) return null
    wins.push(item)
  }
  return wins
}

function parseTankRow(row: unknown): NetTank | null {
  if (!Array.isArray(row) || row.length !== 33) return null
  if (!integer(row[0], 0, 100000)) return null
  if (!integer(row[1], -1, 8)) return null
  if (!isName(row[2])) return null
  for (let i = 3; i <= 10; i++) {
    if (!finite(row[i])) return null
  }
  if (row[11] !== 0 && row[11] !== 1) return null
  if (!isWeapon(row[12])) return null
  if (!Array.isArray(row[13]) || row[13].length > 12 || !row[13].every(isWeapon)) return null
  if (!Array.isArray(row[14]) || row[14].length !== WEAPON_ORDER.length) return null
  if (!row[14].every((n) => finite(n) && n >= -1 && n <= 1_000_000)) return null
  if (typeof row[15] !== 'string' || row[15].length > 32) return null
  if (!(row[16] === null || (typeof row[16] === 'string' && SKIN_IDS.has(row[16])))) {
    return null
  }
  if (!integer(row[17], 0, 1000)) return null
  for (let i = 18; i <= 25; i++) {
    if (!finite(row[i])) return null
  }
  if (!finite(row[26]) || (row[26] as number) < -1) return null
  for (let i = 27; i <= 31; i++) {
    if (!finite(row[i])) return null
  }
  if (row[32] !== 0 && row[32] !== 1) return null
  return decodeTank(row)
}

function parseNetTank(value: unknown): NetTank | null {
  if (!isRecord(value)) return null
  const weapons = value.weapons
  if (!Array.isArray(weapons) || !weapons.every(isWeapon)) return null
  if (!isRecord(value.ammo)) return null
  const ammo = {} as Record<WeaponId, number>
  for (const id of WEAPON_ORDER) {
    const amount = value.ammo[id]
    if (!finite(amount) || amount < -1) return null
    ammo[id] = amount
  }
  if (
    !integer(value.id, 0, 100000) ||
    !(value.playerIndex === null || integer(value.playerIndex, 0, 8)) ||
    !isBool(value.isBot) ||
    !isName(value.name) ||
    !integer(value.team, 0, 1000) ||
    !finite(value.x) ||
    !finite(value.y) ||
    !finite(value.vx) ||
    !finite(value.vy) ||
    !finite(value.hullAngle) ||
    !finite(value.turretAngle) ||
    !finite(value.hp) ||
    !finite(value.maxHp) ||
    !isBool(value.alive) ||
    !isWeapon(value.weapon) ||
    typeof value.color !== 'string' ||
    value.color.length > 32 ||
    !(value.skin === null || (typeof value.skin === 'string' && SKIN_IDS.has(value.skin)))
  ) {
    return null
  }
  const numbers = [
    'cooldown',
    'recoil',
    'hitFlash',
    'spawnProtection',
    'shield',
    'overdriveCooldown',
    'kills',
    'deaths',
    'radius',
    'trackPhase',
    'damageBoost',
    'speedBoost',
    'armorBoost',
  ] as const
  for (const key of numbers) {
    if (!finite(value[key])) return null
  }
  if (!(value.respawnAt === null || finite(value.respawnAt))) return null
  // Every field above is validated; copy the typed shape.
  const t = value as Record<string, any>
  return {
    id: t.id,
    playerIndex: t.playerIndex,
    isBot: t.isBot,
    name: t.name,
    team: t.team,
    x: t.x,
    y: t.y,
    vx: t.vx,
    vy: t.vy,
    hullAngle: t.hullAngle,
    turretAngle: t.turretAngle,
    hp: t.hp,
    maxHp: t.maxHp,
    alive: t.alive,
    weapon: t.weapon,
    weapons: weapons.slice() as WeaponId[],
    ammo,
    color: t.color,
    skin: t.skin as SkinId | null,
    cooldown: t.cooldown,
    recoil: t.recoil,
    hitFlash: t.hitFlash,
    spawnProtection: t.spawnProtection,
    shield: t.shield,
    overdriveCooldown: t.overdriveCooldown,
    kills: t.kills,
    deaths: t.deaths,
    respawnAt: t.respawnAt,
    radius: t.radius,
    trackPhase: t.trackPhase,
    damageBoost: t.damageBoost,
    speedBoost: t.speedBoost,
    armorBoost: t.armorBoost,
  }
}

function parseNetProjectile(value: unknown): NetProjectile | null {
  if (!isRecord(value)) return null
  if (
    !integer(value.id, 0, 100000) ||
    !integer(value.ownerId, 0, 100000) ||
    !integer(value.team, 0, 1000) ||
    !isWeapon(value.weapon) ||
    !finite(value.x) ||
    !finite(value.y) ||
    !finite(value.vx) ||
    !finite(value.vy) ||
    !finite(value.radius) ||
    typeof value.color !== 'string' ||
    value.color.length > 32
  ) {
    return null
  }
  return {
    id: value.id,
    ownerId: value.ownerId,
    team: value.team,
    weapon: value.weapon,
    x: value.x,
    y: value.y,
    vx: value.vx,
    vy: value.vy,
    radius: value.radius,
    color: value.color,
  }
}

function parseNetPickup(value: unknown): NetPickup | null {
  if (!isRecord(value)) return null
  if (
    !integer(value.id, 0, 100000) ||
    typeof value.kind !== 'string' ||
    !PICKUP_IDS.has(value.kind) ||
    !finite(value.x) ||
    !finite(value.y) ||
    !finite(value.bob) ||
    !finite(value.life) ||
    !isBool(value.alive)
  ) {
    return null
  }
  return {
    id: value.id,
    kind: value.kind as PickupKind,
    x: value.x,
    y: value.y,
    bob: value.bob,
    life: value.life,
    alive: value.alive,
  }
}

function parseNetObstacle(value: unknown): NetObstacle | null {
  if (!isRecord(value)) return null
  if (!integer(value.id, 0, 100000) || !finite(value.hp) || !isBool(value.alive)) {
    return null
  }
  return { id: value.id, hp: value.hp, alive: value.alive }
}

function parseSfx(value: unknown): SfxName[] | null {
  if (!Array.isArray(value) || value.length > 32) return null
  const names: SfxName[] = []
  for (const item of value) {
    if (typeof item !== 'string' || item.length > 24) return null
    names.push(item as SfxName)
  }
  return names
}

function expandCompact(
  msg: Record<string, unknown>,
): Record<string, unknown> | null {
  if (!Array.isArray(msg.k) && !Array.isArray(msg.p)) return msg
  if (!Array.isArray(msg.k) || !Array.isArray(msg.p) || !Array.isArray(msg.u)) {
    return null
  }
  if (!Array.isArray(msg.o) || msg.o.length % 3 !== 0) return null
  const tanks: unknown[] = []
  for (const row of msg.k) {
    const tank = parseTankRow(row)
    if (!tank) return null
    tanks.push(tank)
  }
  const projectiles: unknown[] = []
  for (const row of msg.p) {
    if (!Array.isArray(row) || row.length !== 10) return null
    projectiles.push({
      id: row[0],
      ownerId: row[1],
      team: row[2],
      weapon: row[3],
      x: row[4],
      y: row[5],
      vx: row[6],
      vy: row[7],
      radius: row[8],
      color: row[9],
    })
  }
  const pickups: unknown[] = []
  for (const row of msg.u) {
    if (!Array.isArray(row) || row.length !== 7) return null
    pickups.push({
      id: row[0],
      kind: row[1],
      x: row[2],
      y: row[3],
      bob: row[4],
      life: row[5],
      alive: row[6] === 1,
    })
  }
  const obstacles: unknown[] = []
  for (let i = 0; i < msg.o.length; i += 3) {
    obstacles.push({ id: msg.o[i], hp: msg.o[i + 1], alive: msg.o[i + 2] === 1 })
  }
  return { ...msg, tanks, projectiles, pickups, obstacles }
}

function parseSnapshot(input: Record<string, unknown>): SnapshotMessage | null {
  const msg = expandCompact(input)
  if (!msg) return null
  if (
    !integer(msg.tick, 0, Number.MAX_SAFE_INTEGER) ||
    !finite(msg.time) ||
    !inRange(msg.countdown, 0, 10) ||
    typeof msg.message !== 'string' ||
    msg.message.length > 64 ||
    !finite(msg.messageTimer) ||
    !isBool(msg.finished) ||
    typeof msg.winnerName !== 'string' ||
    msg.winnerName.length > 24 ||
    !(msg.winnerPlayerId === null || isPlayerId(msg.winnerPlayerId)) ||
    !(msg.winnerTeam === null || integer(msg.winnerTeam, 0, 3)) ||
    !integer(msg.round, 0, 5) ||
    !integer(msg.rounds, 1, 5) ||
    !finite(msg.roundDelay) ||
    msg.roundDelay < 0 ||
    msg.roundDelay > 10
  ) {
    return null
  }
  const ack = parseAck(msg.ack)
  const sfx = parseSfx(msg.sfx)
  const roundWins = parseRoundWins(msg.roundWins)
  if (!ack || !sfx || !roundWins) return null
  if (!Array.isArray(msg.tanks) || msg.tanks.length > 16) return null
  const tanks: NetTank[] = []
  for (const item of msg.tanks) {
    const tank = parseNetTank(item)
    if (!tank) return null
    tanks.push(tank)
  }
  if (!Array.isArray(msg.projectiles) || msg.projectiles.length > 128) return null
  const projectiles: NetProjectile[] = []
  for (const item of msg.projectiles) {
    const projectile = parseNetProjectile(item)
    if (!projectile) return null
    projectiles.push(projectile)
  }
  if (!Array.isArray(msg.pickups) || msg.pickups.length > 32) return null
  const pickups: NetPickup[] = []
  for (const item of msg.pickups) {
    const pickup = parseNetPickup(item)
    if (!pickup) return null
    pickups.push(pickup)
  }
  if (!Array.isArray(msg.obstacles) || msg.obstacles.length > 400) return null
  const obstacles: NetObstacle[] = []
  for (const item of msg.obstacles) {
    const obstacle = parseNetObstacle(item)
    if (!obstacle) return null
    obstacles.push(obstacle)
  }
  return {
    t: 'snap',
    v: PROTOCOL_VERSION,
    tick: msg.tick,
    ack,
    time: msg.time,
    countdown: msg.countdown,
    message: msg.message,
    messageTimer: msg.messageTimer,
    finished: msg.finished,
    winnerName: msg.winnerName,
    winnerPlayerId: msg.winnerPlayerId,
    winnerTeam: msg.winnerTeam as number | null,
    round: msg.round,
    rounds: msg.rounds,
    roundWins,
    roundDelay: msg.roundDelay,
    sfx,
    tanks,
    projectiles,
    pickups,
    obstacles,
  }
}

function parseInput(msg: Record<string, unknown>): InputMessage | null {
  if (
    !integer(msg.session, 1, Number.MAX_SAFE_INTEGER) ||
    !integer(msg.seq, 0, Number.MAX_SAFE_INTEGER) ||
    !finite(msg.moveX) ||
    !finite(msg.moveY) ||
    !isBool(msg.fire) ||
    !finite(msg.aimX) ||
    !finite(msg.aimY) ||
    !isSteer(msg.steerMode) ||
    !finite(msg.turretTurn) ||
    !isBool(msg.overdrive) ||
    !finite(msg.cycle) ||
    !(msg.selectWeapon === null || isWeapon(msg.selectWeapon))
  ) {
    return null
  }
  return {
    t: 'input',
    v: PROTOCOL_VERSION,
    session: msg.session,
    seq: msg.seq,
    moveX: clamp(msg.moveX, -1, 1),
    moveY: clamp(msg.moveY, -1, 1),
    fire: msg.fire,
    aimX: clamp(msg.aimX, -10000, 10000),
    aimY: clamp(msg.aimY, -10000, 10000),
    steerMode: msg.steerMode,
    turretTurn: clamp(msg.turretTurn, -1, 1),
    overdrive: msg.overdrive,
    cycle: clamp(msg.cycle, -1, 1),
    selectWeapon: msg.selectWeapon,
  }
}

function parseStart(msg: Record<string, unknown>): StartMessage | null {
  if (
    !Array.isArray(msg.players) ||
    msg.players.length < 2 ||
    msg.players.length > ONLINE_MAX_HUMANS
  ) {
    return null
  }
  const players: OnlinePlayer[] = []
  const seen = new Set<PlayerId>()
  for (const item of msg.players) {
    if (!isRecord(item) || !isPlayerId(item.id) || !isName(item.name)) return null
    if (seen.has(item.id)) return null
    seen.add(item.id)
    players.push({ id: item.id, name: item.name })
  }
  const config = normalizeOnlineConfig(msg.config)
  if (!config || !finite(msg.seed)) return null
  return {
    t: 'start',
    v: PROTOCOL_VERSION,
    players,
    config,
    seed: msg.seed,
  }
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

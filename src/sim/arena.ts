import { clamp, resolveCircleRect, rotateToward, wrapAngle } from '../engine/math'
import { driveTank } from '../engine/systems/movement'
import type { SteerMode } from '../engine/types'
import type { PlayerId } from '../net/types'
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BULLET_RADIUS,
  TANK_RADIUS,
  WALLS,
  spawnFor,
} from './map'

export const FIXED_STEP = 1 / 60
export const MAX_HP = 100
export const BULLET_DAMAGE = 25
export const FIRE_COOLDOWN = 0.5
export const BULLET_SPEED = 480
export const BULLET_LIFETIME = 2.2
export const TANK_SPEED = 170
export const TANK_TURN_RATE = 3.4
export const TANK_REVERSE_MUL = 0.68
export const TANK_ACCEL = 18
export const TANK_BRAKE = 24
export const TURRET_TURN_RATE = 8.5
export const ROUND_COUNTDOWN = 3
export const ROUND_BREAK = 3
export const MATCH_WINS = 3
export const MAX_PLAYERS = 4

export type MatchPhase = 'countdown' | 'playing' | 'roundOver' | 'matchOver'

export interface MatchPlayer {
  id: PlayerId
  name: string
}

export interface PlayerInput {
  seq: number
  moveX: number
  moveY: number
  fire: boolean
  /** Mouse / stick position in logical world coordinates. */
  aimX: number
  aimY: number
  steerMode: SteerMode
  /** Keyboard turret override (-1 left, 1 right). Zero uses the aim point. */
  turretTurn: number
}

export interface TankState {
  x: number
  y: number
  vx: number
  vy: number
  hullAngle: number
  turretAngle: number
  hp: number
  alive: boolean
  cooldown: number
  muzzle: number
  hitFlash: number
}

export interface BulletState {
  id: string
  owner: PlayerId
  x: number
  y: number
  vx: number
  vy: number
  life: number
}

export interface PlayerSlot {
  id: PlayerId
  name: string
  /** Index into PLAYER_COLORS. */
  color: number
  tank: TankState
  wins: number
}

export interface MatchState {
  tick: number
  phase: MatchPhase
  countdown: number
  winner: PlayerId | null
  matchWinner: PlayerId | null
  players: Record<PlayerId, PlayerSlot>
  /** Stable render/score order. */
  order: PlayerId[]
  bullets: BulletState[]
  nextBullet: number
}

export const NEUTRAL_INPUT: PlayerInput = {
  seq: 0,
  moveX: 0,
  moveY: 0,
  fire: false,
  aimX: ARENA_WIDTH / 2,
  aimY: ARENA_HEIGHT / 2,
  steerMode: 'assisted',
  turretTurn: 0,
}

export function makeTank(x: number, y: number, hullAngle: number): TankState {
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    hullAngle,
    turretAngle: hullAngle,
    hp: MAX_HP,
    alive: true,
    cooldown: 0,
    muzzle: 0,
    hitFlash: 0,
  }
}

export function createInitialState(
  players: MatchPlayer[],
  wins: Record<PlayerId, number> = {},
): MatchState {
  const unique: MatchPlayer[] = []
  const seen = new Set<PlayerId>()
  for (const player of players) {
    if (seen.has(player.id)) continue
    seen.add(player.id)
    unique.push(player)
  }
  const roster =
    unique.length > 0
      ? unique
      : [{ id: 'player-1', name: 'Player 1' }]

  const slots: Record<PlayerId, PlayerSlot> = {}
  roster.forEach((player, index) => {
    const spawn = spawnFor(index)
    slots[player.id] = {
      id: player.id,
      name: player.name,
      color: index,
      tank: makeTank(spawn.x, spawn.y, spawn.angle),
      wins: Math.max(0, Math.floor(wins[player.id] ?? 0)),
    }
  })

  return {
    tick: 0,
    phase: 'countdown',
    countdown: ROUND_COUNTDOWN,
    winner: null,
    matchWinner: null,
    players: slots,
    order: roster.map((player) => player.id),
    bullets: [],
    nextBullet: 1,
  }
}

/** Restore tanks and bullets while keeping the series score. */
export function resetRound(
  state: MatchState,
  countdown = ROUND_COUNTDOWN,
  resetSeries = false,
): void {
  state.phase = 'countdown'
  state.countdown = countdown
  state.winner = null
  state.matchWinner = null
  state.bullets = []
  state.nextBullet = 1
  state.order.forEach((id, index) => {
    const slot = state.players[id]
    if (!slot) return
    if (resetSeries) slot.wins = 0
    const spawn = spawnFor(index)
    slot.tank = makeTank(spawn.x, spawn.y, spawn.angle)
  })
}

/**
 * Advance timers, hull movement and turret aim. Does not spawn bullets.
 * `predictFire` lets the client predict reload/muzzle feedback without creating
 * authoritative projectiles.
 */
export function stepTank(
  tank: TankState,
  input: PlayerInput,
  dt: number,
  canMove: boolean,
  predictFire = false,
): void {
  if (!tank.alive) return

  tank.cooldown = Math.max(0, tank.cooldown - dt)
  tank.muzzle = Math.max(0, tank.muzzle - dt)
  tank.hitFlash = Math.max(0, tank.hitFlash - dt)

  if (canMove) {
    driveTank(
      tank,
      { moveX: input.moveX, moveY: input.moveY, steerMode: input.steerMode },
      {
        speed: TANK_SPEED,
        turnRate: TANK_TURN_RATE,
        reverseSpeedMul: TANK_REVERSE_MUL,
        accel: TANK_ACCEL,
        brake: TANK_BRAKE,
      },
      dt,
    )
    tank.x += tank.vx * dt
    tank.y += tank.vy * dt
    resolveTankWalls(tank)

    if (predictFire && input.fire && tank.cooldown <= 0) {
      tank.cooldown = FIRE_COOLDOWN
      tank.muzzle = 0.08
    }
  } else {
    tank.vx = 0
    tank.vy = 0
  }

  tank.hullAngle = wrapAngle(tank.hullAngle)
  if (input.turretTurn !== 0) {
    tank.turretAngle += input.turretTurn * TURRET_TURN_RATE * dt
  } else {
    const aim = Math.atan2(input.aimY - tank.y, input.aimX - tank.x)
    tank.turretAngle = wrapAngle(
      rotateToward(tank.turretAngle, aim, TURRET_TURN_RATE * dt),
    )
  }
}

export function resolveTankWalls(tank: TankState): void {
  let touched = false
  for (let pass = 0; pass < 2; pass++) {
    let corrected = false
    for (const wall of WALLS) {
      const fix = resolveCircleRect(tank.x, tank.y, TANK_RADIUS, wall)
      if (fix) {
        tank.x = fix.x
        tank.y = fix.y
        corrected = true
        touched = true
      }
    }
    if (!corrected) break
  }
  tank.x = clamp(tank.x, TANK_RADIUS, ARENA_WIDTH - TANK_RADIUS)
  tank.y = clamp(tank.y, TANK_RADIUS, ARENA_HEIGHT - TANK_RADIUS)
  if (touched) {
    tank.vx *= 0.25
    tank.vy *= 0.25
  }
}

export function separateTanks(a: TankState, b: TankState): void {
  if (!a.alive || !b.alive) return
  const dx = b.x - a.x
  const dy = b.y - a.y
  const d = Math.hypot(dx, dy)
  const min = TANK_RADIUS * 2
  if (d >= min || d <= 0.0001) return
  const overlap = (min - d) / 2
  const nx = dx / d
  const ny = dy / d
  a.x = clamp(a.x - nx * overlap, TANK_RADIUS, ARENA_WIDTH - TANK_RADIUS)
  a.y = clamp(a.y - ny * overlap, TANK_RADIUS, ARENA_HEIGHT - TANK_RADIUS)
  b.x = clamp(b.x + nx * overlap, TANK_RADIUS, ARENA_WIDTH - TANK_RADIUS)
  b.y = clamp(b.y + ny * overlap, TANK_RADIUS, ARENA_HEIGHT - TANK_RADIUS)
}

/**
 * Client-side prediction replay. Start from the host's authoritative tank and
 * re-apply every input the host has not acknowledged yet.
 */
export function reconcileTank(
  authoritative: TankState,
  opponents: TankState[],
  inputs: PlayerInput[],
  canMove: boolean,
): TankState {
  const tank: TankState = { ...authoritative }
  if (!canMove) return tank
  for (const input of inputs) {
    stepTank(tank, input, FIXED_STEP, true, true)
    for (const opponent of opponents) {
      const ghost = { ...opponent }
      separateTanks(tank, ghost)
    }
    resolveTankWalls(tank)
  }
  return tank
}

function spawnBullet(
  state: MatchState,
  owner: PlayerId,
  tank: TankState,
): void {
  const angle = tank.turretAngle
  const muzzleX = tank.x + Math.cos(angle) * (TANK_RADIUS + 13)
  const muzzleY = tank.y + Math.sin(angle) * (TANK_RADIUS + 13)
  state.bullets.push({
    id: `${owner}-${state.nextBullet++}`,
    owner,
    x: muzzleX,
    y: muzzleY,
    vx: Math.cos(angle) * BULLET_SPEED,
    vy: Math.sin(angle) * BULLET_SPEED,
    life: BULLET_LIFETIME,
  })
  tank.cooldown = FIRE_COOLDOWN
  tank.muzzle = 0.08
}

function bulletHitsWall(x: number, y: number): boolean {
  for (const wall of WALLS) {
    const closestX = clamp(x, wall.x, wall.x + wall.w)
    const closestY = clamp(y, wall.y, wall.y + wall.h)
    const dx = x - closestX
    const dy = y - closestY
    if (dx * dx + dy * dy < BULLET_RADIUS * BULLET_RADIUS) return true
  }
  return false
}

function damageTank(tank: TankState, amount: number): void {
  if (!tank.alive) return
  tank.hp = Math.max(0, tank.hp - amount)
  tank.hitFlash = 0.18
  if (tank.hp <= 0) tank.alive = false
}

export function alivePlayers(state: MatchState): PlayerId[] {
  return state.order.filter((id) => state.players[id]?.tank.alive)
}

function awardRound(state: MatchState, winner: PlayerId): void {
  const slot = state.players[winner]
  if (!slot) return
  slot.wins += 1
  state.winner = winner
  state.bullets = []
  if (slot.wins >= MATCH_WINS) {
    state.phase = 'matchOver'
    state.matchWinner = winner
  } else {
    state.phase = 'roundOver'
    state.matchWinner = null
  }
}

/** Last tank standing wins the round. With 3-4 players a kill does not end it. */
export function finishRoundIfOver(state: MatchState): void {
  if (state.phase !== 'playing') return
  const alive = alivePlayers(state)
  if (alive.length > 1) return
  if (alive.length === 0) {
    state.phase = 'roundOver'
    state.winner = null
    state.matchWinner = null
    state.bullets = []
    return
  }
  awardRound(state, alive[0])
}

function updateBullets(state: MatchState, dt: number): void {
  const survivors: BulletState[] = []

  for (const bullet of state.bullets) {
    bullet.life -= dt
    if (bullet.life <= 0) continue

    const speed = Math.hypot(bullet.vx, bullet.vy)
    const steps = Math.max(1, Math.ceil((speed * dt) / 9))
    const subDt = dt / steps
    let consumed = false

    for (let i = 0; i < steps && !consumed; i++) {
      bullet.x += bullet.vx * subDt
      bullet.y += bullet.vy * subDt

      if (
        bullet.x < 0 ||
        bullet.y < 0 ||
        bullet.x > ARENA_WIDTH ||
        bullet.y > ARENA_HEIGHT ||
        bulletHitsWall(bullet.x, bullet.y)
      ) {
        consumed = true
        break
      }

      for (const targetId of state.order) {
        if (targetId === bullet.owner) continue
        const target = state.players[targetId]?.tank
        if (!target?.alive) continue
        const rr = TANK_RADIUS + BULLET_RADIUS
        const dx = target.x - bullet.x
        const dy = target.y - bullet.y
        if (dx * dx + dy * dy > rr * rr) continue

        damageTank(target, BULLET_DAMAGE)
        consumed = true
        if (!target.alive) {
          finishRoundIfOver(state)
          return
        }
        break
      }
    }

    if (!consumed) survivors.push(bullet)
  }

  state.bullets = survivors
}

/**
 * Host-authoritative fixed-step update. `inputs` maps each player to their
 * latest validated input; missing players fall back to neutral input.
 */
export function stepMatch(
  state: MatchState,
  inputs: Record<PlayerId, PlayerInput>,
  dt: number,
): void {
  const step = Math.min(0.05, Math.max(0, dt))
  state.tick += 1

  const slots = state.order
    .map((id) => state.players[id])
    .filter((slot): slot is PlayerSlot => Boolean(slot))

  const inputFor = (id: PlayerId): PlayerInput =>
    inputs[id] ?? NEUTRAL_INPUT

  if (state.phase === 'countdown') {
    state.countdown = Math.max(0, state.countdown - step)
    for (const slot of slots) {
      stepTank(slot.tank, inputFor(slot.id), step, false)
    }
    if (state.countdown <= 0) state.phase = 'playing'
    return
  }

  if (state.phase === 'roundOver' || state.phase === 'matchOver') {
    for (const slot of slots) {
      stepTank(slot.tank, inputFor(slot.id), step, false)
    }
    return
  }

  for (const slot of slots) {
    stepTank(slot.tank, inputFor(slot.id), step, true)
  }

  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      separateTanks(slots[i].tank, slots[j].tank)
    }
  }
  // Separation can push a tank into cover, so settle everyone back out of it.
  for (const slot of slots) resolveTankWalls(slot.tank)

  for (const slot of slots) {
    if (!slot.tank.alive) continue
    if (slot.tank.cooldown <= 0 && inputFor(slot.id).fire) {
      spawnBullet(state, slot.id, slot.tank)
    }
  }

  updateBullets(state, step)
}

/** Remove a player who left mid-match and settle the round if needed. */
export function removePlayer(state: MatchState, playerId: PlayerId): void {
  if (!state.players[playerId]) return
  delete state.players[playerId]
  state.order = state.order.filter((id) => id !== playerId)
  state.bullets = state.bullets.filter((bullet) => bullet.owner !== playerId)
  if (state.phase === 'playing') {
    finishRoundIfOver(state)
  }
}

import { angleDiff, clamp } from '../engine/math'
import type { PlayerId } from '../net/types'
import type { BulletState, PlayerSlot, TankState } from '../sim/arena'
import { FIXED_STEP } from '../sim/arena'
import type { SnapshotMessage } from './protocol'
import { ARENA_HEIGHT, ARENA_WIDTH } from '../sim/map'

/** Render remote entities this many host ticks behind the newest snapshot. */
export const INTERP_TICKS = 6
/** Cap remote extrapolation at ~250 ms so a stalled host cannot fling tanks. */
const MAX_EXTRAPOLATION_TICKS = 15
const MAX_BUFFER = 12

export interface BufferedSnapshot {
  snapshot: SnapshotMessage
  receivedAt: number
}

export interface SampledSnapshot {
  players: Record<PlayerId, TankState>
  bullets: BulletState[]
  /** Newest snapshot, used for phase, score and countdown. */
  snapshot: SnapshotMessage
}

function cloneTank(tank: TankState): TankState {
  return { ...tank }
}

function lerpAngle(a: number, b: number, t: number): number {
  return a + angleDiff(a, b) * t
}

function lerpTank(a: TankState, b: TankState, t: number): TankState {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    vx: a.vx + (b.vx - a.vx) * t,
    vy: a.vy + (b.vy - a.vy) * t,
    hullAngle: lerpAngle(a.hullAngle, b.hullAngle, t),
    turretAngle: lerpAngle(a.turretAngle, b.turretAngle, t),
    hp: b.hp,
    alive: b.alive,
    cooldown: b.cooldown,
    muzzle: b.muzzle,
    hitFlash: b.hitFlash,
  }
}

function extrapolateTank(tank: TankState, ahead: number): TankState {
  return {
    ...tank,
    x: clamp(tank.x + tank.vx * ahead, 0, ARENA_WIDTH),
    y: clamp(tank.y + tank.vy * ahead, 0, ARENA_HEIGHT),
  }
}

function lerpPlayers(
  a: PlayerSlot[],
  b: PlayerSlot[],
  t: number,
): Record<PlayerId, TankState> {
  const previous = new Map(a.map((slot) => [slot.id, slot]))
  const players: Record<PlayerId, TankState> = {}
  for (const slot of b) {
    const from = previous.get(slot.id)
    players[slot.id] = from
      ? lerpTank(from.tank, slot.tank, t)
      : cloneTank(slot.tank)
  }
  return players
}

function extrapolatePlayers(
  players: PlayerSlot[],
  ahead: number,
): Record<PlayerId, TankState> {
  const result: Record<PlayerId, TankState> = {}
  for (const slot of players) {
    result[slot.id] = extrapolateTank(slot.tank, ahead)
  }
  return result
}

function lerpBullets(a: BulletState[], b: BulletState[], t: number): BulletState[] {
  const previous = new Map(a.map((bullet) => [bullet.id, bullet]))
  return b.map((bullet) => {
    const from = previous.get(bullet.id)
    if (!from) return { ...bullet }
    return {
      ...bullet,
      x: from.x + (bullet.x - from.x) * t,
      y: from.y + (bullet.y - from.y) * t,
    }
  })
}

function extrapolateBullets(bullets: BulletState[], ahead: number): BulletState[] {
  return bullets
    .map((bullet) => ({
      ...bullet,
      x: bullet.x + bullet.vx * ahead,
      y: bullet.y + bullet.vy * ahead,
      life: bullet.life - ahead,
    }))
    .filter((bullet) => bullet.life > 0)
}

function fromEntry(entry: BufferedSnapshot): SampledSnapshot {
  const players: Record<PlayerId, TankState> = {}
  for (const slot of entry.snapshot.players) {
    players[slot.id] = cloneTank(slot.tank)
  }
  return {
    players,
    bullets: entry.snapshot.bullets.map((bullet) => ({ ...bullet })),
    snapshot: entry.snapshot,
  }
}

/**
 * Add a validated snapshot. A countdown or a teleport-sized jump means the round
 * restarted, so the old interpolation history is discarded to avoid sliding.
 */
export function pushSnapshot(
  buffer: BufferedSnapshot[],
  snapshot: SnapshotMessage,
  receivedAt: number,
): void {
  const last = buffer[buffer.length - 1]
  if (last && snapshot.tick <= last.snapshot.tick) return

  if (last) {
    const restart =
      snapshot.phase === 'countdown' && last.snapshot.phase !== 'countdown'
    let jumped = false
    const previous = new Map(last.snapshot.players.map((slot) => [slot.id, slot]))
    for (const slot of snapshot.players) {
      const from = previous.get(slot.id)
      if (!from) continue
      if (Math.hypot(slot.tank.x - from.tank.x, slot.tank.y - from.tank.y) > 160) {
        jumped = true
        break
      }
    }
    if (restart || jumped) buffer.length = 0
  }

  buffer.push({ snapshot, receivedAt })
  if (buffer.length > MAX_BUFFER) buffer.splice(0, buffer.length - MAX_BUFFER)
}

export function sampleSnapshots(
  buffer: BufferedSnapshot[],
  now: number,
): SampledSnapshot | null {
  if (buffer.length === 0) return null
  const latest = buffer[buffer.length - 1]
  const oldest = buffer[0]
  const renderTick =
    latest.snapshot.tick +
    (now - latest.receivedAt) / 1000 / FIXED_STEP -
    INTERP_TICKS

  if (renderTick <= oldest.snapshot.tick) return fromEntry(oldest)

  if (renderTick >= latest.snapshot.tick) {
    const ahead =
      Math.min(MAX_EXTRAPOLATION_TICKS, renderTick - latest.snapshot.tick) * FIXED_STEP
    return {
      players: extrapolatePlayers(latest.snapshot.players, ahead),
      bullets: extrapolateBullets(latest.snapshot.bullets, ahead),
      snapshot: latest.snapshot,
    }
  }

  for (let i = 0; i < buffer.length - 1; i++) {
    const a = buffer[i]
    const b = buffer[i + 1]
    if (renderTick < a.snapshot.tick || renderTick > b.snapshot.tick) continue
    const span = b.snapshot.tick - a.snapshot.tick || 1
    const t = clamp((renderTick - a.snapshot.tick) / span, 0, 1)
    return {
      players: lerpPlayers(a.snapshot.players, b.snapshot.players, t),
      bullets: lerpBullets(a.snapshot.bullets, b.snapshot.bullets, t),
      snapshot: latest.snapshot,
    }
  }

  return fromEntry(latest)
}

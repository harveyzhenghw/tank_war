import type { PlayerControls, SteerMode, Tank, World } from '../types'
import { angleDiff, angleTo, rotateToward, wrapAngle } from '../math'
import {
  OVERDRIVE,
  FLAG_CARRY_SPEED,
  SPEED_PICKUP_MUL,
  REVERSE_ANGLE,
  REVERSE_SPEED_MUL,
  DRIVE_ACCEL,
  DRIVE_BRAKE,
} from '../../data/balance'
import { isInWater } from '../world'
import { dustTrail } from './particles'
import { isCarryingFlag } from './flags'

/** Body state shared by the campaign engine and the online duel simulation. */
export interface DriveBody {
  x: number
  y: number
  vx: number
  vy: number
  hullAngle: number
}

export interface DriveInput {
  moveX: number
  moveY: number
  steerMode?: SteerMode
}

export interface DriveStats {
  /** Forward speed in world units per second. */
  speed: number
  turnRate: number
  reverseSpeedMul?: number
  accel?: number
  brake?: number
}

/** Advances per-tank timers. Safe to call for dead tanks. */
export function tickTank(tank: Tank, dt: number): void {
  tank.cooldown = Math.max(0, tank.cooldown - dt)
  tank.recoil = Math.max(0, tank.recoil - dt * 34)
  tank.hitFlash = Math.max(0, tank.hitFlash - dt)
  tank.spawnProtection = Math.max(0, tank.spawnProtection - dt)
  tank.shield = Math.max(0, tank.shield - dt)
  tank.damageBoost = Math.max(0, tank.damageBoost - dt)
  tank.speedBoost = Math.max(0, tank.speedBoost - dt)
  tank.armorBoost = Math.max(0, tank.armorBoost - dt)
  tank.overdrive = Math.max(0, tank.overdrive - dt)
  tank.overdriveCooldown = Math.max(0, tank.overdriveCooldown - dt)
}

/**
 * Shared hull driving. This only rotates the hull and writes a target velocity;
 * callers remain responsible for moving the body and resolving collisions.
 */
export function driveTank(
  body: DriveBody,
  input: DriveInput,
  stats: DriveStats,
  dt: number,
): void {
  const moveX = Math.max(-1, Math.min(1, input.moveX))
  const moveY = Math.max(-1, Math.min(1, input.moveY))
  const mag = Math.min(1, Math.hypot(moveX, moveY))
  const reverseMul = stats.reverseSpeedMul ?? REVERSE_SPEED_MUL
  const accel = stats.accel ?? DRIVE_ACCEL
  const brake = stats.brake ?? DRIVE_BRAKE

  let targetVx = 0
  let targetVy = 0

  if (input.steerMode === 'tank') {
    // Classic tracked steering: throttle and hull rotation are independent.
    const steer = moveX
    const throttle = moveY
    if (Math.abs(steer) > 0.05) {
      body.hullAngle += steer * stats.turnRate * dt
    }
    if (Math.abs(throttle) > 0.06) {
      const speed =
        throttle > 0 ? stats.speed * throttle : stats.speed * reverseMul * throttle
      targetVx = Math.cos(body.hullAngle) * speed
      targetVy = Math.sin(body.hullAngle) * speed
    }
  } else if (mag > 0.06) {
    const desired = Math.atan2(moveY, moveX)
    const diff = angleDiff(body.hullAngle, desired)
    const reverse = Math.abs(diff) > REVERSE_ANGLE
    // When reversing, keep the hull facing away from the stick and back toward it.
    const facing = reverse ? wrapAngle(desired + Math.PI) : desired
    const facingDiff = angleDiff(body.hullAngle, facing)
    const currentSpeed = Math.hypot(body.vx, body.vy)
    const turnBoost =
      (mag > 0.72 && Math.abs(facingDiff) > 1 ? 1.35 : 1) *
      (currentSpeed < 28 ? 1.15 : 1)
    const turnScale = 0.75 + 0.25 * mag

    body.hullAngle = rotateToward(
      body.hullAngle,
      facing,
      stats.turnRate * dt * turnBoost * turnScale,
    )

    const align = Math.max(0, Math.cos(angleDiff(body.hullAngle, facing)))
    const speed = stats.speed * mag * align * (reverse ? -reverseMul : 1)
    targetVx = Math.cos(body.hullAngle) * speed
    targetVy = Math.sin(body.hullAngle) * speed
  }

  // Short, frame-rate independent smoothing keeps the tank responsive but weighty.
  const rate = mag > 0.06 ? accel : brake
  const blend = 1 - Math.exp(-rate * dt)
  body.vx += (targetVx - body.vx) * blend
  body.vy += (targetVy - body.vy) * blend

  if (Math.hypot(body.vx, body.vy) < 1.2) {
    body.vx = 0
    body.vy = 0
  }
}

export function applyControls(world: World, tank: Tank, controls: PlayerControls, dt: number): void {
  tickTank(tank, dt)
  if (!tank.alive) return

  // Weapon selection (only weapons in this tank's loadout)
  if (
    controls.selectWeapon &&
    tank.weapons.includes(controls.selectWeapon) &&
    controls.selectWeapon !== tank.weapon
  ) {
    tank.weapon = controls.selectWeapon
    tank.cooldown = Math.min(tank.cooldown, 0.15)
  } else if (controls.cycle !== 0 && tank.weapons.length > 0) {
    const idx = tank.weapons.indexOf(tank.weapon)
    const next =
      (idx + Math.sign(controls.cycle) + tank.weapons.length) % tank.weapons.length
    tank.weapon = tank.weapons[next]
    tank.cooldown = Math.min(tank.cooldown, 0.15)
  }

  // Overdrive burst
  if (controls.overdrive && tank.overdrive <= 0 && tank.overdriveCooldown <= 0) {
    tank.overdrive = OVERDRIVE.duration
    tank.overdriveCooldown = OVERDRIVE.cooldown
    world.events.push('overdrive')
    world.shake = Math.min(18, world.shake + 2)
  }

  let speedMul = 1
  if (tank.overdrive > 0) speedMul *= OVERDRIVE.speedMul
  if (tank.speedBoost > 0) speedMul *= SPEED_PICKUP_MUL
  if (isCarryingFlag(world, tank.id)) speedMul *= FLAG_CARRY_SPEED
  if (isInWater(world, tank.x, tank.y)) speedMul *= 0.55

  driveTank(
    tank,
    { moveX: controls.moveX, moveY: controls.moveY, steerMode: controls.steerMode },
    { speed: tank.speed * speedMul, turnRate: tank.turnRate },
    dt,
  )

  const speed = Math.hypot(tank.vx, tank.vy)
  if (speed > 20) tank.trackPhase += speed * dt * 0.09
  if (speed > 70) dustTrail(world, tank)

  // Independent turret. Manual turret input overrides mouse/stick aim while held.
  if (controls.turretTurn !== 0) {
    tank.turretAngle += controls.turretTurn * tank.turretTurnRate * dt
  } else {
    const aim =
      controls.aimTarget !== null
        ? angleTo(tank.x, tank.y, controls.aimTarget.x, controls.aimTarget.y)
        : controls.aimAngle
    if (aim !== null) {
      tank.turretAngle = rotateToward(tank.turretAngle, aim, tank.turretTurnRate * dt)
    }
  }
}

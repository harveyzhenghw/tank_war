import { describe, expect, it } from 'vitest'
import { driveTank, type DriveBody } from '../src/engine/systems/movement'

const STEP = 1 / 60
const STATS = { speed: 170, turnRate: 3.4 }

function body(overrides: Partial<DriveBody> = {}): DriveBody {
  return { x: 0, y: 0, vx: 0, vy: 0, hullAngle: 0, ...overrides }
}

function drive(
  target: DriveBody,
  input: { moveX: number; moveY: number; steerMode?: 'assisted' | 'tank' },
  steps: number,
): void {
  for (let i = 0; i < steps; i++) driveTank(target, input, STATS, STEP)
}

describe('shared tank driving', () => {
  it('assisted drive accelerates along the hull when moving forward', () => {
    const tank = body()

    drive(tank, { moveX: 1, moveY: 0 }, 60)

    expect(tank.vx).toBeGreaterThan(120)
    expect(Math.abs(tank.vy)).toBeLessThan(1)
    expect(tank.hullAngle).toBeCloseTo(0, 5)
  })

  it('assisted drive turns the hull toward the stick', () => {
    const tank = body()

    drive(tank, { moveX: 0, moveY: 1 }, 30)

    expect(tank.hullAngle).toBeGreaterThan(0.6)
    expect(tank.vy).toBeGreaterThan(0)
  })

  it('reverses instead of spinning when the stick points behind', () => {
    const tank = body()

    drive(tank, { moveX: -1, moveY: 0 }, 45)

    expect(Math.abs(tank.hullAngle)).toBeLessThan(0.05)
    expect(tank.vx).toBeLessThan(-50)
  })

  it('classic mode steers in place and throttles along the hull', () => {
    const tank = body()

    drive(tank, { moveX: 1, moveY: 0, steerMode: 'tank' }, 30)
    expect(tank.hullAngle).toBeGreaterThan(1)
    expect(Math.hypot(tank.vx, tank.vy)).toBeLessThan(1)

    const angle = tank.hullAngle
    drive(tank, { moveX: 0, moveY: 1, steerMode: 'tank' }, 30)
    expect(tank.hullAngle).toBeCloseTo(angle, 5)
    expect(Math.hypot(tank.vx, tank.vy)).toBeGreaterThan(50)
    expect(Math.atan2(tank.vy, tank.vx)).toBeCloseTo(angle, 3)
  })

  it('brakes to a stop when input is released', () => {
    const tank = body()
    drive(tank, { moveX: 1, moveY: 0 }, 30)
    expect(tank.vx).toBeGreaterThan(50)

    drive(tank, { moveX: 0, moveY: 0 }, 90)
    expect(tank.vx).toBe(0)
    expect(tank.vy).toBe(0)
  })

  it('clamps oversized analog input to full throttle', () => {
    const normal = body()
    const oversized = body()

    drive(normal, { moveX: 1, moveY: 0 }, 60)
    drive(oversized, { moveX: 5, moveY: 0 }, 60)

    expect(oversized.vx).toBeCloseTo(normal.vx, 6)
    expect(oversized.vy).toBeCloseTo(normal.vy, 6)
  })
})

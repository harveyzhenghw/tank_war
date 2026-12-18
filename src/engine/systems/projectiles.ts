import type { Projectile, Tank, World } from '../types'
import { circleRectIntersect, clamp, distSq } from '../math'
import { damageTank, splashDamage } from './damage'
import { damageObstacle } from '../world'
import { explosion, sparkBurst, smokePuff } from './particles'

export function updateProjectiles(world: World, dt: number): void {
  const survivors: Projectile[] = []

  for (const p of world.projectiles) {
    p.life -= dt
    if (p.life <= 0) {
      if (p.splash > 0) detonate(world, p, undefined)
      continue
    }

    if (p.homing && p.homing.fuel > 0) updateGuidance(world, p, dt)

    const speed = Math.hypot(p.vx, p.vy)
    const steps = Math.max(1, Math.ceil((speed * dt) / 9))
    const stepDt = dt / steps
    let consumed = false

    for (let step = 0; step < steps && !consumed; step++) {
      p.x += p.vx * stepDt
      p.y += p.vy * stepDt

      if (p.x < 0 || p.y < 0 || p.x > world.bounds.w || p.y > world.bounds.h) {
        if (p.splash > 0) detonate(world, p, undefined)
        consumed = true
        break
      }

      for (const obstacle of world.grid.queryCircle(p.x, p.y, p.radius)) {
        if (!obstacle.alive) continue
        if (!circleRectIntersect(p.x, p.y, p.radius, obstacle)) continue
        damageObstacle(world, obstacle, p.damage)
        sparkBurst(world, p.x, p.y, '#d9c7a1', 5, 130)
        if (p.splash > 0) detonate(world, p, undefined)
        consumed = true
        break
      }
      if (consumed) break

      for (const tank of world.tanks) {
        if (!tank.alive || tank.id === p.ownerId || tank.team === p.team) continue
        if (p.hitIds.includes(tank.id)) continue
        const rr = p.radius + tank.radius
        if (distSq(p.x, p.y, tank.x, tank.y) > rr * rr) continue
        const source = world.tanks.find((t) => t.id === p.ownerId) ?? null
        damageTank(world, tank, p.damage, source)
        sparkBurst(world, p.x, p.y, p.color, 6, 160)
        p.hitIds.push(tank.id)
        if (p.splash > 0) detonate(world, p, tank.id)
        if (p.pierce > 0) {
          p.pierce -= 1
        } else {
          consumed = true
          break
        }
      }
    }

    if (!consumed) {
      if (
        (p.weapon === 'rocket' || p.weapon === 'guided') &&
        world.rng.chance(p.weapon === 'guided' ? 0.7 : 0.55)
      ) {
        smokePuff(world, p.x, p.y, p.weapon === 'guided' ? 6 : 8, 'rgba(120,110,100,0.35)')
      }
      survivors.push(p)
    }
  }

  world.projectiles = survivors
}

function guidanceTarget(world: World, p: Projectile): Tank | null {
  const homing = p.homing
  if (!homing) return null
  const targetId = homing.targetId
  const current =
    targetId === null
      ? null
      : world.tanks.find(
          (tank) =>
            tank.id === targetId &&
            tank.alive &&
            tank.id !== p.ownerId &&
            tank.team !== p.team,
        ) ?? null
  if (
    current &&
    distSq(p.x, p.y, current.x, current.y) <= homing.range * homing.range
  ) {
    return current
  }

  let best: Tank | null = null
  let bestDistance = homing.range * homing.range
  for (const tank of world.tanks) {
    if (!tank.alive || tank.id === p.ownerId || tank.team === p.team) continue
    const distance = distSq(p.x, p.y, tank.x, tank.y)
    if (distance > bestDistance) continue
    best = tank
    bestDistance = distance
  }
  homing.targetId = best?.id ?? null
  return best
}

function updateGuidance(world: World, p: Projectile, dt: number): void {
  const homing = p.homing
  if (!homing) return
  homing.fuel = Math.max(0, homing.fuel - dt)
  const target = guidanceTarget(world, p)
  if (!target) return

  const speed = Math.hypot(p.vx, p.vy)
  if (speed <= 0) return
  const current = Math.atan2(p.vy, p.vx)
  const desired = Math.atan2(target.y - p.y, target.x - p.x)
  const delta = Math.atan2(Math.sin(desired - current), Math.cos(desired - current))
  const maxTurn = homing.turnRate * dt
  const angle = current + clamp(delta, -maxTurn, maxTurn)
  p.vx = Math.cos(angle) * speed
  p.vy = Math.sin(angle) * speed
}

function detonate(world: World, p: Projectile, directHitId: number | undefined): void {
  const source = world.tanks.find((t) => t.id === p.ownerId) ?? null
  explosion(world, p.x, p.y, p.splash, p.color)
  splashDamage(world, p.x, p.y, p.splash, p.damage * 0.8, p.team, source, directHitId)
  world.shake = Math.min(18, world.shake + 4)
  world.events.push('explosion')
}
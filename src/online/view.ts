import type { Tank, WeaponId, World } from '../engine/types'
import type { MapDef } from '../engine/types'
import { MAPS, getMap } from '../data/maps'
import { createWorld } from '../engine/world'
import { WEAPON_ORDER } from '../data/weapons'
import type { NetTank, SnapshotMessage } from './protocol'

/** Build an empty view-only world that the main renderer can draw. */
export function createViewWorld(mapId: string): World {
  const map: MapDef = getMap(mapId) ?? MAPS[0]
  const world = createWorld(map, {
    objective: 'deathmatch',
    difficulty: 'normal',
    seed: 1,
    waves: 1,
    captureSeconds: 20,
  })
  world.pickups = []
  world.tanks = []
  world.countdown = 0
  world.message = ''
  return world
}

function netTankToTank(net: NetTank): Tank {
  const ammo = {} as Record<WeaponId, number>
  for (const id of WEAPON_ORDER) {
    const amount = net.ammo[id] ?? 0
    ammo[id] = amount < 0 ? Number.POSITIVE_INFINITY : amount
  }
  return {
    id: net.id,
    team: net.team,
    playerIndex: net.playerIndex,
    isBot: net.isBot,
    name: net.name,
    x: net.x,
    y: net.y,
    vx: net.vx,
    vy: net.vy,
    hullAngle: net.hullAngle,
    turretAngle: net.turretAngle,
    hp: net.hp,
    maxHp: net.maxHp,
    armor: 0,
    radius: net.radius,
    speed: 0,
    turnRate: 0,
    turretTurnRate: 0,
    weapon: net.weapon,
    weapons: net.weapons,
    ammo,
    ammoCapMul: 1,
    skin: net.skin,
    cooldown: net.cooldown,
    reloadScale: 1,
    alive: net.alive,
    respawnAt: net.respawnAt,
    spawnProtection: net.spawnProtection,
    overdrive: 0,
    overdriveCooldown: net.overdriveCooldown,
    shield: net.shield,
    damageBoost: net.damageBoost,
    speedBoost: net.speedBoost,
    armorBoost: net.armorBoost,
    trackPhase: net.trackPhase,
    recoil: net.recoil,
    hitFlash: net.hitFlash,
    color: net.color,
    accent: net.color,
    kills: net.kills,
    deaths: net.deaths,
    lastHitBy: null,
    ai: null,
    isBoss: false,
    bossName: null,
    bossTitle: null,
    enraged: false,
    damageScale: 1,
    bounty: 0,
  }
}

/** Copy a host snapshot into the client view world. */
export function applySnapshot(world: World, snapshot: SnapshotMessage): void {
  world.time = snapshot.time
  world.countdown = snapshot.countdown
  world.message = snapshot.message
  world.messageTimer = snapshot.messageTimer
  world.shake = 0
  world.hitFlash = 0
  world.particles = []

  const obstacles = new Map(world.obstacles.map((o) => [o.id, o]))
  for (const net of snapshot.obstacles) {
    const obstacle = obstacles.get(net.id)
    if (!obstacle) continue
    obstacle.alive = net.alive
    obstacle.hp = net.hp < 0 ? Number.POSITIVE_INFINITY : net.hp
  }

  world.tanks = snapshot.tanks.map(netTankToTank)
  world.projectiles = snapshot.projectiles.map((p) => ({
    id: p.id,
    ownerId: p.ownerId,
    team: p.team,
    weapon: p.weapon,
    x: p.x,
    y: p.y,
    vx: p.vx,
    vy: p.vy,
    damage: 0,
    radius: p.radius,
    life: 1,
    splash: 0,
    color: p.color,
    armed: 0,
    pierce: 0,
    hitIds: [],
  }))
  world.pickups = snapshot.pickups.map((p) => ({ ...p }))
}

/** Smooth between snapshots by coasting entities along their velocity. */
export function extrapolateWorld(world: World, seconds: number): void {
  if (seconds <= 0) return
  const maxX = world.bounds.w
  const maxY = world.bounds.h
  for (const tank of world.tanks) {
    if (!tank.alive) continue
    tank.x = Math.max(tank.radius, Math.min(maxX - tank.radius, tank.x + tank.vx * seconds))
    tank.y = Math.max(tank.radius, Math.min(maxY - tank.radius, tank.y + tank.vy * seconds))
    const speed = Math.hypot(tank.vx, tank.vy)
    if (speed > 20) tank.trackPhase += speed * seconds * 0.09
  }
  for (const p of world.projectiles) {
    p.x += p.vx * seconds
    p.y += p.vy * seconds
  }
  for (const pickup of world.pickups) {
    pickup.bob += seconds * 2.4
  }
}

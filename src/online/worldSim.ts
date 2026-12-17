import type { PlayerControls, SfxName, Tank, World } from '../engine/types'
import { EMPTY_CONTROLS } from '../engine/types'
import type { HudSnapshot, PlayerHud, WeaponHud } from '../engine/api'
import { getMap } from '../data/maps'
import { DIFFICULTY } from '../data/balance'
import { WEAPON_ORDER, startingAmmo } from '../data/weapons'
import {
  addPickup,
  createWorld,
  isPointFree,
  pickBotSpawn,
  randomPickupKind,
  resetTank,
  spawnBot,
  spawnPlayer,
} from '../engine/world'
import { applyControls, tickTank } from '../engine/systems/movement'
import { updateFiring } from '../engine/systems/weapons'
import { stepTanks } from '../engine/systems/collision'
import { updateProjectiles } from '../engine/systems/projectiles'
import { updatePickups } from '../engine/systems/pickups'
import { ring, updateParticles } from '../engine/systems/particles'
import { sampleBot } from '../engine/ai'
import type { PlayerId } from '../net/types'

/** Online matches use the same arena, bots and weapons as skirmish. */
export const ONLINE_MAP_ID = 'downtown'
export const ONLINE_DIFFICULTY = 'normal'
export const ONLINE_TARGET_KILLS = 10
export const ONLINE_TOTAL_TANKS = 4
export const ONLINE_MAX_HUMANS = 4
export const ONLINE_FIXED_STEP = 1 / 60

export interface OnlinePlayer {
  id: PlayerId
  name: string
}

export interface OnlineMatch {
  world: World
  players: OnlinePlayer[]
  tick: number
  finished: boolean
  winnerTankId: number | null
  winnerPlayerId: PlayerId | null
  winnerName: string
  /** Sound events raised since the last `takeSfx`. */
  sfx: SfxName[]
}

export function createOnlineMatch(
  players: OnlinePlayer[],
  seed: number = Math.floor(Math.random() * 1_000_000_000),
): OnlineMatch {
  const map = getMap(ONLINE_MAP_ID)
  const world = createWorld(map, {
    objective: 'deathmatch',
    difficulty: ONLINE_DIFFICULTY,
    seed,
    waves: 1,
    captureSeconds: 20,
  })
  world.respawn = true
  world.respawnDelay = 2.5
  world.respawnPlayers = true

  const spawns = map.playerSpawns
  const botSpawns = map.botSpawns
  players.slice(0, ONLINE_MAX_HUMANS).forEach((player, index) => {
    const point =
      index < spawns.length
        ? spawns[index]
        : botSpawns[(index - spawns.length) % botSpawns.length]
    // Each human has its own team so everyone is hostile to everyone else.
    const tank = spawnPlayer(
      world,
      index,
      point,
      { weapons: WEAPON_ORDER, skin: null, boosters: [] },
      100 + index,
    )
    tank.name = player.name
    tank.ammo = startingAmmo()
  })

  const botCount = Math.max(0, ONLINE_TOTAL_TANKS - Math.min(players.length, ONLINE_MAX_HUMANS))
  const profile = DIFFICULTY[ONLINE_DIFFICULTY]
  for (let i = 0; i < botCount; i++) {
    spawnBot(world, ONLINE_DIFFICULTY, pickBotSpawn(world, 220), profile, i)
  }

  // Guarantee one repair and one ammo crate so every arena opens with recoverable resources.
  const guaranteed = ['health', 'ammo'] as const
  map.pickupPoints.forEach((point, index) => {
    const kind = guaranteed[index] ?? randomPickupKind(world)
    addPickup(world, kind, point.x, point.y)
  })

  return {
    world,
    players: players.slice(0, ONLINE_MAX_HUMANS),
    tick: 0,
    finished: false,
    winnerTankId: null,
    winnerPlayerId: null,
    winnerName: '',
    sfx: [],
  }
}

/** Host-side fixed-step update using the main game engine systems. */
export function stepOnlineMatch(
  match: OnlineMatch,
  controlsByIndex: Map<number, PlayerControls>,
  dt: number,
): void {
  if (match.finished) return
  const w = match.world
  const step = Math.min(0.05, Math.max(0, dt))
  match.tick += 1

  w.shake = Math.max(0, w.shake - step * 24)
  w.hitFlash = Math.max(0, w.hitFlash - step * 1.6)
  w.messageTimer = Math.max(0, w.messageTimer - step)
  if (w.messageTimer === 0) w.message = ''

  if (w.countdown > 0) {
    w.countdown = Math.max(0, w.countdown - step)
    if (w.countdown === 0) {
      w.message = 'ENGAGE'
      w.messageTimer = 1
    }
    updateParticles(w, step)
    collectSfx(match)
    return
  }

  w.time += step

  for (const tank of w.tanks) {
    if (!tank.alive) {
      tickTank(tank, step)
      continue
    }
    const controls =
      tank.playerIndex !== null
        ? controlsByIndex.get(tank.playerIndex) ?? EMPTY_CONTROLS
        : sampleBot(w, tank, step)
    applyControls(w, tank, controls, step)
    if (controls.fire) updateFiring(w, tank, controls)
  }

  stepTanks(w, step)
  updateProjectiles(w, step)
  updatePickups(w, step)
  updateParticles(w, step)
  updatePickupSpawner(w, step)
  updateRespawns(w)
  checkMatchEnd(match)
  collectSfx(match)
}

function collectSfx(match: OnlineMatch): void {
  if (match.world.events.length === 0) return
  match.sfx.push(...match.world.events)
  if (match.sfx.length > 24) match.sfx.splice(0, match.sfx.length - 24)
  match.world.events.length = 0
}

function updatePickupSpawner(world: World, dt: number): void {
  world.pickupTimer -= dt
  if (world.pickupTimer > 0) return
  world.pickupTimer = 9
  if (world.pickups.length >= 7) return

  const points = world.map.pickupPoints
  for (let attempt = 0; attempt < 6; attempt++) {
    const point = points[Math.floor(world.rng.next() * points.length)]
    if (!isPointFree(world, point.x, point.y, 22)) continue
    const occupied = world.pickups.some(
      (p) => Math.hypot(p.x - point.x, p.y - point.y) < 26,
    )
    if (occupied) continue
    addPickup(world, randomPickupKind(world), point.x, point.y)
    return
  }
}

function updateRespawns(world: World): void {
  for (const tank of world.tanks) {
    if (tank.alive || tank.respawnAt === null || world.time < tank.respawnAt) continue
    const point =
      tank.playerIndex !== null
        ? world.map.playerSpawns[tank.playerIndex % world.map.playerSpawns.length]
        : pickBotSpawn(world, 200)
    resetTank(tank, point)
    ring(world, tank.x, tank.y, 34, tank.color, 0.5)
  }
}

function checkMatchEnd(match: OnlineMatch): void {
  if (match.finished) return
  const winner = match.world.tanks.find((tank) => tank.kills >= ONLINE_TARGET_KILLS)
  if (!winner) return
  match.finished = true
  match.winnerTankId = winner.id
  match.winnerPlayerId =
    winner.playerIndex !== null
      ? match.players[winner.playerIndex]?.id ?? null
      : null
  match.winnerName = winner.name
  match.world.message = `${winner.name.toUpperCase()} WINS`
  match.world.messageTimer = 4
  match.sfx.push('win')
}

/** Remove a human who left mid-match; bots keep the fight going. */
export function removeOnlinePlayer(match: OnlineMatch, playerId: PlayerId): void {
  const index = match.players.findIndex((player) => player.id === playerId)
  if (index < 0) return
  const tank = match.world.tanks.find((t) => t.playerIndex === index)
  match.players = match.players.filter((player) => player.id !== playerId)
  if (!tank) return
  const removedId = tank.id
  match.world.tanks = match.world.tanks.filter((t) => t.id !== removedId)
  match.world.projectiles = match.world.projectiles.filter(
    (p) => p.ownerId !== removedId,
  )
}

function playerHud(tank: Tank): PlayerHud {
  const weapons: WeaponHud[] = tank.weapons.map((id) => ({
    id,
    ammo: Number.isFinite(tank.ammo[id]) ? tank.ammo[id] : null,
  }))
  return {
    index: tank.playerIndex ?? 0,
    name: tank.name,
    color: tank.color,
    hp: Math.max(0, Math.round(tank.hp)),
    maxHp: tank.maxHp,
    alive: tank.alive,
    weapon: tank.weapon,
    ammo: Number.isFinite(tank.ammo[tank.weapon]) ? tank.ammo[tank.weapon] : null,
    weapons,
    overdrive: tank.overdriveCooldown <= 0 ? 1 : 1 - tank.overdriveCooldown / 6.5,
    kills: tank.kills,
    shield: tank.shield > 0,
    damageBoost: tank.damageBoost > 0,
    speedBoost: tank.speedBoost > 0,
    armorBoost: tank.armorBoost > 0,
  }
}

export function onlineHud(
  world: World,
  winnerName: string,
  finished: boolean,
  countdown: number,
): HudSnapshot {
  const humans = world.tanks
    .filter((tank) => tank.playerIndex !== null)
    .sort((a, b) => (a.playerIndex ?? 0) - (b.playerIndex ?? 0))
  const botsAlive = world.tanks.filter((tank) => tank.isBot && tank.alive).length
  const leader = [...humans].sort((a, b) => b.kills - a.kills)[0]
  return {
    status: 'playing',
    paused: false,
    countdown,
    objective: 'deathmatch',
    detail: finished
      ? `${winnerName} wins`
      : `First to ${ONLINE_TARGET_KILLS} kills · ${botsAlive} hostiles`,
    progress: finished
      ? 1
      : Math.min(1, (leader?.kills ?? 0) / ONLINE_TARGET_KILLS),
    time: world.time,
    enemies: botsAlive,
    wave: 0,
    wavesTotal: 1,
    message: world.messageTimer > 0 && world.message !== '' ? world.message : null,
    players: humans.map(playerHud),
    score: 0,
    kills: humans.reduce((sum, tank) => sum + tank.kills, 0),
    coins: 0,
    boss: null,
    flags: [],
  }
}

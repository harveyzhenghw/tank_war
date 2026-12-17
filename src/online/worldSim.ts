import type { MapDef, PlayerControls, SfxName, Tank, World } from '../engine/types'
import { EMPTY_CONTROLS } from '../engine/types'
import type { Vec2 } from '../engine/math'
import type { HudSnapshot, PlayerHud, WeaponHud } from '../engine/api'
import { getMap } from '../data/maps'
import { WEAPON_ORDER, startingAmmo } from '../data/weapons'
import {
  addPickup,
  createWorld,
  isPointFree,
  pickBotSpawn,
  randomPickupKind,
  resetTank,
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
import {
  DEFAULT_ONLINE_CONFIG,
  ONLINE_MODE_LABEL,
  onlineRules,
  type OnlineConfig,
} from './config'

/** Human-only online matches: 2–4 players, no bots. */
export const ONLINE_MAP_ID = DEFAULT_ONLINE_CONFIG.mapId
export const ONLINE_DIFFICULTY = 'normal'
export const ONLINE_TARGET_KILLS = DEFAULT_ONLINE_CONFIG.targetKills
export const ONLINE_MAX_HUMANS = 4
export const ONLINE_FIXED_STEP = 1 / 60

const ROUND_BREAK = 3
const COUNTDOWN = 2.5

export interface OnlinePlayer {
  id: PlayerId
  name: string
}

export interface OnlineMatch {
  world: World
  players: OnlinePlayer[]
  config: OnlineConfig
  tick: number
  round: number
  roundDelay: number
  roundWins: number[]
  finished: boolean
  winnerTankId: number | null
  winnerPlayerId: PlayerId | null
  winnerTeam: number | null
  winnerName: string
  /** Sound events raised since the last snapshot. */
  sfx: SfxName[]
}

function spawnPointFor(map: MapDef, index: number): Vec2 {
  if (index < map.playerSpawns.length) return map.playerSpawns[index]
  return map.botSpawns[(index - map.playerSpawns.length) % map.botSpawns.length]
}

function teamFor(config: OnlineConfig, index: number): number {
  return config.mode === 'team' ? index % 2 : 100 + index
}

function teamName(team: number): string {
  return team === 0 ? 'Team A' : 'Team B'
}

export function createOnlineMatch(
  players: OnlinePlayer[],
  seed: number = Math.floor(Math.random() * 1_000_000_000),
  config: OnlineConfig = DEFAULT_ONLINE_CONFIG,
): OnlineMatch {
  const map = getMap(config.mapId) ?? getMap(ONLINE_MAP_ID)
  const world = createWorld(map, {
    objective: 'deathmatch',
    difficulty: ONLINE_DIFFICULTY,
    seed,
    waves: 1,
    captureSeconds: 20,
  })
  const lives = config.mode === 'elimination'
  world.respawn = !lives
  world.respawnDelay = 2.5
  world.respawnPlayers = !lives

  const humans = players.slice(0, ONLINE_MAX_HUMANS)
  humans.forEach((player, index) => {
    const tank = spawnPlayer(
      world,
      index,
      spawnPointFor(map, index),
      { weapons: WEAPON_ORDER, skin: null, boosters: [] },
      teamFor(config, index),
    )
    tank.name = player.name
    tank.ammo = startingAmmo()
  })

  // Guarantee one repair and one ammo crate so every arena opens with recoverable resources.
  const guaranteed = ['health', 'ammo'] as const
  map.pickupPoints.forEach((point, index) => {
    const kind = guaranteed[index] ?? randomPickupKind(world)
    addPickup(world, kind, point.x, point.y)
  })

  world.countdown = COUNTDOWN
  world.message = ONLINE_MODE_LABEL[config.mode].toUpperCase()
  world.messageTimer = 2

  return {
    world,
    players: humans,
    config,
    tick: 0,
    round: 1,
    roundDelay: 0,
    roundWins: humans.map(() => 0),
    finished: false,
    winnerTankId: null,
    winnerPlayerId: null,
    winnerTeam: null,
    winnerName: '',
    sfx: [],
  }
}

function startNextRound(match: OnlineMatch): void {
  const w = match.world
  w.projectiles = []
  w.tanks.forEach((_, index) => {
    const tank = w.tanks[index]
    if (tank) resetTank(tank, spawnPointFor(w.map, index))
  })
  w.countdown = COUNTDOWN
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

  if (match.roundDelay > 0) {
    match.roundDelay = Math.max(0, match.roundDelay - step)
    if (match.roundDelay === 0) startNextRound(match)
    updateParticles(w, step)
    collectSfx(match)
    return
  }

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
      (p) => Math.hypot(p.x - point.x, point.y - point.y) < 26,
    )
    if (occupied) continue
    addPickup(world, randomPickupKind(world), point.x, point.y)
    return
  }
}

function updateRespawns(world: World): void {
  for (const tank of world.tanks) {
    if (tank.alive || tank.respawnAt === null || world.time < tank.respawnAt) continue
    const index = tank.playerIndex
    const point =
      index !== null
        ? index < world.map.playerSpawns.length
          ? world.map.playerSpawns[index]
          : world.map.botSpawns[(index - world.map.playerSpawns.length) % world.map.botSpawns.length]
        : pickBotSpawn(world, 200)
    resetTank(tank, point)
    ring(world, tank.x, tank.y, 34, tank.color, 0.5)
  }
}

function awardRound(match: OnlineMatch, winner: Tank | null): void {
  const w = match.world
  if (winner && winner.playerIndex !== null) {
    match.roundWins[winner.playerIndex] = (match.roundWins[winner.playerIndex] ?? 0) + 1
  }
  if (match.roundWins.some((wins) => wins >= match.config.rounds)) {
    match.finished = true
    if (winner) {
      match.winnerTankId = winner.id
      match.winnerPlayerId =
        winner.playerIndex !== null ? match.players[winner.playerIndex]?.id ?? null : null
      match.winnerName = winner.name
      w.message = `${winner.name.toUpperCase()} WINS`
    } else {
      match.winnerName = 'Draw'
      w.message = 'MATCH DRAWN'
    }
    w.messageTimer = 4
    match.sfx.push('win')
    return
  }

  match.round += 1
  match.roundDelay = ROUND_BREAK
  w.message = winner
    ? `${winner.name.toUpperCase()} WINS ROUND ${match.round - 1}`
    : 'ROUND DRAWN'
  w.messageTimer = 2.5
  match.sfx.push('wave')
}

function checkMatchEnd(match: OnlineMatch): void {
  if (match.finished) return
  const w = match.world
  const target = match.config.targetKills

  if (match.config.mode === 'elimination') {
    const alive = w.tanks.filter((tank) => tank.alive)
    if (alive.length > 1) return
    awardRound(match, alive[0] ?? null)
    return
  }

  if (match.config.mode === 'team') {
    const kills = [0, 0]
    for (const tank of w.tanks) {
      if (tank.playerIndex === null) continue
      const team = tank.team
      if (team === 0 || team === 1) kills[team] += tank.kills
    }
    const winningTeam = kills.findIndex((total) => total >= target)
    if (winningTeam < 0) return
    match.finished = true
    match.winnerTeam = winningTeam
    match.winnerName = teamName(winningTeam)
    w.message = `${teamName(winningTeam).toUpperCase()} WINS`
    w.messageTimer = 4
    match.sfx.push('win')
    return
  }

  const winner = w.tanks.find((tank) => tank.kills >= target)
  if (!winner) return
  match.finished = true
  match.winnerTankId = winner.id
  match.winnerPlayerId =
    winner.playerIndex !== null ? match.players[winner.playerIndex]?.id ?? null : null
  match.winnerName = winner.name
  w.message = `${winner.name.toUpperCase()} WINS`
  w.messageTimer = 4
  match.sfx.push('win')
}

/** Remove a human who left mid-match; the remaining players keep going. */
export function removeOnlinePlayer(match: OnlineMatch, playerId: PlayerId): void {
  const index = match.players.findIndex((player) => player.id === playerId)
  if (index < 0) return
  const tank = match.world.tanks.find((t) => t.playerIndex === index)
  match.players = match.players.filter((player) => player.id !== playerId)
  match.roundWins.splice(index, 1)
  // Keep playerIndex contiguous so input routing and HUD lookup stay aligned.
  for (const survivor of match.world.tanks) {
    if (survivor.playerIndex !== null && survivor.playerIndex > index) {
      survivor.playerIndex -= 1
    }
  }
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

export interface OnlineHudContext {
  config?: OnlineConfig
  round?: number
  rounds?: number
  roundWins?: number[]
  winnerTeam?: number | null
}

export function onlineHud(
  world: World,
  winnerName: string,
  finished: boolean,
  countdown: number,
  context: OnlineHudContext = {},
): HudSnapshot {
  const config = context.config ?? DEFAULT_ONLINE_CONFIG
  const humans = world.tanks
    .filter((tank) => tank.playerIndex !== null)
    .sort((a, b) => (a.playerIndex ?? 0) - (b.playerIndex ?? 0))
  const leader = [...humans].sort((a, b) => b.kills - a.kills)[0]
  const teamKills = [0, 0]
  for (const tank of humans) {
    const team = tank.team
    if (team === 0 || team === 1) teamKills[team] += tank.kills
  }
  const wins = context.roundWins ?? humans.map(() => 0)
  const leadingWins = Math.max(0, ...wins)

  let detail = onlineRules(config)
  let progress: number
  if (finished) {
    detail =
      config.mode === 'team' && context.winnerTeam !== null && context.winnerTeam !== undefined
        ? `${teamName(context.winnerTeam)} wins`
        : `${winnerName} wins`
    progress = 1
  } else if (config.mode === 'team') {
    detail = `${teamName(0)} ${teamKills[0]} · ${teamName(1)} ${teamKills[1]} · first to ${config.targetKills}`
    progress = Math.min(1, Math.max(teamKills[0], teamKills[1]) / config.targetKills)
  } else if (config.mode === 'elimination') {
    const round = context.round ?? 1
    const rounds = context.rounds ?? config.rounds
    detail = `Round ${round}/${rounds} · ${leadingWins} win${leadingWins === 1 ? '' : 's'} to lead`
    progress = Math.min(1, leadingWins / rounds)
  } else {
    progress = Math.min(1, (leader?.kills ?? 0) / config.targetKills)
  }

  return {
    status: 'playing',
    paused: false,
    countdown,
    objective: 'deathmatch',
    detail,
    progress,
    time: world.time,
    enemies: 0,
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

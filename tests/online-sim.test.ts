import { describe, expect, it } from 'vitest'
import type { PlayerControls } from '../src/engine/types'
import { EMPTY_CONTROLS } from '../src/engine/types'
import { WEAPON_ORDER } from '../src/data/weapons'
import { BOT_AMMO } from '../src/data/balance'
import { addPickup } from '../src/engine/world'
import {
  ONLINE_FIXED_STEP,
  ONLINE_TARGET_KILLS,
  ONLINE_TOTAL_TANKS,
  createOnlineMatch,
  onlineHud,
  removeOnlinePlayer,
  stepOnlineMatch,
  type OnlinePlayer,
} from '../src/online/worldSim'
import {
  PROTOCOL_VERSION,
  createStartMessage,
  parseNetMessage,
  serializeSnapshot,
  serializeSnapshotCompact,
} from '../src/online/protocol'
import { applySnapshot, createViewWorld, extrapolateWorld } from '../src/online/view'

const ROSTER: OnlinePlayer[] = [
  { id: 'p-one', name: 'Host' },
  { id: 'p-two', name: 'Guest' },
]

function controls(overrides: Partial<PlayerControls> = {}): PlayerControls {
  return { ...EMPTY_CONTROLS, ...overrides }
}

function run(
  match: ReturnType<typeof createOnlineMatch>,
  byIndex: Map<number, PlayerControls>,
  seconds: number,
): void {
  const steps = Math.ceil(seconds / ONLINE_FIXED_STEP)
  for (let i = 0; i < steps; i++) stepOnlineMatch(match, byIndex, ONLINE_FIXED_STEP)
}

describe('online match simulation (main engine)', () => {
  it('fills the arena like skirmish: humans, bots, weapons and pickups', () => {
    const match = createOnlineMatch(ROSTER, 5)
    const humans = match.world.tanks.filter((tank) => tank.playerIndex !== null)
    const bots = match.world.tanks.filter((tank) => tank.isBot)

    expect(humans).toHaveLength(2)
    expect(bots).toHaveLength(ONLINE_TOTAL_TANKS - 2)
    expect(humans[0].name).toBe('Host')
    expect(humans[0].weapons).toEqual(WEAPON_ORDER)
    expect(humans[0].ammo.cannon).toBe(Number.POSITIVE_INFINITY)
    expect(humans[0].ammo.rocket).toBeGreaterThan(0)

    for (const bot of bots) {
      for (const id of bot.weapons) {
        expect(bot.ammo[id]).toBe(BOT_AMMO)
      }
    }

    const kinds = match.world.pickups.map((pickup) => pickup.kind)
    expect(kinds).toContain('health')
    expect(kinds).toContain('ammo')
  })

  it('freezes tanks during the countdown and moves them after it', () => {
    const match = createOnlineMatch(ROSTER, 5)
    const human = match.world.tanks.find((tank) => tank.playerIndex === 0)!
    const startX = human.x
    const byIndex = new Map<number, PlayerControls>([
      [0, controls({ moveX: 1 })],
    ])

    run(match, byIndex, 1)
    expect(match.world.time).toBe(0)
    expect(human.x).toBe(startX)

    run(match, byIndex, 3)
    expect(match.world.time).toBeGreaterThan(0)
    expect(human.x).not.toBe(startX)
  })

  it('uses human ammo for non-cannon weapons while cannon stays unlimited', () => {
    const match = createOnlineMatch(ROSTER, 5)
    run(match, new Map(), 3.2)
    const human = match.world.tanks.find((tank) => tank.playerIndex === 0)!
    const rockets = human.ammo.rocket
    human.weapon = 'rocket'
    human.cooldown = 0
    human.turretAngle = 0

    let fired = 0
    for (let i = 0; i < 600 && human.ammo.rocket > 0; i++) {
      human.cooldown = 0
      stepOnlineMatch(
        match,
        new Map([[0, controls({ fire: true, aimTarget: { x: human.x + 300, y: human.y } })]]),
        ONLINE_FIXED_STEP,
      )
      fired += 1
      // Clear projectiles so the arena stays stable for the ammo count check.
      match.world.projectiles = []
    }
    expect(human.ammo.rocket).toBeLessThan(rockets)
    expect(human.ammo.rocket).toBe(0)
    expect(fired).toBeGreaterThan(0)

    // The cannon never runs out.
    human.weapon = 'cannon'
    human.cooldown = 0
    stepOnlineMatch(
      match,
      new Map([[0, controls({ fire: true, aimTarget: { x: human.x + 300, y: human.y } })]]),
      ONLINE_FIXED_STEP,
    )
    expect(match.world.projectiles.length).toBeGreaterThan(0)
    expect(human.ammo.cannon).toBe(Number.POSITIVE_INFINITY)
  })

  it('lets an ammo pickup refill a human supply', () => {
    const match = createOnlineMatch(ROSTER, 5)
    run(match, new Map(), 3.2)
    const human = match.world.tanks.find((tank) => tank.playerIndex === 0)!
    human.ammo.rocket = 0
    human.ammo.mg = 0
    addPickup(match.world, 'ammo', human.x, human.y)
    stepOnlineMatch(match, new Map(), ONLINE_FIXED_STEP)
    expect(human.ammo.rocket).toBeGreaterThan(0)
    expect(human.ammo.mg).toBeGreaterThan(0)
  })

  it('ends the match when any tank reaches the kill target', () => {
    const match = createOnlineMatch(ROSTER, 5)
    run(match, new Map(), 3.2)
    const human = match.world.tanks.find((tank) => tank.playerIndex === 1)!
    human.kills = ONLINE_TARGET_KILLS

    stepOnlineMatch(match, new Map(), ONLINE_FIXED_STEP)
    expect(match.finished).toBe(true)
    expect(match.winnerPlayerId).toBe('p-two')
    expect(match.winnerName).toBe('Guest')
  })

  it('reports weapons, ammo and kills in the HUD snapshot', () => {
    const match = createOnlineMatch(ROSTER, 5)
    const hud = onlineHud(match.world, '', false, match.world.countdown)
    expect(hud.players).toHaveLength(2)
    expect(hud.objective).toBe('deathmatch')
    const panel = hud.players[0]
    expect(panel.weapons.map((weapon) => weapon.id)).toEqual(WEAPON_ORDER)
    expect(panel.weapons.find((weapon) => weapon.id === 'cannon')!.ammo).toBeNull()
    expect(panel.weapons.find((weapon) => weapon.id === 'rocket')!.ammo).toBeGreaterThan(0)
  })

  it('removes a human who leaves mid-match', () => {
    const match = createOnlineMatch(ROSTER, 5)
    const before = match.world.tanks.length
    removeOnlinePlayer(match, 'p-two')
    expect(match.players).toHaveLength(1)
    expect(match.world.tanks).toHaveLength(before - 1)
    expect(match.world.tanks.some((tank) => tank.playerIndex === 1)).toBe(false)
  })
})

describe('online protocol', () => {
  it('round-trips a snapshot', () => {
    const match = createOnlineMatch(ROSTER, 5)
    run(match, new Map(), 1)
    const snapshot = serializeSnapshot(match, { 'p-one': 42 })
    const parsed = parseNetMessage(snapshot)
    expect(parsed).toEqual(snapshot)
  })

  it('expands a compact snapshot into the validated object form', () => {
    const match = createOnlineMatch(ROSTER, 5)
    match.world.tanks[0].hp = 70
    run(match, new Map(), 0.5)

    const compact = serializeSnapshotCompact(match, { 'p-two': 12 })
    expect(Array.isArray(compact.k)).toBe(true)
    const parsed = parseNetMessage(compact)
    expect(parsed).toEqual(parseNetMessage(serializeSnapshot(match, { 'p-two': 12 })))
    expect(JSON.stringify(compact).length).toBeLessThan(64_000)
  })

  it('round-trips a start message with map and seed', () => {
    const message = createStartMessage(ROSTER, 'downtown', 1234)
    expect(parseNetMessage(message)).toEqual(message)
  })

  it('rejects wrong versions and malformed messages', () => {
    expect(parseNetMessage(null)).toBeNull()
    expect(parseNetMessage('{not json')).toBeNull()
    expect(
      parseNetMessage({
        t: 'input',
        v: PROTOCOL_VERSION - 1,
        seq: 1,
        moveX: 0,
        moveY: 0,
        fire: false,
        aimX: 1,
        aimY: 1,
        steerMode: 'assisted',
        turretTurn: 0,
        overdrive: false,
        cycle: 0,
        selectWeapon: null,
      }),
    ).toBeNull()
    expect(parseNetMessage({ t: 'snap', v: PROTOCOL_VERSION, tick: -1 })).toBeNull()
  })

  it('clamps analog input and keeps weapon selection fields', () => {
    const parsed = parseNetMessage({
      t: 'input',
      v: PROTOCOL_VERSION,
      seq: 7,
      moveX: 4,
      moveY: -4,
      fire: true,
      aimX: 10_000,
      aimY: -10_000,
      steerMode: 'tank',
      turretTurn: -4,
      overdrive: true,
      cycle: 1,
      selectWeapon: 'rocket',
    })
    expect(parsed?.t).toBe('input')
    if (parsed?.t === 'input') {
      expect(parsed.moveX).toBe(1)
      expect(parsed.moveY).toBe(-1)
      expect(parsed.turretTurn).toBe(-1)
      expect(parsed.overdrive).toBe(true)
      expect(parsed.cycle).toBe(1)
      expect(parsed.selectWeapon).toBe('rocket')
    }
  })
})

describe('online view world', () => {
  it('applies a snapshot and removes details the renderer cannot use', () => {
    const match = createOnlineMatch(ROSTER, 5)
    run(match, new Map(), 3.2)
    const snapshot = parseNetMessage(serializeSnapshot(match, {}))
    expect(snapshot?.t).toBe('snap')
    if (snapshot?.t !== 'snap') return

    const view = createViewWorld('downtown')
    applySnapshot(view, snapshot)
    expect(view.tanks).toHaveLength(match.world.tanks.length)
    expect(view.obstacles.length).toBe(match.world.obstacles.length)
    expect(view.map.id).toBe('downtown')
    expect(view.particles).toHaveLength(0)

    const tank = view.tanks.find((t) => t.alive)!
    const x = tank.x
    extrapolateWorld(view, 0.05)
    expect(tank.x).toBeCloseTo(x + tank.vx * 0.05, 1)
  })
})

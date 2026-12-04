import { describe, expect, it } from 'vitest'
import {
  FIXED_STEP,
  FIRE_COOLDOWN,
  MATCH_WINS,
  createInitialState,
  reconcileTank,
  removePlayer,
  resetRound,
  resolveTankWalls,
  stepMatch,
  stepTank,
  type MatchPlayer,
  type MatchState,
  type PlayerInput,
  type TankState,
} from '../src/sim/arena'
import {
  PROTOCOL_VERSION,
  parseNetMessage,
  serializeSnapshot,
  serializeSnapshotCompact,
} from '../src/online/protocol'

const ROSTER: MatchPlayer[] = [
  { id: 'p-one', name: 'Host' },
  { id: 'p-two', name: 'Guest' },
]

const FOUR: MatchPlayer[] = [
  { id: 'p-one', name: 'Alpha' },
  { id: 'p-two', name: 'Bravo' },
  { id: 'p-three', name: 'Charlie' },
  { id: 'p-four', name: 'Delta' },
]

function input(overrides: Partial<PlayerInput> = {}): PlayerInput {
  return {
    seq: 1,
    moveX: 0,
    moveY: 0,
    fire: false,
    aimX: 800,
    aimY: 300,
    steerMode: 'assisted',
    turretTurn: 0,
    ...overrides,
  }
}

function inputsFor(
  ids: readonly string[],
  overrides: Record<string, Partial<PlayerInput>> = {},
): Record<string, PlayerInput> {
  const map: Record<string, PlayerInput> = {}
  for (const id of ids) map[id] = input(overrides[id])
  return map
}

function readyState(players: MatchPlayer[] = ROSTER): MatchState {
  const state = createInitialState(players)
  state.phase = 'playing'
  state.countdown = 0
  return state
}

describe('online arena simulation', () => {
  it('starts with a countdown and freezes hull movement until it ends', () => {
    const state = createInitialState(ROSTER)
    const startX = state.players['p-one'].tank.x

    stepMatch(
      state,
      inputsFor(['p-one', 'p-two'], { 'p-one': { moveX: 1 } }),
      FIXED_STEP,
    )

    expect(state.phase).toBe('countdown')
    expect(state.players['p-one'].tank.x).toBe(startX)

    for (let i = 0; i < 200; i++) {
      stepMatch(state, inputsFor(['p-one', 'p-two']), FIXED_STEP)
    }

    expect(state.phase).toBe('playing')
    expect(state.countdown).toBe(0)
  })

  it('assisted drive steers the hull toward the stick direction', () => {
    const state = readyState()
    const startX = state.players['p-one'].tank.x

    for (let i = 0; i < 60; i++) {
      stepMatch(
        state,
        inputsFor(['p-one', 'p-two'], { 'p-one': { moveX: 1 } }),
        FIXED_STEP,
      )
    }

    const tank = state.players['p-one'].tank
    expect(tank.x).toBeGreaterThan(startX + 100)
    expect(tank.y).toBeCloseTo(300, 0)

    const angle = tank.hullAngle
    for (let i = 0; i < 30; i++) {
      stepMatch(
        state,
        inputsFor(['p-one', 'p-two'], { 'p-one': { moveY: 1 } }),
        FIXED_STEP,
      )
    }
    expect(tank.hullAngle).toBeGreaterThan(angle)
  })

  it('reverses instead of spinning when the stick points behind the hull', () => {
    const state = readyState()
    const tank = state.players['p-one'].tank
    tank.x = 200
    tank.y = 150
    tank.hullAngle = 0
    const startX = tank.x

    for (let i = 0; i < 45; i++) {
      stepMatch(
        state,
        inputsFor(['p-one', 'p-two'], { 'p-one': { moveX: -1 } }),
        FIXED_STEP,
      )
    }

    expect(tank.x).toBeLessThan(startX - 40)
    expect(Math.abs(tank.hullAngle)).toBeLessThan(0.2)
  })

  it('classic tank mode uses throttle and independent hull steering', () => {
    const state = readyState()
    const tank = state.players['p-one'].tank
    const startX = tank.x

    for (let i = 0; i < 60; i++) {
      stepMatch(
        state,
        inputsFor(['p-one', 'p-two'], { 'p-one': { moveY: 1, steerMode: 'tank' } }),
        FIXED_STEP,
      )
    }

    expect(tank.x).toBeGreaterThan(startX + 100)
    expect(tank.y).toBeCloseTo(300, 0)

    const angle = tank.hullAngle
    for (let i = 0; i < 30; i++) {
      stepMatch(
        state,
        inputsFor(['p-one', 'p-two'], { 'p-one': { moveX: 1, steerMode: 'tank' } }),
        FIXED_STEP,
      )
    }
    expect(tank.hullAngle).toBeGreaterThan(angle)
  })

  it('blocks tanks against arena walls', () => {
    const state = readyState()
    const tank = state.players['p-one'].tank
    tank.x = 280
    tank.y = 300
    tank.hullAngle = 0

    for (let i = 0; i < 180; i++) {
      stepMatch(
        state,
        inputsFor(['p-one', 'p-two'], { 'p-one': { moveX: 1 } }),
        FIXED_STEP,
      )
    }

    expect(tank.x).toBeLessThanOrEqual(313)
    expect(tank.y).toBeGreaterThan(200)
  })

  it('fires at most once per cooldown window', () => {
    const state = readyState()
    const tank = state.players['p-one'].tank
    tank.turretAngle = Math.PI / 2

    stepMatch(
      state,
      inputsFor(['p-one', 'p-two'], { 'p-one': { fire: true, aimX: 110, aimY: 600 } }),
      FIXED_STEP,
    )
    expect(state.bullets).toHaveLength(1)
    expect(tank.cooldown).toBeCloseTo(FIRE_COOLDOWN, 2)

    stepMatch(
      state,
      inputsFor(['p-one', 'p-two'], { 'p-one': { fire: true, aimX: 110, aimY: 600 } }),
      FIXED_STEP,
    )
    expect(state.bullets).toHaveLength(1)

    for (let i = 0; i < 40; i++) {
      stepMatch(
        state,
        inputsFor(['p-one', 'p-two'], { 'p-one': { aimX: 110, aimY: 600 } }),
        FIXED_STEP,
      )
    }
    stepMatch(
      state,
      inputsFor(['p-one', 'p-two'], { 'p-one': { fire: true, aimX: 110, aimY: 600 } }),
      FIXED_STEP,
    )
    expect(state.bullets.length).toBeGreaterThanOrEqual(1)
  })

  it('deals 25 damage and declares the shooter the round winner at 0 HP', () => {
    const state = readyState()
    const shooter = state.players['p-one'].tank
    const target = state.players['p-two'].tank
    shooter.x = 110
    shooter.y = 300
    shooter.turretAngle = 0
    target.x = 250
    target.y = 300
    target.hp = 25

    stepMatch(
      state,
      inputsFor(['p-one', 'p-two'], { 'p-one': { fire: true, aimX: 250, aimY: 300 } }),
      FIXED_STEP,
    )
    expect(state.bullets).toHaveLength(1)

    for (let i = 0; i < 30 && state.phase === 'playing'; i++) {
      stepMatch(
        state,
        inputsFor(['p-one', 'p-two'], { 'p-one': { aimX: 250, aimY: 300 } }),
        FIXED_STEP,
      )
    }

    expect(target.hp).toBe(0)
    expect(target.alive).toBe(false)
    expect(state.phase).toBe('roundOver')
    expect(state.winner).toBe('p-one')
    expect(state.players['p-one'].wins).toBe(1)
  })

  it('keeps a three-player round alive after the first kill', () => {
    const state = readyState(FOUR)
    const shooter = state.players['p-one'].tank
    const target = state.players['p-two'].tank
    shooter.x = 110
    shooter.y = 300
    shooter.turretAngle = 0
    target.x = 250
    target.y = 300
    target.hp = 25

    stepMatch(
      state,
      inputsFor(['p-one', 'p-two', 'p-three', 'p-four'], {
        'p-one': { fire: true, aimX: 250, aimY: 300 },
      }),
      FIXED_STEP,
    )
    for (let i = 0; i < 30 && state.phase === 'playing'; i++) {
      stepMatch(
        state,
        inputsFor(['p-one', 'p-two', 'p-three', 'p-four'], {
          'p-one': { aimX: 250, aimY: 300 },
        }),
        FIXED_STEP,
      )
    }

    expect(target.alive).toBe(false)
    expect(state.phase).toBe('playing')
    expect(state.winner).toBeNull()
    expect(state.players['p-one'].wins).toBe(0)
  })

  it('ends the match when a player reaches three round wins', () => {
    const state = readyState()
    const shooter = state.players['p-one'].tank
    const target = state.players['p-two'].tank
    shooter.x = 110
    shooter.y = 300
    shooter.turretAngle = 0
    target.x = 250
    target.y = 300
    target.hp = 25
    state.players['p-one'].wins = MATCH_WINS - 1

    stepMatch(
      state,
      inputsFor(['p-one', 'p-two'], { 'p-one': { fire: true, aimX: 250, aimY: 300 } }),
      FIXED_STEP,
    )
    for (let i = 0; i < 30 && state.phase === 'playing'; i++) {
      stepMatch(
        state,
        inputsFor(['p-one', 'p-two'], { 'p-one': { aimX: 250, aimY: 300 } }),
        FIXED_STEP,
      )
    }

    expect(state.phase).toBe('matchOver')
    expect(state.matchWinner).toBe('p-one')
    expect(state.players['p-one'].wins).toBe(MATCH_WINS)
  })

  it('preserves round wins while resetting positions and health', () => {
    const state = readyState()
    const loser = state.players['p-two'].tank
    loser.hp = 0
    loser.alive = false
    state.phase = 'roundOver'
    state.winner = 'p-one'
    state.players['p-one'].wins = 3
    state.bullets.push({
      id: 'p-one-1',
      owner: 'p-one',
      x: 400,
      y: 300,
      vx: 480,
      vy: 0,
      life: 1,
    })

    resetRound(state)

    expect(state.phase).toBe('countdown')
    expect(state.winner).toBeNull()
    expect(state.players['p-one'].wins).toBe(3)
    expect(state.players['p-one'].tank.hp).toBe(100)
    expect(state.players['p-two'].tank.hp).toBe(100)
    expect(state.players['p-two'].tank.alive).toBe(true)
    expect(state.players['p-one'].tank.x).toBe(110)
    expect(state.players['p-two'].tank.x).toBe(690)
    expect(state.bullets).toHaveLength(0)
  })

  it('can reset the whole series for a rematch', () => {
    const state = readyState()
    state.players['p-one'].wins = 3
    state.players['p-two'].wins = 1
    state.phase = 'matchOver'
    state.matchWinner = 'p-one'

    resetRound(state, 3, true)

    expect(state.phase).toBe('countdown')
    expect(state.players['p-one'].wins).toBe(0)
    expect(state.players['p-two'].wins).toBe(0)
    expect(state.matchWinner).toBeNull()
  })

  it('removes a departed player and ends a two-player round', () => {
    const state = readyState()
    removePlayer(state, 'p-two')

    expect(state.order).toEqual(['p-one'])
    expect(state.players['p-two']).toBeUndefined()
    expect(state.phase).toBe('roundOver')
  })

  it('rotates the turret toward the aim target', () => {
    const state = readyState()
    const tank = state.players['p-one'].tank
    tank.turretAngle = 0

    for (let i = 0; i < 30; i++) {
      stepTank(tank, input({ aimX: 110, aimY: 600 }), FIXED_STEP, false)
    }

    expect(tank.turretAngle).toBeGreaterThan(Math.PI / 4)
  })

  it('is deterministic for identical inputs', () => {
    const a = readyState(FOUR)
    const b = readyState(FOUR)
    const frames = Array.from({ length: 90 }, (_, i) =>
      input({
        seq: i,
        moveX: i < 30 ? 1 : 0,
        moveY: i >= 30 && i < 50 ? 1 : 0,
        fire: i % 20 === 0,
        aimX: 300 + (i % 100),
        aimY: 300,
      }),
    )

    for (const frame of frames) {
      const frameInputs = inputsFor(['p-one', 'p-two', 'p-three', 'p-four'], {
        'p-one': frame,
      })
      stepMatch(a, frameInputs, FIXED_STEP)
      stepMatch(b, frameInputs, FIXED_STEP)
    }

    expect(b).toEqual(a)
  })

  it('replays unacknowledged inputs on top of the authoritative tank', () => {
    const state = readyState()
    const start: TankState = {
      ...state.players['p-two'].tank,
      x: 400,
      y: 150,
      hullAngle: 0,
      turretAngle: 0,
    }
    const frames = Array.from({ length: 12 }, (_, i) =>
      input({ seq: i + 1, moveX: 1, aimX: 800 - i }),
    )

    const predicted = reconcileTank(start, [state.players['p-one'].tank], frames, true)

    const manual: TankState = { ...start }
    for (const frame of frames) {
      stepTank(manual, frame, FIXED_STEP, true, true)
      resolveTankWalls(manual)
    }

    expect(predicted.x).toBeCloseTo(manual.x, 5)
    expect(predicted.y).toBeCloseTo(manual.y, 5)
    expect(predicted.hullAngle).toBeCloseTo(manual.hullAngle, 5)
  })
})

describe('online protocol', () => {
  it('round-trips a snapshot', () => {
    const state = createInitialState(ROSTER)
    state.phase = 'playing'
    state.players['p-one'].tank.muzzle = 0.05
    state.players['p-two'].wins = 2

    const snapshot = serializeSnapshot(state, { 'p-one': 42 })
    const parsed = parseNetMessage(snapshot)

    expect(parsed).toEqual(snapshot)
  })

  it('expands a compact snapshot into the validated object form', () => {
    const state = createInitialState(FOUR)
    state.phase = 'playing'
    state.players['p-three'].tank.hp = 75
    state.bullets.push({
      id: 'p-one-9',
      owner: 'p-one',
      x: 320,
      y: 300,
      vx: 480,
      vy: 0,
      life: 1.5,
    })

    const compact = serializeSnapshotCompact(state, { 'p-two': 12 })
    expect(Array.isArray(compact.p)).toBe(true)
    const parsed = parseNetMessage(compact)

    expect(parsed).toEqual(serializeSnapshot(state, { 'p-two': 12 }))
  })

  it('round-trips a four-player start message', () => {
    const message = {
      t: 'start' as const,
      v: PROTOCOL_VERSION,
      players: FOUR,
    }
    expect(parseNetMessage(message)).toEqual(message)
  })

  it('rejects malformed, wrong-version and oversized messages', () => {
    expect(parseNetMessage(null)).toBeNull()
    expect(parseNetMessage('{not json')).toBeNull()
    expect(
      parseNetMessage({
        t: 'input',
        v: 99,
        seq: 1,
        moveX: 0,
        moveY: 0,
        fire: false,
        aimX: 1,
        aimY: 1,
        steerMode: 'assisted',
        turretTurn: 0,
      }),
    ).toBeNull()
    expect(
      parseNetMessage({
        t: 'input',
        v: PROTOCOL_VERSION,
        seq: -1,
        moveX: 0,
        moveY: 0,
        fire: false,
        aimX: 1,
        aimY: 1,
        steerMode: 'assisted',
        turretTurn: 0,
      }),
    ).toBeNull()
  })

  it('validates and clamps analog input messages', () => {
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
    })

    expect(parsed?.t).toBe('input')
    if (parsed?.t === 'input') {
      expect(parsed.seq).toBe(7)
      expect(parsed.moveX).toBe(1)
      expect(parsed.moveY).toBe(-1)
      expect(parsed.steerMode).toBe('tank')
      expect(parsed.turretTurn).toBe(-1)
      expect(parsed.aimX).toBe(10_000)
      expect(parsed.aimY).toBe(-10_000)
    }
  })

  it('rejects snapshots with invalid tanks or too many bullets', () => {
    const state = createInitialState(ROSTER)
    const snapshot = serializeSnapshot(state, {})
    const badTank = {
      ...snapshot,
      players: snapshot.players.map((slot, index) =>
        index === 0 ? { ...slot, tank: { ...slot.tank, hp: -10 } } : slot,
      ),
    }
    expect(parseNetMessage(badTank)).toBeNull()

    const tooMany = {
      ...snapshot,
      bullets: Array.from({ length: 97 }, (_, i) => ({
        id: `b-${i}`,
        owner: 'p-one',
        x: 100,
        y: 100,
        vx: 1,
        vy: 1,
        life: 1,
      })),
    }
    expect(parseNetMessage(tooMany)).toBeNull()
  })
})

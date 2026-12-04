import { describe, expect, it } from 'vitest'
import {
  INTERP_TICKS,
  pushSnapshot,
  sampleSnapshots,
  type BufferedSnapshot,
} from '../src/online/interpolation'
import { FIXED_STEP, createInitialState } from '../src/sim/arena'
import type { MatchPlayer } from '../src/sim/arena'
import { serializeSnapshot } from '../src/online/protocol'

const ROSTER: MatchPlayer[] = [
  { id: 'p-one', name: 'Host' },
  { id: 'p-two', name: 'Guest' },
]

function snapshotAt(
  tick: number,
  p1X: number,
  phase: 'countdown' | 'playing' = 'playing',
) {
  const state = createInitialState(ROSTER)
  state.tick = tick
  state.phase = phase
  state.players['p-one'].tank.x = p1X
  state.players['p-two'].tank.x = 800 - p1X
  return serializeSnapshot(state, {})
}

describe('snapshot interpolation', () => {
  it('samples halfway between two buffered snapshots', () => {
    const buffer: BufferedSnapshot[] = []
    pushSnapshot(buffer, snapshotAt(10, 100), 0)
    pushSnapshot(buffer, snapshotAt(11, 200), 0)

    const renderTick = 10.5
    const now = (renderTick - 11 + INTERP_TICKS) * FIXED_STEP * 1000
    const sampled = sampleSnapshots(buffer, now)

    expect(sampled).not.toBeNull()
    expect(sampled?.players['p-one'].x).toBeCloseTo(150, 5)
    expect(sampled?.players['p-two'].x).toBeCloseTo(650, 5)
  })

  it('extrapolates a remote tank from its velocity', () => {
    const buffer: BufferedSnapshot[] = []
    const snapshot = snapshotAt(20, 300)
    const local = snapshot.players.find((slot) => slot.id === 'p-one')
    if (local) local.tank.vx = 60
    pushSnapshot(buffer, snapshot, 0)

    const aheadTicks = 3
    const now = (INTERP_TICKS + aheadTicks) * FIXED_STEP * 1000
    const sampled = sampleSnapshots(buffer, now)

    expect(sampled?.players['p-one'].x).toBeCloseTo(
      300 + 60 * aheadTicks * FIXED_STEP,
      5,
    )
  })

  it('drops history when a round restarts with a countdown', () => {
    const buffer: BufferedSnapshot[] = []
    pushSnapshot(buffer, snapshotAt(30, 400), 0)
    pushSnapshot(buffer, snapshotAt(31, 410), 0)
    expect(buffer).toHaveLength(2)

    pushSnapshot(buffer, snapshotAt(32, 110, 'countdown'), 0)

    expect(buffer).toHaveLength(1)
    expect(buffer[0].snapshot.tick).toBe(32)
  })

  it('drops history after a teleport-sized jump', () => {
    const buffer: BufferedSnapshot[] = []
    pushSnapshot(buffer, snapshotAt(40, 120), 0)
    pushSnapshot(buffer, snapshotAt(41, 600), 0)

    expect(buffer).toHaveLength(1)
    expect(
      buffer[0].snapshot.players.find((slot) => slot.id === 'p-one')?.tank.x,
    ).toBe(600)
  })

  it('ignores stale snapshots', () => {
    const buffer: BufferedSnapshot[] = []
    pushSnapshot(buffer, snapshotAt(50, 200), 0)
    pushSnapshot(buffer, snapshotAt(49, 300), 0)

    expect(buffer).toHaveLength(1)
    expect(buffer[0].snapshot.tick).toBe(50)
  })
})

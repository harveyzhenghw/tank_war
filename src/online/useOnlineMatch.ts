import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { angleDiff, clamp, fitView } from '../engine/math'
import { InputManager } from '../engine/input'
import type { KeyBinds } from '../engine/input'
import type { PlayerControls, SfxName, SteerMode } from '../engine/types'
import { EMPTY_CONTROLS } from '../engine/types'
import type { PlayerId, Room } from '../net/types'
import { drawOnlineGame } from './renderer'
import {
  FIXED_STEP,
  MAX_HP,
  NEUTRAL_INPUT,
  ROUND_BREAK,
  createInitialState,
  reconcileTank,
  removePlayer,
  resetRound,
  resolveTankWalls,
  separateTanks,
  stepMatch,
  stepTank,
} from '../sim/arena'
import type {
  MatchPlayer,
  MatchState,
  PlayerInput,
  TankState,
} from '../sim/arena'
import {
  PROTOCOL_VERSION,
  createStartMessage,
  parseNetMessage,
  serializeSnapshotCompact,
  type SnapshotMessage,
} from './protocol'
import {
  pushSnapshot,
  sampleSnapshots,
  type BufferedSnapshot,
} from './interpolation'
import { ARENA_HEIGHT, ARENA_WIDTH } from '../sim/map'

interface Options {
  canvasRef: RefObject<HTMLCanvasElement | null>
  enabled: boolean
  room: Room | null
  binds: KeyBinds
  steerMode: SteerMode
  onSfx?: (name: SfxName) => void
  onPause?: () => void
}

export interface RoundOverInfo {
  winner: PlayerId
  wins: Record<PlayerId, number>
  matchWinner: PlayerId | null
}

const SNAPSHOT_MS = 50
const REMOTE_TIMEOUT_MS = 500
const MAX_INPUT_HISTORY = 240
const MAX_REMOTE_QUEUE = 120

function cloneTank(tank: TankState): TankState {
  return { ...tank }
}

function winsFromPlayers(
  players: ReadonlyArray<{ id: PlayerId; wins: number }>,
): Record<PlayerId, number> {
  const wins: Record<PlayerId, number> = {}
  for (const player of players) wins[player.id] = player.wins
  return wins
}

function sameOrder(a: readonly PlayerId[], b: readonly PlayerId[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export function useOnlineMatch({
  canvasRef,
  enabled,
  room,
  binds,
  steerMode,
  onSfx,
  onPause,
}: Options) {
  const stateRef = useRef<MatchState | null>(null)
  const viewRef = useRef<MatchState | null>(null)
  const snapshotRef = useRef<SnapshotMessage | null>(null)
  const bufferRef = useRef<BufferedSnapshot[]>([])
  const predictedRef = useRef<TankState | null>(null)
  const localRenderRef = useRef<TankState | null>(null)
  const netStatsRef = useRef({
    at: 0,
    bytesSent: 0,
    bytesReceived: 0,
    sentPerSec: 0,
    receivedPerSec: 0,
  })
  const inputHistoryRef = useRef<PlayerInput[]>([])
  const inputManagerRef = useRef<InputManager | null>(null)
  const lastAimRef = useRef({ x: ARENA_WIDTH / 2, y: ARENA_HEIGHT / 2 })
  const crosshairRef = useRef<{ x: number; y: number } | null>(null)
  const remoteQueuesRef = useRef(new Map<PlayerId, PlayerInput[]>())
  const remoteLastRef = useRef(new Map<PlayerId, PlayerInput>())
  const remoteLastAtRef = useRef(new Map<PlayerId, number>())
  const processedSeqRef = useRef(new Map<PlayerId, number>())
  const seqRef = useRef(1)
  const roundOverRef = useRef<string | null>(null)
  const roundOverAtRef = useRef<number | null>(null)
  const shakeRef = useRef(0)
  const lastLocalHpRef = useRef(MAX_HP)
  const lastSnapshotAtRef = useRef(0)
  const lastCountdownRef = useRef(-1)
  const lastRemoteMuzzlesRef = useRef(new Map<PlayerId, number>())
  const roomRef = useRef(room)
  const enabledRef = useRef(enabled)
  const bindsRef = useRef(binds)
  const steerModeRef = useRef(steerMode)
  const onSfxRef = useRef(onSfx)
  const onPauseRef = useRef(onPause)
  const startedRef = useRef(false)
  const matchPlayersRef = useRef<MatchPlayer[]>([])
  roomRef.current = room
  enabledRef.current = enabled
  bindsRef.current = binds
  steerModeRef.current = steerMode
  onSfxRef.current = onSfx
  onPauseRef.current = onPause

  const [roundOver, setRoundOver] = useState<RoundOverInfo | null>(null)
  const [rematchRequested, setRematchRequested] = useState(false)
  const [started, setStarted] = useState(false)
  const [hostPaused, setHostPaused] = useState(false)
  const [matchPlayers, setMatchPlayers] = useState<MatchPlayer[]>([])
  const hostPausedRef = useRef(false)

  const setStartedBoth = useCallback((value: boolean) => {
    startedRef.current = value
    setStarted(value)
  }, [])

  const setPlayersBoth = useCallback((players: MatchPlayer[]) => {
    matchPlayersRef.current = players
    setMatchPlayers(players)
  }, [])

  const resetRuntime = useCallback(() => {
    bufferRef.current = []
    snapshotRef.current = null
    predictedRef.current = null
    localRenderRef.current = null
    netStatsRef.current = {
      at: 0,
      bytesSent: 0,
      bytesReceived: 0,
      sentPerSec: 0,
      receivedPerSec: 0,
    }
    inputHistoryRef.current = []
    remoteQueuesRef.current.clear()
    remoteLastRef.current.clear()
    remoteLastAtRef.current.clear()
    processedSeqRef.current.clear()
    seqRef.current = 1
    roundOverRef.current = null
    roundOverAtRef.current = null
    lastLocalHpRef.current = MAX_HP
    lastSnapshotAtRef.current = 0
    lastCountdownRef.current = -1
    lastRemoteMuzzlesRef.current.clear()
    shakeRef.current = 0
    hostPausedRef.current = false
    setHostPaused(false)
    setRoundOver(null)
    setRematchRequested(false)
  }, [])

  useEffect(() => {
    if (!enabled || !room) return
    stateRef.current = null
    viewRef.current = null
    resetRuntime()
    setStartedBoth(false)
    setPlayersBoth([])
  }, [enabled, room, resetRuntime, setPlayersBoth, setStartedBoth])

  useEffect(() => {
    if (!enabled) return
    const canvas = canvasRef.current
    if (!canvas) return
    const manager = new InputManager(canvas, () => onPauseRef.current?.())
    inputManagerRef.current = manager
    return () => {
      manager.destroy()
      if (inputManagerRef.current === manager) inputManagerRef.current = null
    }
    // `started` matters because the canvas is only mounted once the match
    // begins; without it this effect would run while the ref is still empty.
  }, [canvasRef, enabled, started])

  const sampleControls = useCallback((): PlayerControls => {
    const manager = inputManagerRef.current
    if (!manager) return { ...EMPTY_CONTROLS, steerMode: steerModeRef.current }
    return manager.samplePlayer(0, bindsRef.current, steerModeRef.current)
  }, [])

  const makeInput = useCallback(
    (controls: PlayerControls, seq: number, tank: TankState): PlayerInput => {
      if (controls.aimTarget) {
        lastAimRef.current = { x: controls.aimTarget.x, y: controls.aimTarget.y }
        crosshairRef.current = { ...lastAimRef.current }
      } else if (controls.aimAngle !== null) {
        crosshairRef.current = null
        lastAimRef.current = {
          x: tank.x + Math.cos(controls.aimAngle) * 2000,
          y: tank.y + Math.sin(controls.aimAngle) * 2000,
        }
      } else {
        crosshairRef.current = null
        lastAimRef.current = {
          x: tank.x + Math.cos(tank.turretAngle) * 2000,
          y: tank.y + Math.sin(tank.turretAngle) * 2000,
        }
      }
      const aim = lastAimRef.current
      return {
        seq,
        moveX: clamp(controls.moveX, -1, 1),
        moveY: clamp(controls.moveY, -1, 1),
        fire: controls.fire,
        aimX: clamp(aim.x, -10000, 10000),
        aimY: clamp(aim.y, -10000, 10000),
        steerMode: controls.steerMode,
        turretTurn: clamp(controls.turretTurn, -1, 1),
      }
    },
    [],
  )

  const noteLocalHp = useCallback((hp: number) => {
    const previous = lastLocalHpRef.current
    if (hp < previous - 0.01) {
      shakeRef.current = Math.min(20, shakeRef.current + 6)
      onSfxRef.current?.('hit')
    }
    lastLocalHpRef.current = hp
  }, [])

  const syncRoundOver = useCallback(
    (
      phase: MatchState['phase'],
      winner: PlayerId | null,
      wins: Record<PlayerId, number>,
      matchWinner: PlayerId | null,
    ) => {
      const myId = roomRef.current?.myId ?? null
      if ((phase === 'roundOver' || phase === 'matchOver') && winner) {
        const key = `${phase}:${winner}:${matchWinner ?? ''}`
        if (roundOverRef.current !== key) {
          roundOverRef.current = key
          setRoundOver({ winner, wins: { ...wins }, matchWinner })
          onSfxRef.current?.(winner === myId ? 'win' : 'lose')
        }
      } else if (roundOverRef.current !== null) {
        roundOverRef.current = null
        setRoundOver(null)
        setRematchRequested(false)
      }
    },
    [],
  )

  const applyStart = useCallback(
    (players: MatchPlayer[], wins?: Record<PlayerId, number>) => {
      const initial = createInitialState(players, wins)
      stateRef.current = initial
      viewRef.current = createInitialState(players, wins)
      resetRuntime()
      const myId = roomRef.current?.myId
      if (myId && initial.players[myId]) {
        predictedRef.current = cloneTank(initial.players[myId].tank)
        localRenderRef.current = cloneTank(initial.players[myId].tank)
      }
      setPlayersBoth(players)
      setStartedBoth(true)
    },
    [resetRuntime, setPlayersBoth, setStartedBoth],
  )

  const startMatch = useCallback((): boolean => {
    const current = roomRef.current
    if (!current || !current.isHost || !enabledRef.current) return false
    const players = current.players.map((player) => ({
      id: player.id,
      name: player.name,
    }))
    if (players.length < 2) return false
    applyStart(players)
    current.broadcast(createStartMessage(players))
    const state = stateRef.current
    if (state) current.broadcast(serializeSnapshotCompact(state, {}))
    return true
  }, [applyStart])

  const endMatch = useCallback(() => {
    const current = roomRef.current
    if (current?.isHost && startedRef.current) {
      current.broadcast({ t: 'lobby', v: PROTOCOL_VERSION })
    }
    stateRef.current = null
    viewRef.current = null
    setStartedBoth(false)
    setPlayersBoth([])
    resetRuntime()
  }, [resetRuntime, setPlayersBoth, setStartedBoth])

  const handleMessage = useCallback(
    (from: PlayerId, raw: unknown) => {
      const current = roomRef.current
      if (!enabledRef.current || !current) return
      const message = parseNetMessage(raw)
      if (!message) return

      if (message.t === 'start') {
        if (current.isHost) return
        applyStart(message.players, message.wins)
        return
      }

      if (message.t === 'lobby') {
        if (current.isHost) return
        endMatch()
        return
      }

      if (message.t === 'rematch') {
        if (current.isHost) setRematchRequested(true)
        return
      }

      if (message.t === 'pause') {
        if (current.isHost) return
        hostPausedRef.current = true
        setHostPaused(true)
        return
      }

      if (message.t === 'resume') {
        if (current.isHost) return
        hostPausedRef.current = false
        setHostPaused(false)
        // The snapshot buffer is stale after a pause; drop it so the first
        // new snapshot starts a clean interpolation window instead of a jump.
        bufferRef.current = []
        return
      }

      if (message.t === 'input') {
        if (!current.isHost) return
        const state = stateRef.current
        if (!state || !state.players[from]) return
        const processed = processedSeqRef.current.get(from) ?? 0
        if (message.seq <= processed) return
        const queue = remoteQueuesRef.current.get(from) ?? []
        const last = queue[queue.length - 1]
        if (last && message.seq <= last.seq) return
        queue.push({
          seq: message.seq,
          moveX: message.moveX,
          moveY: message.moveY,
          fire: message.fire,
          aimX: message.aimX,
          aimY: message.aimY,
          steerMode: message.steerMode,
          turretTurn: message.turretTurn,
        })
        if (queue.length > MAX_REMOTE_QUEUE) {
          queue.splice(0, queue.length - MAX_REMOTE_QUEUE)
        }
        remoteQueuesRef.current.set(from, queue)
        remoteLastAtRef.current.set(from, performance.now())
        return
      }

      if (message.t === 'snap') {
        if (current.isHost || !startedRef.current) return
        const now = performance.now()
        pushSnapshot(bufferRef.current, message, now)
        snapshotRef.current = message
        lastSnapshotAtRef.current = now

        const myId = current.myId
        const localSlot = message.players.find((slot) => slot.id === myId)
        if (!localSlot) return
        const canMove = message.phase === 'playing'
        const ack = message.ack[myId] ?? 0
        const unacked = canMove
          ? inputHistoryRef.current.filter((input) => input.seq > ack)
          : []
        const opponents = message.players
          .filter((slot) => slot.id !== myId)
          .map((slot) => slot.tank)
        predictedRef.current = reconcileTank(
          localSlot.tank,
          opponents,
          unacked,
          canMove,
        )
        inputHistoryRef.current = unacked
        noteLocalHp(localSlot.tank.hp)
        syncRoundOver(
          message.phase,
          message.winner,
          winsFromPlayers(message.players),
          message.matchWinner,
        )

        if (!sameOrder(matchPlayersRef.current.map((p) => p.id), message.players.map((p) => p.id))) {
          setPlayersBoth(
            message.players.map((slot) => ({ id: slot.id, name: slot.name })),
          )
        }
      }
    },
    [applyStart, endMatch, noteLocalHp, setPlayersBoth, syncRoundOver],
  )

  const playAgain = useCallback(() => {
    const current = roomRef.current
    if (!current || !enabledRef.current) return
    if (current.isHost) {
      const state = stateRef.current
      if (!state) {
        startMatch()
        return
      }
      if (state.phase === 'matchOver') {
        startMatch()
        return
      }
      resetRound(state)
      roundOverRef.current = null
      roundOverAtRef.current = null
      setRoundOver(null)
      setRematchRequested(false)
      current.broadcast(serializeSnapshotCompact(state, {}))
    } else {
      current.sendTo(current.hostId, { t: 'rematch', v: PROTOCOL_VERSION })
      setRematchRequested(true)
    }
  }, [startMatch])

  const handlePlayerLeft = useCallback(
    (playerId: PlayerId) => {
      const current = roomRef.current
      if (!current?.isHost || !startedRef.current) return
      const state = stateRef.current
      if (!state) return
      removePlayer(state, playerId)
      if (state.order.length < 2) {
        endMatch()
        return
      }
      current.broadcast(serializeSnapshotCompact(state, {}))
    },
    [endMatch],
  )

  useEffect(() => {
    if (!enabled || !room) return
    const canvas = canvasRef.current
    if (!canvas) return

    let raf = 0
    let previous = performance.now()
    let hostAccumulator = 0
    let predictionAccumulator = 0
    let lastSnapshotSent = 0

    const ackMap = (myId: PlayerId): Record<PlayerId, number> => {
      const ack: Record<PlayerId, number> = { [myId]: Math.max(0, seqRef.current - 1) }
      for (const [id, seq] of processedSeqRef.current) ack[id] = seq
      return ack
    }

    const trackNetStats = (now: number) => {
      const stats = room.stats
      const tracker = netStatsRef.current
      if (tracker.at === 0) {
        tracker.at = now
        tracker.bytesSent = stats.bytesSent
        tracker.bytesReceived = stats.bytesReceived
        return
      }
      const elapsed = now - tracker.at
      if (elapsed < 1000) return
      tracker.sentPerSec = Math.round(
        ((stats.bytesSent - tracker.bytesSent) * 1000) / elapsed,
      )
      tracker.receivedPerSec = Math.round(
        ((stats.bytesReceived - tracker.bytesReceived) * 1000) / elapsed,
      )
      tracker.bytesSent = stats.bytesSent
      tracker.bytesReceived = stats.bytesReceived
      tracker.at = now
      if (import.meta.env.DEV) {
        console.debug(
          `[net] ${tracker.sentPerSec} B/s out · ${tracker.receivedPerSec} B/s in · ${
            stats.rttMs ?? '?'
          } ms RTT`,
        )
      }
    }

    const updateHost = (now: number, dt: number) => {
      const state = stateRef.current
      if (!state || !startedRef.current) {
        const placeholder = createInitialState(
          matchPlayersRef.current.length > 0
            ? matchPlayersRef.current
            : [{ id: room.myId, name: 'You' }],
        )
        drawOnlineGame(canvas, placeholder, {
          localId: room.myId,
          rtt: null,
          shake: shakeRef.current,
          aim: crosshairRef.current,
          waiting: true,
          waitingText: 'WAITING FOR PLAYERS…',
        })
        return
      }

      if (state.order.length < 2) {
        endMatch()
        return
      }

      if (hostPausedRef.current) {
        drawOnlineGame(canvas, state, {
          localId: room.myId,
          rtt: null,
          shake: shakeRef.current,
          aim: crosshairRef.current,
        })
        return
      }

      hostAccumulator = Math.min(0.2, hostAccumulator + dt)
      const controls = sampleControls()
      const localTank = state.players[room.myId]?.tank ?? state.players[state.order[0]].tank

      while (hostAccumulator >= FIXED_STEP) {
        const localInput = makeInput(controls, seqRef.current++, localTank)
        const inputs: Record<PlayerId, PlayerInput> = { [room.myId]: localInput }

        for (const id of state.order) {
          if (id === room.myId) continue
          let input = remoteLastRef.current.get(id) ?? NEUTRAL_INPUT
          const queue = remoteQueuesRef.current.get(id)
          if (queue && queue.length > 0) {
            const take = queue.length > 8 ? 2 : 1
            for (let i = 0; i < take && queue.length > 0; i += 1) {
              input = queue.shift() as PlayerInput
              remoteLastRef.current.set(id, input)
              processedSeqRef.current.set(id, input.seq)
            }
          } else if (now - (remoteLastAtRef.current.get(id) ?? 0) > REMOTE_TIMEOUT_MS) {
            input = NEUTRAL_INPUT
          }
          inputs[id] = input
        }

        const previousMuzzle = state.players[room.myId]?.tank.muzzle ?? 0
        stepMatch(state, inputs, FIXED_STEP)
        const muzzle = state.players[room.myId]?.tank.muzzle ?? 0
        if (muzzle > previousMuzzle + 0.001) onSfxRef.current?.('cannon')
        hostAccumulator -= FIXED_STEP
      }

      syncRoundOver(
        state.phase,
        state.winner,
        winsFromPlayers(
          state.order
            .map((id) => state.players[id])
            .filter((slot): slot is NonNullable<typeof slot> => Boolean(slot)),
        ),
        state.matchWinner,
      )
      noteLocalHp(state.players[room.myId]?.tank.hp ?? MAX_HP)

      if (state.phase === 'roundOver') {
        if (roundOverAtRef.current === null) {
          roundOverAtRef.current = now
        } else if (now - roundOverAtRef.current >= ROUND_BREAK * 1000) {
          resetRound(state)
          roundOverAtRef.current = null
          roundOverRef.current = null
          setRoundOver(null)
          setRematchRequested(false)
          room.broadcast(serializeSnapshotCompact(state, ackMap(room.myId)))
        }
      } else {
        roundOverAtRef.current = null
      }

      if (now - lastSnapshotSent >= SNAPSHOT_MS) {
        lastSnapshotSent = now
        room.broadcast(serializeSnapshotCompact(state, ackMap(room.myId)))
      }

      drawOnlineGame(canvas, state, {
        localId: room.myId,
        rtt: null,
        shake: shakeRef.current,
        aim: crosshairRef.current,
      })
    }

    const updateClient = (now: number, dt: number) => {
      const latest = snapshotRef.current
      const canMove = latest?.phase === 'playing'
      const myId = room.myId
      predictionAccumulator = hostPausedRef.current
        ? 0
        : Math.min(0.2, predictionAccumulator + dt)
      const controls = sampleControls()

      while (predictionAccumulator >= FIXED_STEP) {
        const tank = predictedRef.current
        if (tank && startedRef.current) {
          const input = makeInput(controls, seqRef.current++, tank)
          inputHistoryRef.current.push(input)
          if (inputHistoryRef.current.length > MAX_INPUT_HISTORY) {
            inputHistoryRef.current.shift()
          }
          room.sendTo(room.hostId, { ...input, t: 'input', v: PROTOCOL_VERSION })

          const previousMuzzle = tank.muzzle
          stepTank(tank, input, FIXED_STEP, canMove, true)
          if (latest) {
            for (const slot of latest.players) {
              if (slot.id === myId) continue
              const ghost = { ...slot.tank }
              separateTanks(tank, ghost)
            }
            resolveTankWalls(tank)
          }
          if (tank.muzzle > previousMuzzle + 0.001) onSfxRef.current?.('cannon')
        }
        predictionAccumulator -= FIXED_STEP
      }

      const view = viewRef.current
      const sampled = sampleSnapshots(bufferRef.current, now)

      if (view && latest) {
        const order = latest.players.map((slot) => slot.id)
        if (!sameOrder(view.order, order)) view.order = order
        for (const slot of latest.players) {
          const target = view.players[slot.id]
          if (target) {
            target.name = slot.name
            target.color = slot.color
            target.wins = slot.wins
          } else {
            view.players[slot.id] = {
              ...slot,
              tank: { ...slot.tank },
            }
          }
        }
        for (const id of Object.keys(view.players)) {
          if (!order.includes(id)) delete view.players[id]
        }
      }

      if (view && sampled) {
        for (const id of view.order) {
          const tank = sampled.players[id]
          if (tank) view.players[id].tank = tank
        }
        view.bullets = sampled.bullets
        for (const slot of latest?.players ?? []) {
          if (slot.id === myId) continue
          const muzzle = sampled.players[slot.id]?.muzzle ?? 0
          const previous = lastRemoteMuzzlesRef.current.get(slot.id) ?? 0
          if (muzzle > previous + 0.001) onSfxRef.current?.('cannon')
          lastRemoteMuzzlesRef.current.set(slot.id, muzzle)
        }
      }

      const predicted = predictedRef.current
      if (predicted) {
        const render = localRenderRef.current
        const teleport =
          !render ||
          !predicted.alive ||
          Math.hypot(predicted.x - render.x, predicted.y - render.y) > 120
        if (teleport) {
          localRenderRef.current = cloneTank(predicted)
        } else if (render) {
          // Ease the rendered tank toward the reconciled prediction so a
          // correction is a short slide instead of a visible snap.
          const alpha = 1 - Math.exp(-Math.max(0, dt) * 22)
          render.x += (predicted.x - render.x) * alpha
          render.y += (predicted.y - render.y) * alpha
          render.vx = predicted.vx
          render.vy = predicted.vy
          render.hullAngle += angleDiff(render.hullAngle, predicted.hullAngle) * alpha
          render.turretAngle +=
            angleDiff(render.turretAngle, predicted.turretAngle) * alpha
          render.hp = predicted.hp
          render.alive = predicted.alive
          render.cooldown = predicted.cooldown
          render.muzzle = predicted.muzzle
          render.hitFlash = predicted.hitFlash
        }
      }
      if (view && localRenderRef.current) {
        const local = view.players[myId]
        if (local) local.tank = localRenderRef.current
      }
      if (view && latest) {
        view.tick = latest.tick
        view.phase = latest.phase
        view.countdown = Math.max(
          0,
          latest.countdown - (now - lastSnapshotAtRef.current) / 1000,
        )
        view.winner = latest.winner
        view.matchWinner = latest.matchWinner
        for (const slot of latest.players) {
          const target = view.players[slot.id]
          if (target) target.wins = slot.wins
        }
        noteLocalHp(predicted?.hp ?? latest.players.find((slot) => slot.id === myId)?.tank.hp ?? MAX_HP)
      }

      if (view) {
        for (const slot of Object.values(view.players)) {
          slot.tank.muzzle = Math.max(0, slot.tank.muzzle - dt)
          slot.tank.hitFlash = Math.max(0, slot.tank.hitFlash - dt)
        }
      }

      const renderState =
        view ??
        createInitialState(
          matchPlayersRef.current.length > 0
            ? matchPlayersRef.current
            : [{ id: myId, name: 'You' }],
        )

      drawOnlineGame(canvas, renderState, {
        localId: myId,
        rtt: null,
        shake: shakeRef.current,
        aim: crosshairRef.current,
        waiting: !startedRef.current || !latest,
        waitingText: !startedRef.current
          ? 'WAITING FOR HOST TO START…'
          : latest
            ? 'WAITING FOR HOST…'
            : 'CONNECTING…',
      })
    }

    const frame = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - previous) / 1000))
      previous = now

      const rect = canvas.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        inputManagerRef.current?.setView(
          fitView(ARENA_WIDTH, ARENA_HEIGHT, rect.width, rect.height),
        )
      }

      if (room.isHost) updateHost(now, dt)
      else updateClient(now, dt)

      trackNetStats(now)
      shakeRef.current = Math.max(0, shakeRef.current - dt * 24)

      const phaseState = room.isHost ? stateRef.current : viewRef.current
      if (phaseState?.phase === 'countdown') {
        const number = Math.max(1, Math.ceil(phaseState.countdown))
        if (number !== lastCountdownRef.current) {
          lastCountdownRef.current = number
          onSfxRef.current?.('ui')
        }
      } else {
        lastCountdownRef.current = -1
      }

      inputManagerRef.current?.endFrame(now)
      raf = requestAnimationFrame(frame)
    }

    const setPaused = (paused: boolean) => {
      if (!room.isHost || hostPausedRef.current === paused) return
      hostPausedRef.current = paused
      setHostPaused(paused)
      room.broadcast({ t: paused ? 'pause' : 'resume', v: PROTOCOL_VERSION })
    }

    // Mobile browsers freeze or throttle a backgrounded tab. The host freezes
    // the simulation explicitly and tells clients, instead of letting everyone
    // drift apart while frames stop arriving.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        setPaused(true)
        return
      }
      setPaused(false)
      previous = performance.now()
      hostAccumulator = 0
      predictionAccumulator = 0
      if (roundOverAtRef.current !== null) roundOverAtRef.current = performance.now()
    }
    document.addEventListener('visibilitychange', onVisibility)

    raf = requestAnimationFrame(frame)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      cancelAnimationFrame(raf)
    }
  }, [
    canvasRef,
    enabled,
    endMatch,
    makeInput,
    noteLocalHp,
    room,
    sampleControls,
    started,
    syncRoundOver,
  ])

  return {
    roundOver,
    rematchRequested,
    started,
    hostPaused,
    matchPlayers,
    startMatch,
    playAgain,
    endMatch,
    handleMessage,
    handlePlayerLeft,
    getInput: () => inputManagerRef.current,
    getNetStats: () => netStatsRef.current,
  }
}

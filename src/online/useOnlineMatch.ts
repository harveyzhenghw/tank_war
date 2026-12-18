import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { InputManager } from '../engine/input'
import type { KeyBinds } from '../engine/input'
import type { PlayerControls, SfxName, SteerMode, World } from '../engine/types'
import { EMPTY_CONTROLS } from '../engine/types'
import type { HudSnapshot, PlayerHud } from '../engine/api'
import type { PlayerId, Room } from '../net/types'
import { Renderer } from '../render/renderer'
import { DEFAULT_ONLINE_CONFIG, type OnlineConfig } from './config'
import { shouldAcceptInput } from './inputSession'
import { applySnapshot, createViewWorld, extrapolateWorld } from './view'
import {
  PROTOCOL_VERSION,
  createStartMessage,
  parseNetMessage,
  serializeSnapshotCompact,
  type InputMessage,
  type SnapshotMessage,
} from './protocol'
import {
  ONLINE_FIXED_STEP,
  createOnlineMatch,
  onlineHud,
  removeOnlinePlayer,
  stepOnlineMatch,
  type OnlineMatch,
  type OnlinePlayer,
} from './worldSim'

interface Options {
  canvasRef: RefObject<HTMLCanvasElement | null>
  enabled: boolean
  room: Room | null
  binds: KeyBinds
  steerMode: SteerMode
  config: OnlineConfig
  onSfx?: (name: SfxName) => void
  onPause?: () => void
}

export interface MatchStanding {
  id: PlayerId
  name: string
  kills: number
  deaths: number
  roundWins: number
}

export interface MatchOverInfo {
  winnerName: string
  winnerPlayerId: PlayerId | null
  winnerTeam: number | null
  localWon: boolean
  standings: MatchStanding[]
}

export interface InputHealth {
  role: 'host' | 'guest'
  session: number
  /** Last input sequence sent by a guest, or 0 for the host. */
  sent: number
  /** Last sequence acknowledged by the host, or 0 for the host. */
  acked: number
  /** Age of the most recent input sent by this guest. */
  sentAgeMs: number | null
  warning: boolean
  peers: Array<{
    id: PlayerId
    session: number | null
    seq: number
    ageMs: number | null
  }>
}

const SNAPSHOT_MS = 66
const REMOTE_TIMEOUT_MS = 500
const MAX_REMOTE_QUEUE = 120
const ACK_TIMEOUT_MS = 1200
const ACK_GAP_LIMIT = 20

function nextInputSession(): number {
  return 1 + Math.floor(Math.random() * 999_999_999)
}

function controlsFromInput(input: InputMessage): PlayerControls {
  return {
    moveX: input.moveX,
    moveY: input.moveY,
    steerMode: input.steerMode,
    aimAngle: null,
    aimTarget: { x: input.aimX, y: input.aimY },
    turretTurn: input.turretTurn,
    fire: input.fire,
    overdrive: input.overdrive,
    cycle: input.cycle,
    selectWeapon: input.selectWeapon,
  }
}

function toOnlinePlayers(players: ReadonlyArray<{ id: PlayerId; name: string }>): OnlinePlayer[] {
  return players.map((player) => ({ id: player.id, name: player.name }))
}

export function useOnlineMatch({
  canvasRef,
  enabled,
  room,
  binds,
  steerMode,
  config,
  onSfx,
  onPause,
}: Options) {
  const rendererRef = useRef<Renderer | null>(null)
  const inputManagerRef = useRef<InputManager | null>(null)
  const hostMatchRef = useRef<OnlineMatch | null>(null)
  const viewWorldRef = useRef<World | null>(null)
  const snapshotRef = useRef<SnapshotMessage | null>(null)
  const lastSnapshotAtRef = useRef(0)
  const lastLocalHpRef = useRef(0)
  const localIndexRef = useRef(0)
  const remoteQueuesRef = useRef(new Map<PlayerId, InputMessage[]>())
  const remoteLastRef = useRef(new Map<PlayerId, InputMessage>())
  const remoteLastAtRef = useRef(new Map<PlayerId, number>())
  const processedSeqRef = useRef(new Map<PlayerId, number>())
  const inputSessionRef = useRef(new Map<PlayerId, number>())
  const seqRef = useRef(1)
  const sessionRef = useRef(nextInputSession())
  const lastAckRef = useRef(0)
  const lastAckAtRef = useRef(0)
  const lastInputSentRef = useRef(0)
  const lastInputSentAtRef = useRef(0)
  const controlsWarningRef = useRef(false)
  const lastAimRef = useRef({ x: 0, y: 0 })
  const matchOverKeyRef = useRef<string | null>(null)
  const startedRef = useRef(false)
  const matchPlayersRef = useRef<OnlinePlayer[]>([])
  const netStatsRef = useRef({
    at: 0,
    bytesSent: 0,
    bytesReceived: 0,
    sentPerSec: 0,
    receivedPerSec: 0,
  })
  const roomRef = useRef(room)
  const enabledRef = useRef(enabled)
  const bindsRef = useRef(binds)
  const steerModeRef = useRef(steerMode)
  const configRef = useRef(config)
  const onSfxRef = useRef(onSfx)
  const onPauseRef = useRef(onPause)
  roomRef.current = room
  enabledRef.current = enabled
  bindsRef.current = binds
  steerModeRef.current = steerMode
  configRef.current = config
  onSfxRef.current = onSfx
  onPauseRef.current = onPause

  const [started, setStarted] = useState(false)
  const [ready, setReady] = useState(false)
  const [hud, setHud] = useState<HudSnapshot | null>(null)
  const [matchOver, setMatchOver] = useState<MatchOverInfo | null>(null)
  const [rematchRequested, setRematchRequested] = useState(false)
  const [hostPaused, setHostPaused] = useState(false)
  const [matchPlayers, setMatchPlayers] = useState<OnlinePlayer[]>([])
  const [matchConfig, setMatchConfig] = useState<OnlineConfig>(DEFAULT_ONLINE_CONFIG)
  const matchConfigRef = useRef(matchConfig)
  const hostPausedRef = useRef(false)
  const [controlsWarning, setControlsWarningState] = useState(false)

  const setControlsWarning = useCallback((value: boolean) => {
    controlsWarningRef.current = value
    setControlsWarningState(value)
  }, [])

  const setStartedBoth = useCallback((value: boolean) => {
    startedRef.current = value
    setStarted(value)
  }, [])

  const setPlayersBoth = useCallback((players: OnlinePlayer[]) => {
    matchPlayersRef.current = players
    setMatchPlayers(players)
  }, [])

  const resetRuntime = useCallback(() => {
    hostMatchRef.current = null
    viewWorldRef.current = null
    snapshotRef.current = null
    lastSnapshotAtRef.current = 0
    lastLocalHpRef.current = 0
    remoteQueuesRef.current.clear()
    remoteLastRef.current.clear()
    remoteLastAtRef.current.clear()
    processedSeqRef.current.clear()
    inputSessionRef.current.clear()
    seqRef.current = 1
    sessionRef.current = nextInputSession()
    lastAckRef.current = 0
    lastAckAtRef.current = 0
    lastInputSentRef.current = 0
    lastInputSentAtRef.current = 0
    setControlsWarning(false)
    matchOverKeyRef.current = null
    netStatsRef.current = {
      at: 0,
      bytesSent: 0,
      bytesReceived: 0,
      sentPerSec: 0,
      receivedPerSec: 0,
    }
    hostPausedRef.current = false
    setHostPaused(false)
    setReady(false)
    setHud(null)
    setMatchOver(null)
    setRematchRequested(false)
    setMatchConfig(DEFAULT_ONLINE_CONFIG)
    matchConfigRef.current = DEFAULT_ONLINE_CONFIG
  }, [setControlsWarning])

  useEffect(() => {
    if (!enabled || !room) return
    resetRuntime()
    setStartedBoth(false)
    setPlayersBoth([])
  }, [enabled, room, resetRuntime, setPlayersBoth, setStartedBoth])

  // Create the renderer and input manager once the match screen (and canvas) exist.
  useEffect(() => {
    if (!enabled || !started) return
    const canvas = canvasRef.current
    if (!canvas) return
    const renderer = new Renderer(canvas)
    rendererRef.current = renderer
    const manager = new InputManager(canvas, () => onPauseRef.current?.())
    inputManagerRef.current = manager
    return () => {
      manager.destroy()
      renderer.destroy()
      if (inputManagerRef.current === manager) inputManagerRef.current = null
      if (rendererRef.current === renderer) rendererRef.current = null
    }
  }, [canvasRef, enabled, started])

  const sampleControls = useCallback((): PlayerControls => {
    const manager = inputManagerRef.current
    if (!manager) return { ...EMPTY_CONTROLS, steerMode: steerModeRef.current }
    return manager.samplePlayer(0, bindsRef.current, steerModeRef.current)
  }, [])

  const makeInput = useCallback(
    (
      controls: PlayerControls,
      seq: number,
      tankX: number,
      tankY: number,
      turretAngle: number,
    ): InputMessage => {
      if (controls.aimTarget) {
        lastAimRef.current = { x: controls.aimTarget.x, y: controls.aimTarget.y }
      } else if (controls.aimAngle !== null) {
        lastAimRef.current = {
          x: tankX + Math.cos(controls.aimAngle) * 2000,
          y: tankY + Math.sin(controls.aimAngle) * 2000,
        }
      } else {
        lastAimRef.current = {
          x: tankX + Math.cos(turretAngle) * 2000,
          y: tankY + Math.sin(turretAngle) * 2000,
        }
      }
      const aim = lastAimRef.current
      return {
        t: 'input',
        v: PROTOCOL_VERSION,
        session: sessionRef.current,
        seq,
        moveX: Math.max(-1, Math.min(1, controls.moveX)),
        moveY: Math.max(-1, Math.min(1, controls.moveY)),
        fire: controls.fire,
        aimX: Math.max(-10000, Math.min(10000, aim.x)),
        aimY: Math.max(-10000, Math.min(10000, aim.y)),
        steerMode: controls.steerMode,
        turretTurn: Math.max(-1, Math.min(1, controls.turretTurn)),
        overdrive: controls.overdrive,
        cycle: Math.sign(controls.cycle),
        selectWeapon: controls.selectWeapon,
      }
    },
    [],
  )

  const buildMatchOver = useCallback(
    (
      world: World,
      players: OnlinePlayer[],
      winnerName: string,
      winnerPlayerId: PlayerId | null,
      winnerTeam: number | null,
      roundWins: number[],
    ): MatchOverInfo => {
      const myId = roomRef.current?.myId ?? null
      const myIndex = players.findIndex((player) => player.id === myId)
      const myTank = myIndex >= 0 ? world.tanks.find((tank) => tank.playerIndex === myIndex) : null
      const myTeam = configRef.current.mode === 'team' && myTank ? myTank.team : -1
      const humans: PlayerHud[] = []
      const standings: MatchStanding[] = players.map((player, index) => {
        const tank = world.tanks.find((t) => t.playerIndex === index)
        if (tank) {
          humans.push({
            index,
            name: tank.name,
            color: tank.color,
            hp: tank.hp,
            maxHp: tank.maxHp,
            alive: tank.alive,
            weapon: tank.weapon,
            ammo: null,
            weapons: [],
            overdrive: 0,
            kills: tank.kills,
            shield: false,
            damageBoost: false,
            speedBoost: false,
            armorBoost: false,
          })
        }
        return {
          id: player.id,
          name: player.name,
          kills: tank?.kills ?? 0,
          deaths: tank?.deaths ?? 0,
          roundWins: roundWins[index] ?? 0,
        }
      })
      return {
        winnerName,
        winnerPlayerId,
        winnerTeam,
        localWon:
          (winnerTeam !== null && winnerTeam === myTeam) ||
          (winnerPlayerId !== null && winnerPlayerId === myId),
        standings,
      }
    },
    [],
  )

  const applyStart = useCallback(
    (players: OnlinePlayer[], config: OnlineConfig) => {
      resetRuntime()
      configRef.current = config
      matchConfigRef.current = config
      setMatchConfig(config)
      viewWorldRef.current = createViewWorld(config.mapId)
      localIndexRef.current = Math.max(
        0,
        players.findIndex((player) => player.id === roomRef.current?.myId),
      )
      setPlayersBoth(players)
      setStartedBoth(true)
    },
    [resetRuntime, setPlayersBoth, setStartedBoth],
  )

  const startMatch = useCallback((): boolean => {
    const current = roomRef.current
    if (!current || !current.isHost || !enabledRef.current) return false
    const players = toOnlinePlayers(current.players)
    if (players.length < 2) return false
    const seed = Math.floor(Math.random() * 1_000_000_000)
    const matchConfig = configRef.current
    const match = createOnlineMatch(players, seed, matchConfig)
    applyStart(players, matchConfig)
    hostMatchRef.current = match
    current.broadcast(createStartMessage(players, matchConfig, seed))
    current.broadcast(serializeSnapshotCompact(match, {}))
    setReady(true)
    return true
  }, [applyStart])

  const endMatch = useCallback(() => {
    const current = roomRef.current
    if (current?.isHost && startedRef.current) {
      current.broadcast({ t: 'lobby', v: PROTOCOL_VERSION })
    }
    resetRuntime()
    setStartedBoth(false)
    setPlayersBoth([])
  }, [resetRuntime, setPlayersBoth, setStartedBoth])

  const handleMessage = useCallback(
    (from: PlayerId, raw: unknown) => {
      const current = roomRef.current
      if (!enabledRef.current || !current) return
      const message = parseNetMessage(raw)
      if (!message) return

      if (message.t === 'start') {
        if (current.isHost) return
        applyStart(message.players, message.config)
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
        return
      }

      if (message.t === 'input') {
        if (!current.isHost) return
        const match = hostMatchRef.current
        if (!match || !match.players.some((player) => player.id === from)) return
        const accepted = shouldAcceptInput(
          inputSessionRef.current,
          processedSeqRef.current,
          from,
          message,
          () => {
            remoteQueuesRef.current.delete(from)
            remoteLastRef.current.delete(from)
            remoteLastAtRef.current.delete(from)
          },
        )
        if (!accepted) return
        const queue = remoteQueuesRef.current.get(from) ?? []
        const last = queue[queue.length - 1]
        if (last && message.seq <= last.seq) return
        queue.push(message)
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
        snapshotRef.current = message
        lastSnapshotAtRef.current = now
        setReady(true)

        const acked = message.ack[current.myId] ?? 0
        if (acked !== lastAckRef.current) {
          lastAckRef.current = acked
          lastAckAtRef.current = now
          if (acked > 0) setControlsWarning(false)
        } else if (
          seqRef.current > 1 &&
          !hostPausedRef.current &&
          message.time > 1 &&
          now - lastAckAtRef.current > ACK_TIMEOUT_MS
        ) {
          const gap = lastInputSentRef.current - acked
          if (gap > ACK_GAP_LIMIT) setControlsWarning(true)
        }

        for (const name of message.sfx) onSfxRef.current?.(name)

        const myTank = message.tanks.find(
          (tank) => tank.playerIndex === localIndexRef.current,
        )
        if (myTank) {
          if (lastLocalHpRef.current > 0 && myTank.hp < lastLocalHpRef.current - 0.5) {
            onSfxRef.current?.('hit')
          }
          lastLocalHpRef.current = myTank.hp
        }

        if (message.finished) {
          const key = `over:${message.winnerPlayerId ?? message.winnerName}`
          if (matchOverKeyRef.current !== key) {
            matchOverKeyRef.current = key
            const view = viewWorldRef.current
            if (view) {
              applySnapshot(view, message)
              setMatchOver(
                buildMatchOver(
                  view,
                  matchPlayersRef.current,
                  message.winnerName,
                  message.winnerPlayerId,
                  message.winnerTeam,
                  message.roundWins,
                ),
              )
            }
          }
        }
      }
    },
    [applyStart, buildMatchOver, endMatch, setControlsWarning],
  )

  const playAgain = useCallback(() => {
    const current = roomRef.current
    if (!current || !enabledRef.current) return
    if (current.isHost) {
      startMatch()
    } else {
      current.sendTo(current.hostId, { t: 'rematch', v: PROTOCOL_VERSION })
      setRematchRequested(true)
    }
  }, [startMatch])

  const handlePlayerLeft = useCallback((playerId: PlayerId) => {
    const current = roomRef.current
    if (!current?.isHost || !startedRef.current) return
    const match = hostMatchRef.current
    if (!match) return
    removeOnlinePlayer(match, playerId)
    setPlayersBoth(match.players)
  }, [setPlayersBoth])

  const handlePlayerRejoin = useCallback(
    (playerId: PlayerId) => {
      // A reconnected peer may restart its sequence numbers from 1. Clear all
      // host-side input bookkeeping so the fresh stream is accepted at once.
      remoteQueuesRef.current.delete(playerId)
      remoteLastRef.current.delete(playerId)
      remoteLastAtRef.current.delete(playerId)
      processedSeqRef.current.delete(playerId)
      inputSessionRef.current.delete(playerId)

      if (roomRef.current?.myId === playerId) {
        seqRef.current = 1
        sessionRef.current = nextInputSession()
        lastAckRef.current = 0
        lastAckAtRef.current = 0
        lastInputSentRef.current = 0
        lastInputSentAtRef.current = 0
        setControlsWarning(false)
      }
    },
    [setControlsWarning],
  )

  useEffect(() => {
    if (!enabled || !room || !started) return
    const canvas = canvasRef.current
    if (!canvas) return

    let raf = 0
    let previous = performance.now()
    let hostAccumulator = 0
    let clientAccumulator = 0
    let lastSnapshotSent = 0
    let lastHudAt = 0

    const ackMap = (myId: PlayerId): Record<PlayerId, number> => {
      const ack: Record<PlayerId, number> = { [myId]: processedSeqRef.current.get(myId) ?? 0 }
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
      tracker.sentPerSec = Math.round(((stats.bytesSent - tracker.bytesSent) * 1000) / elapsed)
      tracker.receivedPerSec = Math.round(
        ((stats.bytesReceived - tracker.bytesReceived) * 1000) / elapsed,
      )
      tracker.bytesSent = stats.bytesSent
      tracker.bytesReceived = stats.bytesReceived
      tracker.at = now
    }

    const takeRemoteControls = (
      playerId: PlayerId,
      now: number,
    ): PlayerControls | null => {
      const queue = remoteQueuesRef.current.get(playerId)
      let input = remoteLastRef.current.get(playerId) ?? null
      if (queue && queue.length > 0) {
        const take = queue.length > 8 ? 2 : 1
        for (let i = 0; i < take && queue.length > 0; i += 1) {
          input = queue.shift() as InputMessage
          if (input) {
            remoteLastRef.current.set(playerId, input)
            processedSeqRef.current.set(playerId, input.seq)
          }
        }
      } else if (now - (remoteLastAtRef.current.get(playerId) ?? 0) > REMOTE_TIMEOUT_MS) {
        input = null
      }
      return input ? controlsFromInput(input) : null
    }

    const updateHost = (now: number, dt: number) => {
      const renderer = rendererRef.current
      const match = hostMatchRef.current
      if (!renderer || !match) return

      if (!hostPausedRef.current) {
        hostAccumulator = Math.min(0.2, hostAccumulator + dt)
        const controls = sampleControls()
        while (hostAccumulator >= ONLINE_FIXED_STEP) {
          const byIndex = new Map<number, PlayerControls>()
          for (let index = 0; index < match.players.length; index += 1) {
            const player = match.players[index]
            if (player.id === room.myId) {
              byIndex.set(index, controls)
            } else {
              const remote = takeRemoteControls(player.id, now)
              if (remote) byIndex.set(index, remote)
            }
          }
          stepOnlineMatch(match, byIndex, ONLINE_FIXED_STEP)
          hostAccumulator -= ONLINE_FIXED_STEP
        }
      }

      if (match.finished && matchOverKeyRef.current === null) {
        const key = `over:${match.winnerPlayerId ?? match.winnerName}:${match.tick}`
        matchOverKeyRef.current = key
        setMatchOver(
          buildMatchOver(
            match.world,
            match.players,
            match.winnerName,
            match.winnerPlayerId,
            match.winnerTeam,
            match.roundWins,
          ),
        )
      }

      if (now - lastSnapshotSent >= SNAPSHOT_MS) {
        lastSnapshotSent = now
        room.broadcast(serializeSnapshotCompact(match, ackMap(room.myId)))
        // Sound events travel with the snapshot so clients hear the same fight.
        for (const name of match.sfx) onSfxRef.current?.(name)
        match.sfx.length = 0
      }

      if (now - lastHudAt >= 100) {
        lastHudAt = now
        setHud(
          onlineHud(match.world, match.winnerName, match.finished, match.world.countdown, {
            config: match.config,
            round: match.round,
            rounds: match.config.rounds,
            roundWins: match.roundWins,
            winnerTeam: match.winnerTeam,
          }),
        )
      }

      inputManagerRef.current?.setView(renderer.view)
      renderer.draw(match.world)
    }

    const updateClient = (now: number, dt: number) => {
      const renderer = rendererRef.current
      if (!renderer) return
      const controls = sampleControls()
      clientAccumulator = hostPausedRef.current
        ? 0
        : Math.min(0.2, clientAccumulator + dt)

      const latest = snapshotRef.current
      const view = viewWorldRef.current
      const myTank = latest?.tanks.find(
        (tank) => tank.playerIndex === localIndexRef.current,
      )
      const tankX = myTank?.x ?? (view ? view.map.width / 2 : 0)
      const tankY = myTank?.y ?? (view ? view.map.height / 2 : 0)
      const turretAngle = myTank?.turretAngle ?? 0

      while (clientAccumulator >= ONLINE_FIXED_STEP) {
        const input = makeInput(controls, seqRef.current++, tankX, tankY, turretAngle)
        room.sendTo(room.hostId, input)
        clientAccumulator -= ONLINE_FIXED_STEP
      }
      const sent = seqRef.current - 1
      if (sent > lastInputSentRef.current) {
        lastInputSentRef.current = sent
        lastInputSentAtRef.current = now
      }

      if (!view || !latest) return
      applySnapshot(view, latest)
      const elapsed = Math.min(0.12, Math.max(0, (now - lastSnapshotAtRef.current) / 1000))
      if (!hostPausedRef.current) extrapolateWorld(view, elapsed)
      view.countdown = Math.max(0, latest.countdown - elapsed)

      if (now - lastHudAt >= 100) {
        lastHudAt = now
        setHud(
          onlineHud(view, latest.winnerName, latest.finished, view.countdown, {
            config: matchConfigRef.current,
            round: latest.round,
            rounds: latest.rounds,
            roundWins: latest.roundWins,
            winnerTeam: latest.winnerTeam,
          }),
        )
      }

      inputManagerRef.current?.setView(renderer.view)
      renderer.draw(view)
    }

    const frame = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - previous) / 1000))
      previous = now

      if (room.isHost) updateHost(now, dt)
      else updateClient(now, dt)

      trackNetStats(now)
      inputManagerRef.current?.endFrame(now)
      raf = requestAnimationFrame(frame)
    }

    const setPaused = (paused: boolean) => {
      if (!room.isHost || hostPausedRef.current === paused) return
      hostPausedRef.current = paused
      setHostPaused(paused)
      room.broadcast({ t: paused ? 'pause' : 'resume', v: PROTOCOL_VERSION })
    }

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        setPaused(true)
        return
      }
      setPaused(false)
      previous = performance.now()
      hostAccumulator = 0
      clientAccumulator = 0
    }
    document.addEventListener('visibilitychange', onVisibility)

    raf = requestAnimationFrame(frame)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      cancelAnimationFrame(raf)
    }
  }, [buildMatchOver, canvasRef, enabled, makeInput, room, sampleControls, started])

  const getInputHealth = useCallback((): InputHealth | null => {
    const current = roomRef.current
    if (!current || !startedRef.current) return null
    const now = performance.now()
    if (current.isHost) {
      return {
        role: 'host',
        session: sessionRef.current,
        sent: 0,
        acked: 0,
        sentAgeMs: null,
        warning: controlsWarningRef.current,
        peers: matchPlayersRef.current
          .filter((player) => player.id !== current.myId)
          .map((player) => ({
            id: player.id,
            session: inputSessionRef.current.get(player.id) ?? null,
            seq: processedSeqRef.current.get(player.id) ?? 0,
            ageMs: remoteLastAtRef.current.has(player.id)
              ? now - (remoteLastAtRef.current.get(player.id) ?? now)
              : null,
          })),
      }
    }
    return {
      role: 'guest',
      session: sessionRef.current,
      sent: lastInputSentRef.current,
      acked: lastAckRef.current,
      sentAgeMs: lastInputSentAtRef.current
        ? now - lastInputSentAtRef.current
        : null,
      warning: controlsWarningRef.current,
      peers: [],
    }
  }, [])

  return {
    started,
    ready,
    hud,
    matchOver,
    rematchRequested,
    hostPaused,
    controlsWarning,
    matchPlayers,
    matchConfig,
    startMatch,
    playAgain,
    endMatch,
    handleMessage,
    handlePlayerLeft,
    handlePlayerRejoin,
    getInput: () => inputManagerRef.current,
    getNetStats: () => netStatsRef.current,
    getInputHealth,
  }
}

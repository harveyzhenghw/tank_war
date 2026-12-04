import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  getStablePlayerId,
  hostRoom,
  joinRoom,
  type PlayerId,
  type PlayerInfo,
  type Room,
  type RoomStatus,
} from '../net'

const GAME = 'tank-war'

interface Options {
  onMessage?: (from: PlayerId, data: unknown) => void
  onJoin?: (player: PlayerInfo) => void
  onLeave?: (player: PlayerInfo) => void
  onRejoin?: (player: PlayerInfo) => void
  onDrop?: (player: PlayerInfo) => void
  onHostChanged?: (hostId: PlayerId) => void
  name?: string
}

function initialStatus(): RoomStatus {
  return { phase: 'idle', signaling: 'closed' }
}

function displayName(): string {
  return `Player ${getStablePlayerId().slice(-4).toUpperCase()}`
}

/**
 * React adapter over the transport-agnostic room layer. Swapping PeerJS for
 * another transport only changes `src/net/`, not this hook or the game.
 */
export function useNetRoom({
  onMessage,
  onJoin,
  onLeave,
  onRejoin,
  onDrop,
  onHostChanged,
  name,
}: Options = {}) {
  const [status, setStatus] = useState<RoomStatus>(initialStatus)
  const [players, setPlayers] = useState<PlayerInfo[]>([])
  const [code, setCode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [myId, setMyId] = useState('')
  const [hostId, setHostId] = useState('')
  const [isHost, setIsHost] = useState(false)

  const roomRef = useRef<Room | null>(null)
  const onMessageRef = useRef(onMessage)
  const onJoinRef = useRef(onJoin)
  const onLeaveRef = useRef(onLeave)
  const onRejoinRef = useRef(onRejoin)
  const onDropRef = useRef(onDrop)
  const onHostChangedRef = useRef(onHostChanged)
  const nameRef = useRef(name)
  onMessageRef.current = onMessage
  onJoinRef.current = onJoin
  onLeaveRef.current = onLeave
  onRejoinRef.current = onRejoin
  onDropRef.current = onDrop
  onHostChangedRef.current = onHostChanged
  nameRef.current = name

  const sync = useCallback((room: Room | null) => {
    if (!room) {
      setPlayers([])
      setCode(null)
      setMyId('')
      setHostId('')
      setIsHost(false)
      return
    }
    setPlayers([...room.players])
    setCode(room.code)
    setMyId(room.myId)
    setHostId(room.hostId)
    setIsHost(room.isHost)
    setStatus(room.status)
  }, [])

  const handlers = useMemo(
    () => ({
      onMessage: (from: PlayerId, data: unknown) => {
        onMessageRef.current?.(from, data)
      },
      onJoin: (player: PlayerInfo) => {
        onJoinRef.current?.(player)
        sync(roomRef.current)
      },
      onLeave: (player: PlayerInfo) => {
        onLeaveRef.current?.(player)
        sync(roomRef.current)
      },
      onRejoin: (player: PlayerInfo) => {
        onRejoinRef.current?.(player)
        sync(roomRef.current)
      },
      onDrop: (player: PlayerInfo) => {
        onDropRef.current?.(player)
        sync(roomRef.current)
      },
      onHostChanged: (hostId: PlayerId) => {
        onHostChangedRef.current?.(hostId)
        sync(roomRef.current)
      },
      onStatus: (next: RoomStatus) => {
        setStatus(next)
        setError(next.phase === 'error' ? (next.message ?? 'The room failed.') : null)
        sync(roomRef.current)
      },
    }),
    [sync],
  )

  const leave = useCallback(() => {
    const room = roomRef.current
    roomRef.current = null
    if (room) room.close()
    setStatus(initialStatus())
    setError(null)
    sync(null)
  }, [sync])

  const host = useCallback(() => {
    leave()
    const room = hostRoom(GAME, handlers, {
      name: nameRef.current?.trim() || displayName(),
      maxPlayers: 4,
    })
    roomRef.current = room
    setError(null)
    sync(room)
  }, [handlers, leave, sync])

  const join = useCallback(
    (input: string) => {
      leave()
      try {
        const room = joinRoom(GAME, input, handlers, {
          name: nameRef.current?.trim() || displayName(),
          maxPlayers: 4,
        })
        roomRef.current = room
        setError(null)
        sync(room)
      } catch (cause) {
        const message =
          cause instanceof Error ? cause.message : 'Could not join the room.'
        setError(message)
        setStatus({ phase: 'error', signaling: 'closed', message })
      }
    },
    [handlers, leave, sync],
  )

  const sendTo = useCallback((to: PlayerId, data: unknown) => {
    roomRef.current?.sendTo(to, data)
  }, [])

  const broadcast = useCallback((data: unknown) => {
    roomRef.current?.broadcast(data)
  }, [])

  useEffect(() => {
    return () => {
      const room = roomRef.current
      roomRef.current = null
      if (room) room.close()
    }
  }, [])

  return {
    status,
    phase: status.phase,
    players,
    code,
    error,
    myId,
    hostId,
    isHost,
    host,
    join,
    leave,
    sendTo,
    broadcast,
    room: roomRef.current,
  }
}

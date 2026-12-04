import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { formatRoomCode, normalizeRoomCode } from '../net'
import type { PlayerId, PlayerInfo, RoomPhase } from '../net'
import { useNetRoom } from '../online/useNetRoom'
import { useOnlineMatch } from '../online/useOnlineMatch'
import { useConnectionState } from '../online/useConnectionState'
import { useWakeLock } from '../online/useWakeLock'
import {
  debugFromSearch,
  parseNetworkConditions,
  relayOnlyFromSearch,
} from '../net/simulate'
import { AudioEngine } from '../audio/synth'
import type { SfxName } from '../engine/types'
import { prefersTouch } from '../settings'
import type { Settings } from '../settings'
import { NetDebugOverlay } from './NetDebugOverlay'
import { TouchControls } from './TouchControls'

interface Props {
  onBack: () => void
  settings: Settings
}

function secureContextWarning(): string | null {
  if (typeof window === 'undefined') return null
  const localhost =
    window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
  if (window.isSecureContext || localhost) return null
  return 'Online play requires HTTPS or localhost so the browser can open a WebRTC connection.'
}

async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch {
    // Fall through to the legacy copy path.
  }

  try {
    const area = document.createElement('textarea')
    area.value = value
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const copied = document.execCommand('copy')
    document.body.removeChild(area)
    return copied
  } catch {
    return false
  }
}

export function OnlineVersusScreen({ onBack, settings }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const matchMessageRef = useRef<(from: PlayerId, data: unknown) => void>(() => {})
  const matchApiRef = useRef<ReturnType<typeof useOnlineMatch> | null>(null)
  const joinRoomRef = useRef<(code: string) => void>(() => {})
  const audioRef = useRef<AudioEngine | null>(null)
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const copyTimerRef = useRef<number | null>(null)

  // Read an invite link once. The code is kept in state so React StrictMode's
  // double effect run still joins exactly once.
  const [inviteCode] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null
    const params = new URLSearchParams(window.location.search)
    const raw = params.get('room')
    if (!raw) return null
    const normalized = normalizeRoomCode(raw)
    if (normalized.length < 4) return null
    // Remove only the invite parameter so `?debug=1`, `?lag=` and `?relay=1`
    // survive a shared invite link.
    params.delete('room')
    const rest = params.toString()
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${rest ? `?${rest}` : ''}`,
    )
    return normalized
  })

  const [joinCode, setJoinCode] = useState('')
  const [copied, setCopied] = useState<'code' | 'link' | null>(null)
  const [leaveConfirm, setLeaveConfirm] = useState(false)
  const [leaveTarget, setLeaveTarget] = useState<'lobby' | 'menu'>('lobby')
  const [dropped, setDropped] = useState<PlayerInfo[]>([])
  const [switchingHost, setSwitchingHost] = useState(false)
  const switchTimerRef = useRef<number | null>(null)
  const [debugOpen, setDebugOpen] = useState(debugFromSearch)
  const [conditions] = useState(parseNetworkConditions)
  const [relayOnly] = useState(relayOnlyFromSearch)

  const onRoomMessage = useCallback((from: PlayerId, data: unknown) => {
    matchMessageRef.current(from, data)
  }, [])

  const onPlayerLeave = useCallback((player: PlayerInfo) => {
    setDropped((list) => list.filter((item) => item.id !== player.id))
    matchApiRef.current?.handlePlayerLeft(player.id)
  }, [])

  const onPlayerDrop = useCallback((player: PlayerInfo) => {
    setDropped((list) =>
      list.some((item) => item.id === player.id) ? list : [...list, player],
    )
  }, [])

  const onPlayerRejoin = useCallback((player: PlayerInfo) => {
    setDropped((list) => list.filter((item) => item.id !== player.id))
  }, [])

  const onHostChanged = useCallback(() => {
    // Snapshots are not a full simulation, so migration honestly restarts the
    // match from the lobby instead of pretending the old round is intact.
    matchApiRef.current?.endMatch()
    setSwitchingHost(true)
    if (switchTimerRef.current !== null) window.clearTimeout(switchTimerRef.current)
    switchTimerRef.current = window.setTimeout(() => setSwitchingHost(false), 2500)
  }, [])

  const room = useNetRoom({
    onMessage: onRoomMessage,
    onLeave: onPlayerLeave,
    onDrop: onPlayerDrop,
    onRejoin: onPlayerRejoin,
    onHostChanged,
  })
  joinRoomRef.current = room.join

  const inRoom = room.phase === 'connected' || room.phase === 'reconnecting'

  const playSfx = useCallback((name: SfxName) => {
    audioRef.current?.play(name)
  }, [])

  const openLeaveConfirm = useCallback(() => {
    setLeaveTarget('lobby')
    setLeaveConfirm(true)
  }, [])

  const match = useOnlineMatch({
    canvasRef,
    enabled: inRoom,
    room: room.room,
    binds: settings.binds,
    steerMode: settings.steerMode,
    onSfx: playSfx,
    onPause: openLeaveConfirm,
  })
  matchMessageRef.current = match.handleMessage
  matchApiRef.current = match

  useWakeLock(inRoom && match.started)
  const connection = useConnectionState()

  const warning = secureContextWarning()
  const touchEnabled =
    settings.touch === 'on' || (settings.touch === 'auto' && prefersTouch())
  const inviteUrl = room.code
    ? `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(
        formatRoomCode(room.code),
      )}`
    : ''

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      if (switchTimerRef.current !== null) window.clearTimeout(switchTimerRef.current)
    }
  }, [])

  // Three-finger tap toggles the same overlay as `?debug=1`, which matters on a
  // phone where editing the URL mid-match is not practical.
  useEffect(() => {
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length >= 3) setDebugOpen((open) => !open)
    }
    window.addEventListener('touchstart', onTouchStart, { passive: true })
    return () => window.removeEventListener('touchstart', onTouchStart)
  }, [])

  useEffect(() => {
    if (!inRoom) return
    const audio = new AudioEngine({
      master: settingsRef.current.master,
      sfx: settingsRef.current.sfx,
      music: settingsRef.current.music,
    })
    audioRef.current = audio
    audio.ensure()
    const resume = () => audio.ensure()
    window.addEventListener('pointerdown', resume)
    return () => {
      window.removeEventListener('pointerdown', resume)
      audio.destroy()
      if (audioRef.current === audio) audioRef.current = null
    }
  }, [inRoom])

  useEffect(() => {
    audioRef.current?.setVolumes({
      master: settings.master,
      sfx: settings.sfx,
      music: settings.music,
    })
  }, [settings])

  // A shared invite link opens the join screen with the code already filled in
  // and joins on the next tick, after StrictMode has settled its effects.
  useEffect(() => {
    if (!inviteCode) return
    setJoinCode(inviteCode)
    const timer = window.setTimeout(() => joinRoomRef.current(inviteCode), 0)
    return () => window.clearTimeout(timer)
  }, [inviteCode])

  const markCopied = (kind: 'code' | 'link', ok: boolean) => {
    setCopied(ok ? kind : null)
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopied(null), 1800)
  }

  const copyRoomCode = async () => {
    if (!room.code) return
    markCopied('code', await copyText(formatRoomCode(room.code)))
  }

  const copyInviteLink = async () => {
    if (!inviteUrl) return
    markCopied('link', await copyText(inviteUrl))
  }

  const submitJoin = (event: FormEvent) => {
    event.preventDefault()
    room.join(joinCode)
  }

  const leaveRoom = (target: 'lobby' | 'menu' = leaveTarget) => {
    setLeaveConfirm(false)
    setDropped([])
    room.leave()
    if (target === 'menu') onBack()
  }

  const exitToMenu = () => {
    if (inRoom) {
      setLeaveTarget('menu')
      setLeaveConfirm(true)
      return
    }
    room.leave()
    onBack()
  }

  const roundInfo = match.roundOver
  const matchOver = roundInfo?.matchWinner != null
  const decidingWinner = roundInfo
    ? (matchOver ? roundInfo.matchWinner : roundInfo.winner)
    : null
  const localWon = decidingWinner === room.myId
  const names = new Map<PlayerId, string>()
  for (const player of match.matchPlayers) names.set(player.id, player.name)
  const nameFor = (id: PlayerId | null): string =>
    (id && names.get(id)) || 'A player'

  return (
    <div className="screen online-screen">
      <div className="topbar">
        <button className="btn btn-ghost btn-sm" onClick={exitToMenu}>
          ← Menu
        </button>
        <h2>Online Battle</h2>
        <span className="spacer" />
        {inRoom && (
          <span className="online-pill">
            <i />
            {room.phase === 'reconnecting'
              ? 'Reconnecting'
              : `${room.players.length}/4 · ${room.isHost ? 'Host' : 'Guest'}`}
          </span>
        )}
      </div>

      {warning && <div className="online-warning">{warning}</div>}

      {!connection.online && (
        <div className="online-warning">
          You are offline. The connection keeps retrying and the match resumes when
          the network returns.
        </div>
      )}

      {!inRoom && (
        <OnlineLobby
          phase={room.phase}
          isHost={room.isHost}
          roomCode={room.code}
          inviteUrl={inviteUrl}
          error={room.error}
          joinCode={joinCode}
          copied={copied}
          onJoinCode={setJoinCode}
          onHost={room.host}
          onJoin={submitJoin}
          onCopyCode={copyRoomCode}
          onCopyLink={copyInviteLink}
          onCancel={room.leave}
          onMenu={() => {
            room.leave()
            onBack()
          }}
        />
      )}

      {inRoom && !match.started && (
        <ConnectedLobby
          code={room.code}
          inviteUrl={inviteUrl}
          players={room.players}
          dropped={dropped}
          myId={room.myId}
          isHost={room.isHost}
          copied={copied}
          reconnecting={room.phase === 'reconnecting'}
          switchingHost={switchingHost}
          onCopyCode={copyRoomCode}
          onCopyLink={copyInviteLink}
          onStart={match.startMatch}
          onLeave={() => leaveRoom('lobby')}
          onMenu={() => leaveRoom('menu')}
        />
      )}

      {inRoom && match.started && (
        <div className="online-game-wrap">
          <div className="online-game-frame">
            <canvas
              ref={canvasRef}
              className="online-canvas"
              width={800}
              height={600}
              tabIndex={0}
              aria-label="Online tank arena"
            />

            {touchEnabled && <TouchControls getInput={match.getInput} actions={false} />}

            {room.phase === 'reconnecting' ? (
              <div className="online-banner">
                {room.status.message ?? 'Reconnecting to the host…'}
              </div>
            ) : (
              dropped.length > 0 && (
                <div className="online-banner">
                  {dropped.map((player) => player.name).join(', ')} reconnecting…
                </div>
              )
            )}

            {switchingHost && (
              <div className="overlay">
                <div className="modal">
                  <h1>Switching Host…</h1>
                  <p className="sub">
                    The host left. A new host is taking over and the match will
                    restart from the lobby.
                  </p>
                </div>
              </div>
            )}

            {match.hostPaused && !roundInfo && (
              <div className="overlay">
                <div className="modal">
                  <h1>Match Paused</h1>
                  <p className="sub">
                    The host switched tabs or locked their screen. The match resumes
                    automatically when they return.
                  </p>
                </div>
              </div>
            )}

            {roundInfo && (
              <div className="overlay">
                <div className="modal">
                  <h1 className={localWon ? 'victory' : 'defeat'}>
                    {matchOver
                      ? localWon
                        ? 'Match Won'
                        : 'Match Lost'
                      : localWon
                        ? 'Round Won'
                        : 'Round Lost'}
                  </h1>
                  <p className="sub">
                    {matchOver
                      ? `${nameFor(roundInfo.matchWinner)} wins the match. First to three round wins.`
                      : `${nameFor(roundInfo.winner)} wins the round. The next round starts automatically.`}
                  </p>
                  <div className="result-stats online-scoreboard">
                    {match.matchPlayers.map((player) => (
                      <div className="result-stat" key={player.id}>
                        <small>{player.name}</small>
                        <strong>{roundInfo.wins[player.id] ?? 0}</strong>
                      </div>
                    ))}
                  </div>
                  {matchOver && room.isHost && match.rematchRequested && (
                    <p className="online-rematch-note">
                      A player has requested a rematch.
                    </p>
                  )}
                  {matchOver && !room.isHost && match.rematchRequested && (
                    <p className="online-rematch-note">
                      Rematch requested. Waiting for the host…
                    </p>
                  )}
                  <div className="modal-actions">
                    {matchOver ? (
                      <button
                        className="btn btn-primary"
                        onClick={match.playAgain}
                        disabled={!room.isHost && match.rematchRequested}
                      >
                        {room.isHost
                          ? 'Rematch'
                          : match.rematchRequested
                            ? 'Rematch Requested'
                            : 'Request Rematch'}
                      </button>
                    ) : room.isHost ? (
                      <button className="btn btn-primary" onClick={match.playAgain}>
                        Start Next Round
                      </button>
                    ) : (
                      <span className="online-rematch-note">Next round starting…</span>
                    )}
                    <button
                      className="btn btn-ghost"
                      onClick={() => {
                        setLeaveTarget('lobby')
                        setLeaveConfirm(true)
                      }}
                    >
                      Leave Room
                    </button>
                  </div>
                </div>
              </div>
            )}

            {leaveConfirm && (
              <div className="overlay">
                <div className="modal">
                  <h1>Leave Room?</h1>
                  <p className="sub">
                    The connection will close for you and this round will be abandoned.
                  </p>
                  <div className="modal-actions">
                    <button className="btn" onClick={() => setLeaveConfirm(false)}>
                      Keep Playing
                    </button>
                    <button className="btn btn-danger" onClick={() => leaveRoom()}>
                      {leaveTarget === 'menu' ? 'Leave to Menu' : 'Leave Room'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="online-game-footer">
            <span>
              <kbd>WASD</kbd> / left stick drive · mouse / right stick aim · click /{' '}
              <kbd>Space</kbd> fire
            </span>
            <span className="online-footer-hint">
              {touchEnabled ? 'Touch controls active' : 'Esc to leave'}
            </span>
          </div>
        </div>
      )}

      <NetDebugOverlay
        open={debugOpen}
        onClose={() => setDebugOpen(false)}
        room={room.room}
        getStats={match.getNetStats}
        conditions={conditions}
        relayOnly={relayOnly}
        connection={connection}
      />
    </div>
  )
}

interface LobbyProps {
  phase: RoomPhase
  isHost: boolean
  roomCode: string | null
  inviteUrl: string
  error: string | null
  joinCode: string
  copied: 'code' | 'link' | null
  onJoinCode: (value: string) => void
  onHost: () => void
  onJoin: (event: FormEvent) => void
  onCopyCode: () => void
  onCopyLink: () => void
  onCancel: () => void
  onMenu: () => void
}

function OnlineLobby({
  phase,
  isHost,
  roomCode,
  inviteUrl,
  error,
  joinCode,
  copied,
  onJoinCode,
  onHost,
  onJoin,
  onCopyCode,
  onCopyLink,
  onCancel,
  onMenu,
}: LobbyProps) {
  if (phase === 'idle') {
    return (
      <div className="online-lobby">
        <div className="two-col">
          <section className="panel online-panel">
            <div className="panel-title">Create a room</div>
            <h3 className="online-heading">Host a battle</h3>
            <p className="online-copy">
              Generate a short room code and send the invite link to up to three
              friends. Your browser becomes the match authority — no game server is
              involved.
            </p>
            <button className="btn btn-primary btn-lg" onClick={onHost}>
              Create Room (Host)
            </button>
            <p className="online-small">
              Everyone needs this page open. WebRTC works best on home or mobile
              networks.
            </p>
          </section>

          <section className="panel online-panel">
            <div className="panel-title">Join a room</div>
            <h3 className="online-heading">Enter a room code</h3>
            <form onSubmit={onJoin} className="online-join-form">
              <label htmlFor="online-room-code" className="visually-hidden">
                Room code
              </label>
              <input
                id="online-room-code"
                className="online-code-input"
                value={joinCode}
                onChange={(event) => onJoinCode(event.target.value.toUpperCase())}
                placeholder="AB7K"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={20}
              />
              <button className="btn btn-primary" type="submit">
                Join Room
              </button>
            </form>
            <p className="online-copy">
              Paste the code from the host, or open their invite link. Codes are
              case-insensitive and can be pasted with or without separators.
            </p>
          </section>
        </div>

        {error && <div className="online-error">{error}</div>}

        <div className="online-rules">
          <div>
            <strong>2–4 players</strong>
            <span>Last tank standing wins the round. First to three round wins takes the match.</span>
          </div>
          <div>
            <strong>Host authoritative</strong>
            <span>The host resolves hits, health and round wins for every player.</span>
          </div>
          <div>
            <strong>Late joiners</strong>
            <span>A player who joins mid-match waits in the lobby for the next match.</span>
          </div>
        </div>
      </div>
    )
  }

  if (phase === 'connecting') {
    return (
      <div className="online-lobby">
        <section className="panel online-wait-panel">
          <div className="panel-title">{isHost ? 'Opening room' : 'Connecting'}</div>
          <div className="online-spinner" aria-label="Connecting" />
          <h3 className="online-heading">
            {isHost
              ? 'Preparing the arena'
              : roomCode
                ? `Joining ${formatRoomCode(roomCode)}`
                : 'Connecting'}
          </h3>
          <p className="online-copy online-centred">
            {isHost
              ? 'Reserving a room code and opening a signaling channel.'
              : 'Waiting for the host to answer. This usually takes a few seconds.'}
          </p>
          {error && <div className="online-error">{error}</div>}
          <button className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        </section>
      </div>
    )
  }

  return (
    <div className="online-lobby">
      <section className="panel online-wait-panel">
        <div className="panel-title">
          {phase === 'closed' ? 'Room closed' : 'Room error'}
        </div>
        <h3 className="online-heading">
          {phase === 'closed' ? 'The connection ended' : 'The room could not start'}
        </h3>
        <p className="online-copy online-centred">
          {error ?? 'The connection was closed.'}
        </p>
        <div className="modal-actions">
          <button className="btn btn-primary" onClick={onCancel}>
            Back to Lobby
          </button>
          <button className="btn btn-ghost" onClick={onMenu}>
            Main Menu
          </button>
        </div>
        {isHost && <p className="online-small">Your room is closed.</p>}
      </section>
    </div>
  )
}

interface ConnectedLobbyProps {
  code: string | null
  inviteUrl: string
  players: readonly PlayerInfo[]
  dropped: readonly PlayerInfo[]
  myId: PlayerId
  isHost: boolean
  copied: 'code' | 'link' | null
  reconnecting: boolean
  switchingHost: boolean
  onCopyCode: () => void
  onCopyLink: () => void
  onStart: () => boolean
  onLeave: () => void
  onMenu: () => void
}

function ConnectedLobby({
  code,
  inviteUrl,
  players,
  dropped,
  myId,
  isHost,
  copied,
  reconnecting,
  switchingHost,
  onCopyCode,
  onCopyLink,
  onStart,
  onLeave,
  onMenu,
}: ConnectedLobbyProps) {
  const emptySlots = Math.max(0, 4 - players.length - dropped.length)

  return (
    <div className="online-lobby">
      <section className="panel online-wait-panel">
        <div className="panel-title">
          {switchingHost
            ? 'Switching host'
            : reconnecting
              ? 'Reconnecting'
              : isHost
                ? 'Room open'
                : 'In the room'}
        </div>
        <h3 className="online-heading">
          {code ? formatRoomCode(code) : 'Room'}
        </h3>
        <p className="online-copy online-centred">
          {switchingHost
            ? 'The previous host left. A new host is taking over; the match restarts from this lobby.'
            : isHost
              ? 'Share the code or invite link, then start when at least two players are ready.'
              : 'Waiting for the host to start the match.'}
        </p>

        {code && (
          <div className="online-code-box">
            <strong>{formatRoomCode(code)}</strong>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn btn-sm" onClick={onCopyCode}>
                {copied === 'code' ? 'Copied' : 'Copy Code'}
              </button>
              <button className="btn btn-sm btn-ghost" onClick={onCopyLink}>
                {copied === 'link' ? 'Copied' : 'Copy Invite Link'}
              </button>
            </div>
          </div>
        )}

        {inviteUrl && (
          <p className="online-small" style={{ wordBreak: 'break-all' }}>
            {inviteUrl}
          </p>
        )}

        <div className="online-roster">
          {players.map((player) => (
            <div className="online-roster-row" key={player.id}>
              <span className="online-roster-name">
                {player.name}
                {player.id === myId ? ' · You' : ''}
              </span>
              {player.isHost && <span className="online-roster-tag">Host</span>}
            </div>
          ))}
          {dropped.map((player) => (
            <div className="online-roster-row online-roster-empty" key={player.id}>
              <span className="online-roster-name">{player.name}</span>
              <span className="online-roster-tag">Reconnecting…</span>
            </div>
          ))}
          {Array.from({ length: emptySlots }, (_, index) => (
            <div className="online-roster-row online-roster-empty" key={`empty-${index}`}>
              <span className="online-roster-name">Waiting for player…</span>
            </div>
          ))}
        </div>

        <div className="modal-actions">
          {isHost ? (
            <button
              className="btn btn-primary"
              onClick={onStart}
              disabled={players.length < 2 || reconnecting}
            >
              {players.length < 2
                ? 'Waiting for players'
                : `Start Match (${players.length}/4)`}
            </button>
          ) : (
            <span className="online-rematch-note">
              {reconnecting ? 'Reconnecting…' : 'The host starts the match.'}
            </span>
          )}
          <button className="btn btn-ghost" onClick={onLeave}>
            Leave Room
          </button>
          <button className="btn btn-ghost" onClick={onMenu}>
            Main Menu
          </button>
        </div>
      </section>
    </div>
  )
}

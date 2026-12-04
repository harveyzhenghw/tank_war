import type {
  PlayerId,
  PlayerInfo,
  Room,
  RoomCode,
  RoomHandlers,
  RoomOptions,
  RoomStats,
  RoomStatus,
  Transport,
  TransportEvent,
  TransportLink,
} from './types'
import {
  NET_PROTOCOL_VERSION,
  envelopeSize,
  parseEnvelope,
  type Envelope,
} from './envelope'
import {
  clientPeerId,
  getStablePlayerId,
  hostPeerId,
  isValidRoomCode,
  makeRoomCode,
  normalizeRoomCode,
} from './ids'
import { buildSignalingConfigs } from './signaling'
import { loadIceServers } from './ice'
import {
  parseNetworkConditions,
  relayOnlyFromSearch,
  type NetworkConditions,
} from './simulate'
import { PeerJSTransport } from './peerjs-transport'

const DEFAULT_MAX_PLAYERS = 4
const DEFAULT_CONNECT_TIMEOUT_MS = 10_000
const DEFAULT_HEARTBEAT_INTERVAL_MS = 1000
const DEFAULT_LINK_TIMEOUT_MS = 5000
const DEFAULT_SLOT_RETENTION_MS = 30_000
const DEFAULT_RECONNECT_DELAY_MS = 2000
const DEFAULT_MAX_RECONNECT_ATTEMPTS = 10
/** A takeover plus the old host's ID release can take longer than a normal retry. */
const MIGRATION_RECONNECT_ATTEMPTS = 30
const HANDSHAKE_TIMEOUT_MS = 10_000
const HOST_ID_RETRIES = 4

interface RosterEntry {
  info: PlayerInfo
  link: TransportLink | null
  lastSeen: number
  dropped: boolean
}

function now(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now()
  }
  return Date.now()
}

function defaultTransportFactory(
  id: string | null,
  options: {
    iceServers: RTCIceServer[]
    signaling: ReturnType<typeof buildSignalingConfigs>
  },
): Transport {
  return new PeerJSTransport(id, options)
}

function rejectMessage(reason: string): string {
  switch (reason) {
    case 'full':
      return 'That room is full.'
    case 'version':
      return 'The other player is running a different version of the game.'
    case 'duplicate':
      return 'This player is already in the room.'
    default:
      return 'The room rejected the connection.'
  }
}

/**
 * Host-authoritative room over an injectable transport.
 *
 * Host: owns the roster and relays application messages between clients.
 * Client: keeps one link to the host, reconnects with the same stable player
 * ID, and lets the host keep its slot warm for 30 seconds.
 */
export class RoomImpl implements Room {
  private _isHost: boolean

  private readonly game: string
  private readonly migrationEnabled: boolean
  private readonly takeoverWindowMs: number
  private readonly conditions: NetworkConditions | null
  private readonly relayOnly: boolean
  private readonly handlers: RoomHandlers
  private readonly options: RoomOptions
  private readonly maxPlayers: number
  private readonly connectTimeoutMs: number
  private readonly heartbeatIntervalMs: number
  private readonly linkTimeoutMs: number
  private readonly slotRetentionMs: number
  private readonly reconnectDelayMs: number
  private readonly maxReconnectAttempts: number

  private _code: RoomCode
  private _myId: PlayerId
  private _hostId: PlayerId
  private _status: RoomStatus = {
    phase: 'connecting',
    signaling: 'connecting',
  }

  private readonly roster = new Map<PlayerId, RosterEntry>()
  private readonly linkOwners = new Map<TransportLink, PlayerId>()
  private readonly pendingLinks = new Map<TransportLink, ReturnType<typeof setTimeout>>()
  private readonly slotTimers = new Map<PlayerId, ReturnType<typeof setTimeout>>()
  private readonly pingSentAt = new Map<number, number>()
  private readonly simulatedTimers = new Set<ReturnType<typeof setTimeout>>()

  private transport: Transport | null = null
  private transportGeneration = 0
  private suppressCloseEvent = false
  private hostLink: TransportLink | null = null
  private clientLastSeen = 0
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private connectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private takeoverTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectAttempts = 0
  private hostIdAttempts = 0
  private takingOver = false
  private pingId = 0
  private epoch = 0
  private closed = false
  private welcomed = false
  private readonly startedAt = Date.now()
  private statsData: RoomStats = {
    startedAt: this.startedAt,
    bytesSent: 0,
    bytesReceived: 0,
    messagesSent: 0,
    messagesReceived: 0,
    messagesDropped: 0,
    epoch: 0,
    rttMs: null,
    peers: 1,
  }

  constructor(
    game: string,
    handlers: RoomHandlers,
    options: RoomOptions,
    isHost: boolean,
    code?: string,
  ) {
    this.game = game
    this.handlers = handlers
    this.options = options
    this._isHost = isHost
    this.migrationEnabled =
      options.hostMigration ??
      (typeof import.meta !== 'undefined' &&
        import.meta.env?.VITE_HOST_MIGRATION === 'true')
    this.takeoverWindowMs = options.takeoverWindowMs ?? 5000
    this.conditions =
      options.conditions === undefined
        ? parseNetworkConditions()
        : options.conditions
    this.relayOnly = options.relayOnly ?? relayOnlyFromSearch()
    this.maxPlayers = Math.min(
      Math.max(options.maxPlayers ?? DEFAULT_MAX_PLAYERS, 2),
      6,
    )
    this.connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS
    this.heartbeatIntervalMs =
      options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS
    this.linkTimeoutMs = options.linkTimeoutMs ?? DEFAULT_LINK_TIMEOUT_MS
    this.slotRetentionMs = options.slotRetentionMs ?? DEFAULT_SLOT_RETENTION_MS
    this.reconnectDelayMs = options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS
    const requestedReconnects =
      options.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECT_ATTEMPTS
    this.maxReconnectAttempts = this.migrationEnabled
      ? Math.max(requestedReconnects, MIGRATION_RECONNECT_ATTEMPTS)
      : requestedReconnects

    this._myId = options.playerId ?? getStablePlayerId()
    this._code = isHost ? makeRoomCode() : normalizeRoomCode(code ?? '')
    this._hostId = isHost ? this._myId : ''

    if (isHost) {
      this.roster.set(this._myId, {
        info: {
          id: this._myId,
          name: options.name?.trim() || 'Host',
          isHost: true,
          joinedAt: Date.now(),
        },
        link: null,
        lastSeen: now(),
        dropped: false,
      })
    }
  }

  get isHost(): boolean {
    return this._isHost
  }

  get code(): RoomCode {
    return this._code
  }

  get myId(): PlayerId {
    return this._myId
  }

  get hostId(): PlayerId {
    return this._hostId
  }

  get players(): readonly PlayerInfo[] {
    return [...this.roster.values()]
      .filter((entry) => !entry.dropped)
      .map((entry) => entry.info)
  }

  get status(): RoomStatus {
    return this._status
  }

  get stats(): RoomStats {
    return { ...this.statsData, epoch: this.epoch, peers: this.players.length }
  }

  start(): void {
    if (this.closed) return
    if (!this.isHost && !isValidRoomCode(this._code)) {
      this.fail('Enter a valid 4-character room code.')
      return
    }
    void this.openTransport()
  }

  send(to: PlayerId, data: unknown): void {
    this.sendTo(to, data)
  }

  sendTo(to: PlayerId, data: unknown): void {
    if (this.closed) return
    const envelope: Envelope = {
      k: 'app',
      v: NET_PROTOCOL_VERSION,
      from: this._myId,
      data,
    }
    if (this.isHost) {
      const entry = this.roster.get(to)
      if (entry?.link) this.sendEnvelope(entry.link, envelope)
      return
    }
    if (to === this._hostId && this.hostLink) {
      this.sendEnvelope(this.hostLink, envelope)
    }
  }

  broadcast(data: unknown, except?: PlayerId): void {
    if (this.closed) return
    const envelope: Envelope = {
      k: 'app',
      v: NET_PROTOCOL_VERSION,
      from: this._myId,
      data,
    }
    if (this.isHost) {
      for (const [id, entry] of this.roster) {
        if (id === this._myId || id === except || !entry.link) continue
        this.sendEnvelope(entry.link, envelope)
      }
      return
    }
    if (this.hostLink && except !== this._hostId) {
      this.sendEnvelope(this.hostLink, envelope)
    }
  }

  close(): void {
    if (this.closed) return
    const leave: Envelope = {
      k: 'leave',
      v: NET_PROTOCOL_VERSION,
      playerId: this._myId,
    }
    if (this.isHost) {
      for (const entry of this.roster.values()) {
        if (entry.link) this.sendEnvelope(entry.link, leave)
      }
    } else if (this.hostLink) {
      this.sendEnvelope(this.hostLink, leave)
    }
    this.teardown()
    this.setStatus({ phase: 'closed', signaling: 'closed' })
  }

  // -------------------------------------------------------------------------
  // Transport lifecycle
  // -------------------------------------------------------------------------

  private async openTransport(): Promise<void> {
    const generation = ++this.transportGeneration
    try {
      const iceServers = this.options.iceServers ?? (await loadIceServers())
      if (this.closed || generation !== this.transportGeneration) return
      const signaling = this.options.signaling ?? buildSignalingConfigs()
      const factory = this.options.transportFactory ?? defaultTransportFactory
      const peerId = this.isHost
        ? hostPeerId(this.game, this._code)
        : clientPeerId(this.game, this._code, this._myId)
      this.transport = factory(peerId, {
        iceServers,
        signaling,
        relayOnly: this.relayOnly,
      })
      this.transport.on((event) => this.handleTransportEvent(event))
    } catch (error) {
      if (generation !== this.transportGeneration) return
      this.fail(
        error instanceof Error
          ? error.message
          : 'Could not prepare the network connection.',
      )
    }
  }

  private handleTransportEvent(event: TransportEvent): void {
    if (this.closed) return
    if (event.type === 'close' && this.suppressCloseEvent) return
    switch (event.type) {
      case 'open':
        this.setStatus({
          phase: this.isHost ? 'connected' : 'connecting',
          signaling: 'connected',
          message: this.isHost ? undefined : 'Joining room…',
        })
        if (this.isHost) {
          this.startHeartbeat()
        } else {
          this.connectToHost()
        }
        return

      case 'reconnected':
        this.setStatus({ signaling: 'connected' })
        if (!this.isHost && !this.hostLink) this.connectToHost()
        return

      case 'disconnected':
        this.setStatus({ signaling: 'lost' })
        if (this.isHost) {
          // Existing data links can keep the match alive while signaling
          // reconnects. New players cannot join until it is back.
          this.startHeartbeat()
        }
        return

      case 'connection':
        if (this.isHost) this.acceptLink(event.link)
        return

      case 'fallback':
        this.setStatus({
          phase: 'connecting',
          signaling: 'connecting',
          message: `Switching signaling to ${event.to}…`,
        })
        return

      case 'error':
        if (this.isHost && event.error.type === 'unavailable-id') {
          this.retryHostId()
          return
        }
        this.fail(event.error.message)
        return

      case 'close':
        if (this.closed) return
        this.teardown()
        this.setStatus({
          phase: 'error',
          signaling: 'closed',
          message: 'The signaling connection closed.',
        })
        return

      default:
        return
    }
  }

  private retryHostId(): void {
    if (this.takingOver) {
      // A takeover must keep the existing code so clients keep retrying the
      // same deterministic host peer ID.
      if (this.hostIdAttempts >= HOST_ID_RETRIES) {
        this.fail('Could not take over the room. Ask the host to restart it.')
        return
      }
      this.hostIdAttempts += 1
      this.stopHeartbeat()
      this.destroyTransport()
      this.setStatus({
        phase: 'connecting',
        signaling: 'connecting',
        message: 'Switching host…',
      })
      setTimeout(() => {
        if (!this.closed) void this.openTransport()
      }, 1000)
      return
    }

    if (this.hostIdAttempts >= HOST_ID_RETRIES) {
      this.fail('Could not reserve a room code. Try again.')
      return
    }
    this.hostIdAttempts += 1
    this.stopHeartbeat()
    this.destroyTransport()
    this.roster.clear()
    this.roster.set(this._myId, {
      info: {
        id: this._myId,
        name: this.options.name?.trim() || 'Host',
        isHost: true,
        joinedAt: Date.now(),
      },
      link: null,
      lastSeen: now(),
      dropped: false,
    })
    this._code = makeRoomCode()
    this.setStatus({
      phase: 'connecting',
      signaling: 'connecting',
      message: 'Room code was taken; trying another…',
    })
    void this.openTransport()
  }

  // -------------------------------------------------------------------------
  // Host
  // -------------------------------------------------------------------------

  private acceptLink(link: TransportLink): void {
    const timer = setTimeout(() => {
      this.pendingLinks.delete(link)
      if (!this.linkOwners.has(link)) link.close()
    }, HANDSHAKE_TIMEOUT_MS)
    this.pendingLinks.set(link, timer)

    link.onData((raw) => this.handleHostData(link, raw))
    link.onClose(() => this.handleHostLinkClose(link))
    link.onError(() => {
      // A close event follows; the room only needs one path.
    })
  }

  private handleHostData(link: TransportLink, raw: unknown): void {
    if (this.closed) return
    this.statsData.bytesReceived += this.rawSize(raw)
    this.statsData.messagesReceived += 1
    const envelope = parseEnvelope(raw)
    if (!envelope) {
      link.close()
      return
    }

    const playerId = this.linkOwners.get(link)
    if (!playerId) {
      if (envelope.k === 'hello') {
        this.handleHello(link, envelope)
      } else {
        link.close()
      }
      return
    }

    const entry = this.roster.get(playerId)
    if (entry) entry.lastSeen = now()

    switch (envelope.k) {
      case 'app':
        this.handlers.onMessage?.(playerId, envelope.data)
        return
      case 'ping':
        this.sendEnvelope(link, {
          k: 'pong',
          v: NET_PROTOCOL_VERSION,
          id: envelope.id,
          sentAt: envelope.sentAt,
        })
        return
      case 'pong':
        this.handlePong(envelope.id)
        return
      case 'leave':
        this.removePlayer(playerId, 'leave')
        return
      case 'hello':
        // A duplicate hello on an established link is harmless.
        this.sendWelcome(link, playerId)
        return
      default:
        return
    }
  }

  private handleHello(
    link: TransportLink,
    hello: Extract<Envelope, { k: 'hello' }>,
  ): void {
    const pending = this.pendingLinks.get(link)
    if (pending !== undefined) {
      clearTimeout(pending)
      this.pendingLinks.delete(link)
    }

    if (hello.playerId === this._myId) {
      this.sendReject(link, 'duplicate')
      return
    }

    const existing = this.roster.get(hello.playerId)
    if (existing) {
      this.clearSlotTimer(hello.playerId)
      if (existing.link && existing.link !== link) {
        this.linkOwners.delete(existing.link)
        existing.link.close()
      }
      existing.link = link
      existing.dropped = false
      existing.lastSeen = now()
      existing.info = {
        ...existing.info,
        name: hello.name,
        // A former host that reloads after a takeover rejoins as a normal
        // client; the new host keeps the authoritative slot.
        isHost: false,
      }
      this.linkOwners.set(link, hello.playerId)
      this.sendWelcome(link, hello.playerId)
      this.broadcastControl(
        {
          k: 'rejoin',
          v: NET_PROTOCOL_VERSION,
          player: existing.info,
        },
        hello.playerId,
      )
      this.handlers.onRejoin?.(existing.info)
      this.startHeartbeat()
      return
    }

    if (this.players.length >= this.maxPlayers) {
      this.sendReject(link, 'full')
      return
    }

    const info: PlayerInfo = {
      id: hello.playerId,
      name: hello.name,
      isHost: false,
      joinedAt: Date.now(),
    }
    this.roster.set(hello.playerId, {
      info,
      link,
      lastSeen: now(),
      dropped: false,
    })
    this.linkOwners.set(link, hello.playerId)
    this.sendWelcome(link, hello.playerId)
    this.broadcastControl(
      { k: 'join', v: NET_PROTOCOL_VERSION, player: info },
      hello.playerId,
    )
    this.handlers.onJoin?.(info)
    this.startHeartbeat()
  }

  private sendWelcome(link: TransportLink, playerId: PlayerId): void {
    this.sendEnvelope(link, {
      k: 'welcome',
      v: NET_PROTOCOL_VERSION,
      you: playerId,
      hostId: this._hostId,
      epoch: this.epoch,
      maxPlayers: this.maxPlayers,
      players: [...this.players],
    })
  }

  private sendReject(link: TransportLink, reason: 'full' | 'duplicate'): void {
    this.sendEnvelope(link, {
      k: 'reject',
      v: NET_PROTOCOL_VERSION,
      reason,
    })
    setTimeout(() => link.close(), 50)
  }

  private handleHostLinkClose(link: TransportLink): void {
    if (this.closed) return
    const pending = this.pendingLinks.get(link)
    if (pending !== undefined) {
      clearTimeout(pending)
      this.pendingLinks.delete(link)
    }

    const playerId = this.linkOwners.get(link)
    if (!playerId) return
    this.linkOwners.delete(link)

    const entry = this.roster.get(playerId)
    if (!entry || entry.dropped) return
    entry.link = null
    entry.dropped = true
    entry.lastSeen = now()

    this.handlers.onDrop?.(entry.info)
    this.broadcastControl({
      k: 'drop',
      v: NET_PROTOCOL_VERSION,
      playerId,
    })
    this.startSlotTimer(playerId)
  }

  private startSlotTimer(playerId: PlayerId): void {
    this.clearSlotTimer(playerId)
    const timer = setTimeout(() => {
      this.slotTimers.delete(playerId)
      const entry = this.roster.get(playerId)
      if (!entry || !entry.dropped) return
      this.removePlayer(playerId, 'timeout')
    }, this.slotRetentionMs)
    this.slotTimers.set(playerId, timer)
  }

  private clearSlotTimer(playerId: PlayerId): void {
    const timer = this.slotTimers.get(playerId)
    if (timer !== undefined) {
      clearTimeout(timer)
      this.slotTimers.delete(playerId)
    }
  }

  private removePlayer(
    playerId: PlayerId,
    reason: 'leave' | 'drop' | 'timeout',
  ): void {
    const entry = this.roster.get(playerId)
    if (!entry) return
    this.clearSlotTimer(playerId)
    if (entry.link) {
      this.linkOwners.delete(entry.link)
      entry.link.close()
    }
    this.roster.delete(playerId)
    this.broadcastControl({
      k: 'leave',
      v: NET_PROTOCOL_VERSION,
      playerId,
    })
    if (reason === 'leave') {
      this.handlers.onLeave?.(entry.info)
    } else {
      // A drop was already reported when the link closed; the slot expiry is
      // the final removal, so report it as a leave to clear the roster.
      this.handlers.onLeave?.(entry.info)
    }
  }

  // -------------------------------------------------------------------------
  // Client
  // -------------------------------------------------------------------------

  private connectToHost(): void {
    if (this.closed || this.isHost) return
    const transport = this.transport
    if (!transport || !transport.open) return

    this.clearConnectTimer()
    let link: TransportLink
    try {
      link = transport.connect(hostPeerId(this.game, this._code))
    } catch (error) {
      this.scheduleReconnect()
      return
    }
    this.hostLink = link
    this.clientLastSeen = now()

    link.onOpen(() => {
      this.sendEnvelope(link, {
        k: 'hello',
        v: NET_PROTOCOL_VERSION,
        playerId: this._myId,
        name: this.options.name?.trim() || 'Player',
      })
    })
    link.onData((raw) => this.handleClientData(link, raw))
    link.onClose(() => this.handleHostLinkLost(link))
    link.onError(() => {
      // The close handler decides whether to retry.
    })

    this.connectTimer = setTimeout(() => {
      if (this.closed || this.welcomed || this.hostLink !== link) return
      link.close()
    }, this.connectTimeoutMs)

    this.startHeartbeat()
  }

  private handleClientData(link: TransportLink, raw: unknown): void {
    if (this.closed || link !== this.hostLink) return
    this.statsData.bytesReceived += this.rawSize(raw)
    this.statsData.messagesReceived += 1
    this.clientLastSeen = now()

    const envelope = parseEnvelope(raw)
    if (!envelope) {
      link.close()
      return
    }

    switch (envelope.k) {
      case 'welcome':
        this.applyWelcome(envelope)
        return
      case 'reject':
        this.fail(rejectMessage(envelope.reason))
        return
      case 'app':
        this.handlers.onMessage?.(envelope.from, envelope.data)
        return
      case 'join':
        this.upsertPlayer(envelope.player)
        this.handlers.onJoin?.(envelope.player)
        return
      case 'rejoin':
        this.upsertPlayer(envelope.player)
        this.handlers.onRejoin?.(envelope.player)
        return
      case 'leave':
        this.removeClientPlayer(envelope.playerId, 'leave')
        return
      case 'drop':
        this.removeClientPlayer(envelope.playerId, 'drop')
        return
      case 'host': {
        const changed = this._hostId !== envelope.hostId
        this._hostId = envelope.hostId
        this.epoch = envelope.epoch
        if (changed) this.handlers.onHostChanged?.(envelope.hostId)
        return
      }
      case 'ping':
        this.sendEnvelope(link, {
          k: 'pong',
          v: NET_PROTOCOL_VERSION,
          id: envelope.id,
          sentAt: envelope.sentAt,
        })
        return
      case 'pong':
        this.handlePong(envelope.id)
        return
      default:
        return
    }
  }

  private applyWelcome(
    welcome: Extract<Envelope, { k: 'welcome' }>,
  ): void {
    const wasWelcomed = this.welcomed
    const previousHostId = this._hostId
    this.welcomed = true
    this.reconnectAttempts = 0
    this.hostIdAttempts = 0
    this.takingOver = false
    this.clearConnectTimer()
    this.clearReconnectTimer()
    this.clearTakeoverTimer()
    this._hostId = welcome.hostId
    this.epoch = welcome.epoch

    const previous = new Map(this.roster)
    this.roster.clear()
    for (const player of welcome.players) {
      this.roster.set(player.id, {
        info: player,
        link: null,
        lastSeen: now(),
        dropped: false,
      })
    }
    if (!this.roster.has(this._myId)) {
      this.roster.set(this._myId, {
        info: {
          id: this._myId,
          name: this.options.name?.trim() || 'Player',
          isHost: welcome.hostId === this._myId,
          joinedAt: Date.now(),
        },
        link: null,
        lastSeen: now(),
        dropped: false,
      })
    }

    this.setStatus({
      phase: 'connected',
      signaling: this.transport?.open ? 'connected' : this._status.signaling,
      message: undefined,
    })

    if (wasWelcomed) {
      for (const [id, entry] of this.roster) {
        if (id === this._myId) continue
        if (previous.has(id)) this.handlers.onRejoin?.(entry.info)
        else this.handlers.onJoin?.(entry.info)
      }
      for (const [id, entry] of previous) {
        if (id !== this._myId && !this.roster.has(id)) {
          this.handlers.onLeave?.(entry.info)
        }
      }
    } else {
      for (const [id, entry] of this.roster) {
        if (id !== this._myId) this.handlers.onJoin?.(entry.info)
      }
    }

    if (previousHostId && previousHostId !== welcome.hostId) {
      this.handlers.onHostChanged?.(welcome.hostId)
    }

    this.startHeartbeat()
  }

  private handleHostLinkLost(link: TransportLink): void {
    if (this.closed || this._isHost || link !== this.hostLink) return
    this.hostLink = null
    this.welcomed = false
    this.clearConnectTimer()

    const host = this.roster.get(this._hostId)
    if (host) this.handlers.onDrop?.(host.info)

    this.setStatus({
      phase: 'reconnecting',
      signaling: this.transport?.open ? 'connected' : this._status.signaling,
      message: 'Reconnecting to the host…',
    })
    this.scheduleReconnect()
    this.startMigration()
  }

  // -------------------------------------------------------------------------
  // Host migration
  // -------------------------------------------------------------------------

  /**
   * Deterministic successor: the longest-present non-host player. Every client
   * sees the same roster, so in the common case exactly one promotes.
   */
  private successorId(): PlayerId | null {
    const candidates = [...this.roster.values()]
      .map((entry) => entry.info)
      .filter((player) => player.id !== this._hostId)
      .sort(
        (a, b) =>
          a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      )
    return candidates[0]?.id ?? null
  }

  private startMigration(): void {
    if (!this.migrationEnabled || this.closed || this._isHost) return
    if (this.takeoverTimer !== null) return
    if (this.successorId() !== this._myId) return

    this.setStatus({
      phase: 'reconnecting',
      signaling: this.transport?.open ? 'connected' : this._status.signaling,
      message: 'Switching host…',
    })
    // Give the old host five seconds to come back before claiming the room.
    this.takeoverTimer = setTimeout(() => {
      this.takeoverTimer = null
      this.promote()
    }, this.takeoverWindowMs)
  }

  private clearTakeoverTimer(): void {
    if (this.takeoverTimer !== null) {
      clearTimeout(this.takeoverTimer)
      this.takeoverTimer = null
    }
  }

  private promote(): void {
    if (this.closed || this._isHost) return
    if (!this.roster.has(this._myId)) return

    this._isHost = true
    this._hostId = this._myId
    this.epoch += 1
    this.takingOver = true
    this.hostIdAttempts = 0
    this.reconnectAttempts = 0
    this.clearConnectTimer()
    this.clearReconnectTimer()
    this.stopHeartbeat()

    if (this.hostLink) {
      // Null the reference before closing so the close handler sees that this
      // room is no longer a client.
      const link = this.hostLink
      this.hostLink = null
      link.close()
    }
    this.destroyTransport()

    const nowAt = now()
    for (const [id, entry] of this.roster) {
      entry.link = null
      entry.dropped = id !== this._myId
      entry.lastSeen = nowAt
      entry.info = {
        ...entry.info,
        isHost: id === this._myId,
      }
      if (id !== this._myId) this.startSlotTimer(id)
    }

    this.setStatus({
      phase: 'connecting',
      signaling: 'connecting',
      message: 'Switching host…',
    })
    this.handlers.onHostChanged?.(this._myId)
    void this.openTransport()
  }

  private scheduleReconnect(): void {
    if (this.closed || this.isHost) return
    if (this.reconnectTimer !== null) return
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.fail('Could not reconnect to the host.')
      return
    }
    const attempt = this.reconnectAttempts
    this.reconnectAttempts += 1
    const delay = attempt === 0 ? 0 : this.reconnectDelayMs
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (this.closed) return
      if (!this.transport?.open) return
      this.connectToHost()
    }, delay)
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private clearConnectTimer(): void {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer)
      this.connectTimer = null
    }
  }

  // -------------------------------------------------------------------------
  // Shared helpers
  // -------------------------------------------------------------------------

  private startHeartbeat(): void {
    if (this.heartbeatTimer !== null || this.closed) return
    this.heartbeatTimer = setInterval(() => {
      this.heartbeat()
    }, this.heartbeatIntervalMs)
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  private heartbeat(): void {
    if (this.closed) return
    const at = now()
    if (this.isHost) {
      for (const entry of this.roster.values()) {
        if (!entry.link) continue
        if (at - entry.lastSeen > this.linkTimeoutMs) {
          entry.link.close()
          continue
        }
        this.sendPing(entry.link)
      }
      return
    }

    const link = this.hostLink
    if (!link) return
    if (at - this.clientLastSeen > this.linkTimeoutMs) {
      link.close()
      return
    }
    this.sendPing(link)
  }

  private sendPing(link: TransportLink): void {
    const id = this.pingId + 1
    this.pingId = id
    this.pingSentAt.set(id, now())
    // Keep the map bounded if pongs never arrive.
    if (this.pingSentAt.size > 64) {
      const oldest = this.pingSentAt.keys().next().value
      if (oldest !== undefined) this.pingSentAt.delete(oldest)
    }
    this.sendEnvelope(link, {
      k: 'ping',
      v: NET_PROTOCOL_VERSION,
      id,
      sentAt: now(),
    })
  }

  private handlePong(id: number): void {
    const sentAt = this.pingSentAt.get(id)
    if (sentAt === undefined) return
    this.pingSentAt.delete(id)
    this.statsData.rttMs = Math.max(0, Math.round(now() - sentAt))
  }

  private sendEnvelope(link: TransportLink, envelope: Envelope): boolean {
    if (!link.open) return false
    const conditions = this.conditions
    if (!conditions || envelope.k !== 'app') {
      return this.transmit(link, envelope)
    }

    if (conditions.lossPercent > 0 && Math.random() * 100 < conditions.lossPercent) {
      this.statsData.messagesDropped += 1
      return false
    }

    const jitter =
      conditions.jitterMs > 0
        ? (Math.random() * 2 - 1) * conditions.jitterMs
        : 0
    const delay = Math.max(0, Math.round(conditions.lagMs + jitter))
    if (delay === 0) return this.transmit(link, envelope)

    const timer = setTimeout(() => {
      this.simulatedTimers.delete(timer)
      if (!this.closed && link.open) this.transmit(link, envelope)
    }, delay)
    this.simulatedTimers.add(timer)
    return true
  }

  private shouldSimulate(): boolean {
    // Only in development builds: `?lag=` in production could otherwise be
    // used to make an opponent look broken, and it is a debugging aid.
    return typeof import.meta !== 'undefined' && Boolean(import.meta.env?.DEV)
  }

  private transmit(link: TransportLink, envelope: Envelope): boolean {
    if (!link.open) return false
    try {
      link.send(envelope)
      this.statsData.bytesSent += envelopeSize(envelope)
      this.statsData.messagesSent += 1
      return true
    } catch {
      return false
    }
  }

  private broadcastControl(envelope: Envelope, except?: PlayerId): void {
    for (const [id, entry] of this.roster) {
      if (id === this._myId || id === except || !entry.link) continue
      this.sendEnvelope(entry.link, envelope)
    }
  }

  private upsertPlayer(player: PlayerInfo): void {
    this.roster.set(player.id, {
      info: player,
      link: null,
      lastSeen: now(),
      dropped: false,
    })
  }

  private removeClientPlayer(playerId: PlayerId, reason: 'leave' | 'drop'): void {
    const entry = this.roster.get(playerId)
    if (!entry) return
    this.roster.delete(playerId)
    if (reason === 'leave') this.handlers.onLeave?.(entry.info)
    else this.handlers.onDrop?.(entry.info)
  }

  private rawSize(raw: unknown): number {
    if (typeof raw === 'string') return raw.length
    try {
      return JSON.stringify(raw)?.length ?? 0
    } catch {
      return 0
    }
  }

  private setStatus(patch: Partial<RoomStatus>): void {
    const next: RoomStatus = { ...this._status, ...patch }
    if (
      next.phase === this._status.phase &&
      next.signaling === this._status.signaling &&
      next.message === this._status.message
    ) {
      return
    }
    this._status = next
    this.handlers.onStatus?.(next)
  }

  private fail(message: string): void {
    if (this.closed) return
    this.teardown()
    this.setStatus({
      phase: 'error',
      signaling: this._status.signaling === 'closed' ? 'closed' : 'lost',
      message,
    })
  }

  private teardown(): void {
    this.closed = true
    this.stopHeartbeat()
    this.clearConnectTimer()
    this.clearReconnectTimer()
    this.clearTakeoverTimer()
    for (const timer of this.pendingLinks.values()) clearTimeout(timer)
    this.pendingLinks.clear()
    for (const timer of this.simulatedTimers) clearTimeout(timer)
    this.simulatedTimers.clear()
    for (const timer of this.slotTimers.values()) clearTimeout(timer)
    this.slotTimers.clear()
    this.linkOwners.clear()
    if (this.hostLink) {
      this.hostLink.close()
      this.hostLink = null
    }
    for (const entry of this.roster.values()) {
      if (entry.link) entry.link.close()
    }
    this.destroyTransport()
  }

  private destroyTransport(): void {
    const transport = this.transport
    this.transport = null
    this.transportGeneration += 1
    if (!transport) return
    this.suppressCloseEvent = true
    try {
      transport.destroy()
    } catch {
      // Already gone.
    } finally {
      this.suppressCloseEvent = false
    }
  }
}

/** Create a host room. The room starts connecting immediately. */
export function hostRoom(
  game: string,
  handlers: RoomHandlers,
  options: RoomOptions = {},
): RoomImpl {
  const room = new RoomImpl(game, handlers, options, true)
  room.start()
  return room
}

/** Join an existing room. Throws synchronously for an invalid code. */
export function joinRoom(
  game: string,
  code: string,
  handlers: RoomHandlers,
  options: RoomOptions = {},
): RoomImpl {
  const normalized = normalizeRoomCode(code)
  if (!isValidRoomCode(normalized)) {
    throw new Error('Enter a valid 4-character room code.')
  }
  const room = new RoomImpl(game, handlers, options, false, normalized)
  room.start()
  return room
}

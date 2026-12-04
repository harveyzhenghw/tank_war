import Peer, { LogLevel } from 'peerjs'
import type { DataConnection } from 'peerjs'
import type {
  SignalingConfig,
  Transport,
  TransportEvent,
  TransportFailure,
  TransportLink,
  TransportOptions,
} from './types'

const OPEN_TIMEOUT_MS = 10_000
const MAX_RECONNECT_DELAY_MS = 30_000

type Listener = (event: TransportEvent) => void

function describeError(error: unknown): TransportFailure {
  if (typeof error === 'object' && error !== null) {
    const record = error as { type?: unknown; message?: unknown }
    const type = typeof record.type === 'string' ? record.type : 'unknown'
    const message =
      typeof record.message === 'string' ? record.message : 'Connection failed.'
    return { type, message, fatal: isFatal(type) }
  }
  return {
    type: 'unknown',
    message: typeof error === 'string' ? error : 'Connection failed.',
    fatal: false,
  }
}

function isFatal(type: string): boolean {
  return (
    type === 'browser-incompatible' ||
    type === 'invalid-id' ||
    type === 'invalid-key' ||
    type === 'ssl-unavailable' ||
    type === 'unavailable-id'
  )
}

function isSignalingFailure(type: string): boolean {
  return (
    type === 'network' ||
    type === 'server-error' ||
    type === 'socket-error' ||
    type === 'socket-closed'
  )
}

class PeerJSLink implements TransportLink {
  private readonly openHandlers = new Set<() => void>()
  private readonly dataHandlers = new Set<(data: unknown) => void>()
  private readonly closeHandlers = new Set<() => void>()
  private readonly errorHandlers = new Set<(error: unknown) => void>()
  private closed = false

  constructor(private readonly connection: DataConnection) {
    connection.on('open', () => {
      for (const handler of this.openHandlers) handler()
    })
    connection.on('data', (data: unknown) => {
      for (const handler of this.dataHandlers) handler(data)
    })
    connection.on('close', () => {
      this.closed = true
      for (const handler of this.closeHandlers) handler()
    })
    connection.on('error', (error: unknown) => {
      for (const handler of this.errorHandlers) handler(error)
    })
  }

  get peerId(): string {
    return this.connection.peer
  }

  get open(): boolean {
    return this.connection.open && !this.closed
  }

  send(data: unknown): void {
    if (!this.open) return
    try {
      void this.connection.send(data)
    } catch {
      // A close event will follow if the data channel has gone away.
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    try {
      this.connection.close()
    } catch {
      // Closing an already-closed connection is harmless.
    }
  }

  onOpen(handler: () => void): () => void {
    this.openHandlers.add(handler)
    if (this.open) handler()
    return () => this.openHandlers.delete(handler)
  }

  onData(handler: (data: unknown) => void): () => void {
    this.dataHandlers.add(handler)
    return () => this.dataHandlers.delete(handler)
  }

  onClose(handler: () => void): () => void {
    this.closeHandlers.add(handler)
    return () => this.closeHandlers.delete(handler)
  }

  onError(handler: (error: unknown) => void): () => void {
    this.errorHandlers.add(handler)
    return () => this.errorHandlers.delete(handler)
  }
}

/**
 * PeerJS transport with:
 * - a signaling fallback chain (PeerJS Cloud, then self-hosted PeerServer),
 * - `peer.reconnect()` with exponential backoff,
 * - a 10 second open timeout.
 *
 * It deliberately exposes no PeerJS types, so `src/net/room.ts` stays portable.
 */
export class PeerJSTransport implements Transport {
  private readonly listeners = new Set<Listener>()
  private readonly options: TransportOptions
  private peer: Peer | null = null
  private configIndex = 0
  private opened = false
  private hadOpen = false
  private destroyed = false
  private openTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectAttempt = 0
  private readonly links = new Set<PeerJSLink>()

  constructor(
    private readonly requestedId: string | null,
    options: TransportOptions,
  ) {
    this.options = options
    this.attempt(0)
  }

  get id(): string | null {
    return this.requestedId ?? this.peer?.id ?? null
  }

  get open(): boolean {
    return this.opened
  }

  on(handler: Listener): () => void {
    this.listeners.add(handler)
    return () => this.listeners.delete(handler)
  }

  connect(peerId: string): TransportLink {
    const peer = this.peer
    if (!peer || peer.destroyed) {
      throw new Error('The signaling connection is not available.')
    }
    const connection = peer.connect(peerId, {
      reliable: true,
      serialization: 'json',
    })
    const link = new PeerJSLink(connection)
    this.links.add(link)
    link.onClose(() => this.links.delete(link))
    return link
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.clearTimers()
    for (const link of this.links) link.close()
    this.links.clear()
    this.destroyPeer()
    this.emit({ type: 'close' })
    this.listeners.clear()
  }

  private emit(event: TransportEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  private clearTimers(): void {
    if (this.openTimer !== null) {
      clearTimeout(this.openTimer)
      this.openTimer = null
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private destroyPeer(): void {
    const peer = this.peer
    this.peer = null
    if (!peer) return
    try {
      peer.removeAllListeners()
      peer.destroy()
    } catch {
      // The peer may already be gone.
    }
  }

  private signalingConfig(): SignalingConfig | null {
    return this.options.signaling[this.configIndex] ?? null
  }

  private peerOptions(): {
    host?: string
    port?: number
    path?: string
    secure?: boolean
    key?: string
    debug: LogLevel
    config: RTCConfiguration
  } {
    const config = this.signalingConfig()
    return {
      host: config?.host,
      port: config?.port,
      path: config?.path,
      secure: config?.secure,
      key: config?.key,
      debug: (this.options.debug ?? 0) as LogLevel,
      config: {
        iceServers: this.options.iceServers,
        ...(this.options.relayOnly ? { iceTransportPolicy: 'relay' as const } : {}),
      },
    }
  }

  private attempt(index: number): void {
    if (this.destroyed) return
    this.configIndex = index
    const config = this.signalingConfig()
    if (!config) {
      this.emit({
        type: 'error',
        error: {
          type: 'no-signaling',
          message: 'No signaling server is configured.',
          fatal: true,
        },
      })
      return
    }

    this.opened = false
    const options = this.peerOptions()
    let peer: Peer
    try {
      peer = this.requestedId
        ? new Peer(this.requestedId, options)
        : new Peer(options)
    } catch (error) {
      this.emit({ type: 'error', error: describeError(error) })
      return
    }
    this.peer = peer

    this.openTimer = setTimeout(() => {
      this.openTimer = null
      if (this.destroyed || this.opened) return
      this.failOrFallback({
        type: 'timeout',
        message: `${config.label} did not answer within 10 seconds.`,
        fatal: false,
      })
    }, OPEN_TIMEOUT_MS)

    peer.on('open', (id: string) => {
      if (this.destroyed) return
      this.opened = true
      this.reconnectAttempt = 0
      if (this.openTimer !== null) {
        clearTimeout(this.openTimer)
        this.openTimer = null
      }
      if (this.reconnectTimer !== null) {
        clearTimeout(this.reconnectTimer)
        this.reconnectTimer = null
      }
      if (this.hadOpen) {
        this.emit({ type: 'reconnected', id })
      } else {
        this.hadOpen = true
        this.emit({ type: 'open', id })
      }
    })

    peer.on('connection', (connection: DataConnection) => {
      if (this.destroyed) return
      const link = new PeerJSLink(connection)
      this.links.add(link)
      link.onClose(() => this.links.delete(link))
      this.emit({ type: 'connection', link })
    })

    peer.on('disconnected', () => {
      if (this.destroyed) return
      this.opened = false
      this.emit({ type: 'disconnected' })
      this.scheduleReconnect()
    })

    peer.on('close', () => {
      if (this.destroyed) return
      this.opened = false
      this.emit({ type: 'close' })
    })

    peer.on('error', (error: unknown) => {
      if (this.destroyed) return
      const failure = describeError(error)
      if (failure.fatal) {
        this.clearTimers()
        this.emit({ type: 'error', error: failure })
        return
      }
      if (isSignalingFailure(failure.type)) {
        this.failOrFallback(failure)
        return
      }
      this.emit({ type: 'error', error: failure })
    })
  }

  private failOrFallback(failure: TransportFailure): void {
    if (this.destroyed) return
    const nextIndex = this.configIndex + 1
    const next = this.options.signaling[nextIndex]
    if (next) {
      const from = this.signalingConfig()?.label ?? 'signaling'
      this.emit({ type: 'fallback', from, to: next.label })
      this.destroyPeer()
      this.attempt(nextIndex)
      return
    }
    this.emit({ type: 'error', error: { ...failure, fatal: true } })
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer !== null) return
    const delay = Math.min(
      1000 * 2 ** this.reconnectAttempt,
      MAX_RECONNECT_DELAY_MS,
    )
    this.reconnectAttempt += 1
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (this.destroyed) return
      const peer = this.peer
      if (!peer || peer.destroyed) {
        this.attempt(this.configIndex)
        return
      }
      if (!peer.disconnected) {
        this.opened = true
        this.emit({ type: 'reconnected', id: peer.id })
        return
      }
      try {
        peer.reconnect()
      } catch {
        this.scheduleReconnect()
      }
    }, delay)
  }
}

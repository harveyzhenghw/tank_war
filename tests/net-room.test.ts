import { afterEach, describe, expect, it } from 'vitest'
import {
  hostRoom,
  joinRoom,
  type PlayerInfo,
  type Room,
  type RoomOptions,
  type Transport,
  type TransportEvent,
  type TransportLink,
  type TransportOptions,
} from '../src/net'

type Listener = (event: TransportEvent) => void

class FakeLink implements TransportLink {
  open = true
  other: FakeLink | null = null
  private readonly openHandlers = new Set<() => void>()
  private readonly dataHandlers = new Set<(data: unknown) => void>()
  private readonly closeHandlers = new Set<() => void>()
  private readonly errorHandlers = new Set<(error: unknown) => void>()

  constructor(readonly peerId: string) {}

  send(data: unknown): void {
    if (!this.open) return
    // The sender may close immediately after sending (for example a `leave`
    // envelope); real WebRTC flushes queued data before the close completes.
    queueMicrotask(() => {
      if (this.other?.open) this.other.deliver(data)
    })
  }

  close(): void {
    if (!this.open) return
    this.open = false
    for (const handler of this.closeHandlers) handler()
    const other = this.other
    queueMicrotask(() => {
      if (!other || !other.open) return
      other.open = false
      for (const handler of other.closeHandlers) handler()
    })
  }

  forceClose(): void {
    if (this.open) {
      this.open = false
      for (const handler of this.closeHandlers) handler()
    }
    const other = this.other
    if (other?.open) {
      other.open = false
      for (const handler of other.closeHandlers) handler()
    }
  }

  deliver(data: unknown): void {
    if (!this.open) return
    for (const handler of this.dataHandlers) handler(data)
  }

  onOpen(handler: () => void): () => void {
    this.openHandlers.add(handler)
    if (this.open) queueMicrotask(handler)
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

class FakeTransport implements Transport {
  open = false
  private destroyed = false
  private readonly listeners = new Set<Listener>()

  constructor(
    private readonly network: FakeNetwork,
    readonly id: string,
  ) {
    network.register(this)
    queueMicrotask(() => {
      if (this.destroyed) return
      this.open = true
      this.emit({ type: 'open', id: this.id })
    })
  }

  connect(peerId: string): TransportLink {
    return this.network.connect(this, peerId)
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.open = false
    this.network.unregister(this)
    this.emit({ type: 'close' })
    this.listeners.clear()
  }

  on(handler: Listener): () => void {
    this.listeners.add(handler)
    return () => this.listeners.delete(handler)
  }

  receive(link: FakeLink): void {
    this.emit({ type: 'connection', link })
  }

  private emit(event: TransportEvent): void {
    for (const listener of [...this.listeners]) listener(event)
  }
}

class FakeNetwork {
  private readonly transports = new Map<string, FakeTransport>()
  private readonly pairs: Array<[FakeLink, FakeLink]> = []
  private anonymous = 0

  readonly factory = (
    id: string | null,
    _options: TransportOptions,
  ): Transport => {
    const resolved = id ?? `anon-${++this.anonymous}`
    return new FakeTransport(this, resolved)
  }

  register(transport: FakeTransport): void {
    this.transports.set(transport.id, transport)
  }

  unregister(transport: FakeTransport): void {
    if (this.transports.get(transport.id) === transport) {
      this.transports.delete(transport.id)
    }
  }

  connect(from: FakeTransport, toId: string): TransportLink {
    const target = this.transports.get(toId)
    if (!target) throw new Error(`No peer ${toId}`)
    const clientLink = new FakeLink(from.id)
    const hostLink = new FakeLink(target.id)
    clientLink.other = hostLink
    hostLink.other = clientLink
    this.pairs.push([clientLink, hostLink])
    target.receive(hostLink)
    return clientLink
  }

  /** Simulate a network drop for every link owned by a peer. */
  dropPeer(fragment: string): void {
    for (const [a, b] of this.pairs) {
      if (a.peerId.includes(fragment) || b.peerId.includes(fragment)) {
        if (a.open || b.open) a.forceClose()
      }
    }
  }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
  for (let i = 0; i < 20; i += 1) await Promise.resolve()
}

const baseOptions = (network: FakeNetwork): RoomOptions => ({
  iceServers: [],
  signaling: [{ label: 'Fake' }],
  transportFactory: network.factory,
  heartbeatIntervalMs: 60_000,
  connectTimeoutMs: 200,
  reconnectDelayMs: 20,
  maxReconnectAttempts: 2,
  slotRetentionMs: 60_000,
})

interface Recorded {
  messages: Array<{ from: string; data: unknown }>
  joins: PlayerInfo[]
  leaves: PlayerInfo[]
  rejoins: PlayerInfo[]
  drops: PlayerInfo[]
  statuses: string[]
}

function recorder(): Recorded {
  return {
    messages: [],
    joins: [],
    leaves: [],
    rejoins: [],
    drops: [],
    statuses: [],
  }
}

const openRooms: Room[] = []

afterEach(() => {
  for (const room of openRooms.splice(0)) room.close()
})

function track<T extends Room>(room: T): T {
  openRooms.push(room)
  return room
}

describe('Room over a fake transport', () => {
  it('hosts a room with a valid code', async () => {
    const network = new FakeNetwork()
    const host = track(
      hostRoom('Tank War', {}, { ...baseOptions(network), playerId: 'phostaaaaaaa' }),
    )
    await settle()
    expect(host.status.phase).toBe('connected')
    expect(host.code).toMatch(/^[A-HJ-NP-Z2-9]{4}$/)
    expect(host.players.map((player) => player.id)).toEqual(['phostaaaaaaa'])
  })

  it('joins, exchanges messages and reports a clean leave', async () => {
    const network = new FakeNetwork()
    const hostEvents = recorder()
    const clientEvents = recorder()

    const host = track(
      hostRoom(
        'Tank War',
        {
          onMessage: (from, data) => hostEvents.messages.push({ from, data }),
          onJoin: (player) => hostEvents.joins.push(player),
          onLeave: (player) => hostEvents.leaves.push(player),
        },
        { ...baseOptions(network), playerId: 'phostaaaaaaa', name: 'Host' },
      ),
    )
    await settle()

    const client = track(
      joinRoom(
        'Tank War',
        host.code,
        {
          onMessage: (from, data) => clientEvents.messages.push({ from, data }),
          onJoin: (player) => clientEvents.joins.push(player),
        },
        { ...baseOptions(network), playerId: 'pclientaaaaa', name: 'Guest' },
      ),
    )
    await settle()

    expect(host.players).toHaveLength(2)
    expect(hostEvents.joins.map((player) => player.id)).toContain('pclientaaaaa')
    expect(client.status.phase).toBe('connected')
    expect(client.hostId).toBe('phostaaaaaaa')
    expect(client.players).toHaveLength(2)

    client.send(host.myId, { kind: 'input', seq: 1 })
    host.broadcast({ kind: 'snapshot', tick: 4 })
    await settle()

    expect(hostEvents.messages).toContainEqual({
      from: 'pclientaaaaa',
      data: { kind: 'input', seq: 1 },
    })
    expect(clientEvents.messages).toContainEqual({
      from: 'phostaaaaaaa',
      data: { kind: 'snapshot', tick: 4 },
    })

    client.close()
    await settle()

    expect(host.players).toHaveLength(1)
    expect(hostEvents.leaves.map((player) => player.id)).toContain('pclientaaaaa')
  })

  it('keeps a dropped slot and reports a rejoin with the same player ID', async () => {
    const network = new FakeNetwork()
    const hostEvents = recorder()

    const host = track(
      hostRoom(
        'Tank War',
        {
          onJoin: (player) => hostEvents.joins.push(player),
          onDrop: (player) => hostEvents.drops.push(player),
          onRejoin: (player) => hostEvents.rejoins.push(player),
        },
        { ...baseOptions(network), playerId: 'phostaaaaaaa', name: 'Host' },
      ),
    )
    await settle()

    const first = track(
      joinRoom('Tank War', host.code, {}, {
        ...baseOptions(network),
        playerId: 'pclientaaaaa',
        name: 'Guest',
        // Disable auto-reconnect so this test can inspect the dropped slot.
        maxReconnectAttempts: 0,
      }),
    )
    await settle()
    expect(host.players).toHaveLength(2)

    network.dropPeer('pclientaaaaa')
    await settle()
    expect(hostEvents.drops.map((player) => player.id)).toContain('pclientaaaaa')
    // The slot is retained, but the player is no longer shown as online.
    expect(host.players).toHaveLength(1)

    first.close()
    await settle()

    const second = track(
      joinRoom('Tank War', host.code, {}, {
        ...baseOptions(network),
        playerId: 'pclientaaaaa',
        name: 'Guest',
      }),
    )
    await settle()

    expect(host.players).toHaveLength(2)
    expect(hostEvents.rejoins.map((player) => player.id)).toContain('pclientaaaaa')
    expect(second.status.phase).toBe('connected')
  })

  it('promotes the longest-present client when the host leaves', async () => {
    const network = new FakeNetwork()
    const hostChangesA: string[] = []
    const hostChangesB: string[] = []

    const host = track(
      hostRoom('Tank War', {}, {
        ...baseOptions(network),
        playerId: 'phostaaaaaaa',
        name: 'Host',
      }),
    )
    await settle()

    const first = track(
      joinRoom(
        'Tank War',
        host.code,
        { onHostChanged: (id) => hostChangesA.push(id) },
        {
          ...baseOptions(network),
          playerId: 'pclientaaaaa',
          name: 'First',
          hostMigration: true,
          takeoverWindowMs: 25,
        },
      ),
    )
    await settle()

    const second = track(
      joinRoom(
        'Tank War',
        host.code,
        { onHostChanged: (id) => hostChangesB.push(id) },
        {
          ...baseOptions(network),
          playerId: 'pclientbbbbb',
          name: 'Second',
          hostMigration: true,
          takeoverWindowMs: 25,
        },
      ),
    )
    await settle()

    expect(first.hostId).toBe('phostaaaaaaa')
    expect(second.hostId).toBe('phostaaaaaaa')

    host.close()
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 80))
    await settle()

    expect(first.isHost).toBe(true)
    expect(first.hostId).toBe('pclientaaaaa')
    expect(first.status.phase).toBe('connected')
    expect(first.code).toBe(host.code)
    expect(hostChangesA).toContain('pclientaaaaa')

    expect(second.hostId).toBe('pclientaaaaa')
    expect(second.isHost).toBe(false)
    expect(second.status.phase).toBe('connected')
    expect(hostChangesB).toContain('pclientaaaaa')
  })

  it('rejects a fifth player when the room is full', async () => {
    const network = new FakeNetwork()
    const host = track(
      hostRoom('Tank War', {}, {
        ...baseOptions(network),
        playerId: 'phostaaaaaaa',
        maxPlayers: 2,
      }),
    )
    await settle()

    track(
      joinRoom('Tank War', host.code, {}, {
        ...baseOptions(network),
        playerId: 'pclientaaaaa',
      }),
    )
    await settle()

    const third = track(
      joinRoom('Tank War', host.code, {}, {
        ...baseOptions(network),
        playerId: 'pclientbbbbb',
      }),
    )
    await settle()

    expect(host.players).toHaveLength(2)
    expect(third.status.phase).toBe('error')
  })
})

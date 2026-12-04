import { describe, expect, it } from 'vitest'
import {
  NET_PROTOCOL_VERSION,
  parseEnvelope,
  type WelcomeEnvelope,
} from '../src/net/envelope'

const player = {
  id: 'pabcdefghijk',
  name: 'Ada',
  isHost: true,
  joinedAt: 1,
}

describe('net envelopes', () => {
  it('parses a hello', () => {
    expect(
      parseEnvelope({
        k: 'hello',
        v: NET_PROTOCOL_VERSION,
        playerId: 'pabcdefghijk',
        name: 'Ada',
      }),
    ).toEqual({
      k: 'hello',
      v: NET_PROTOCOL_VERSION,
      playerId: 'pabcdefghijk',
      name: 'Ada',
    })
  })

  it('parses a welcome with a roster', () => {
    const welcome: WelcomeEnvelope = {
      k: 'welcome',
      v: NET_PROTOCOL_VERSION,
      you: 'pabcdefghijk',
      hostId: 'pabcdefghijk',
      epoch: 0,
      maxPlayers: 4,
      players: [player],
    }
    expect(parseEnvelope(JSON.stringify(welcome))).toEqual(welcome)
  })

  it('passes application payloads through untouched', () => {
    const payload = { t: 'input', seq: 3, fire: true }
    expect(
      parseEnvelope({
        k: 'app',
        v: NET_PROTOCOL_VERSION,
        from: 'pabcdefghijk',
        data: payload,
      }),
    ).toEqual({
      k: 'app',
      v: NET_PROTOCOL_VERSION,
      from: 'pabcdefghijk',
      data: payload,
    })
  })

  it('rejects the wrong protocol version', () => {
    expect(
      parseEnvelope({
        k: 'hello',
        v: NET_PROTOCOL_VERSION + 1,
        playerId: 'pabcdefghijk',
        name: 'Ada',
      }),
    ).toBeNull()
  })

  it('rejects malformed player IDs and rosters', () => {
    expect(
      parseEnvelope({
        k: 'hello',
        v: NET_PROTOCOL_VERSION,
        playerId: 'bad id!',
        name: 'Ada',
      }),
    ).toBeNull()

    expect(
      parseEnvelope({
        k: 'welcome',
        v: NET_PROTOCOL_VERSION,
        you: 'pabcdefghijk',
        hostId: 'pabcdefghijk',
        epoch: 0,
        maxPlayers: 4,
        players: [{ ...player, id: 'bad id!' }],
      }),
    ).toBeNull()
  })

  it('rejects non-object payloads and oversized strings', () => {
    expect(parseEnvelope(null)).toBeNull()
    expect(parseEnvelope('not json')).toBeNull()
    expect(parseEnvelope('x'.repeat(64_001))).toBeNull()
  })
})

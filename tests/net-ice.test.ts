import { describe, expect, it, vi } from 'vitest'
import {
  buildStaticIceServers,
  loadIceServers,
} from '../src/net/ice'
import { buildSignalingConfigs } from '../src/net/signaling'

const emptyEnv: Partial<ImportMetaEnv> = {
  VITE_STUN_URLS: undefined,
  VITE_TURN_A_URLS: undefined,
  VITE_TURN_A_USERNAME: undefined,
  VITE_TURN_A_CREDENTIAL: undefined,
  VITE_TURN_B_URLS: undefined,
  VITE_TURN_B_USERNAME: undefined,
  VITE_TURN_B_CREDENTIAL: undefined,
  VITE_PEER_ICE_SERVERS: undefined,
  VITE_TURN_CREDENTIALS_URL: undefined,
}

describe('ICE configuration', () => {
  it('always includes STUN and dedupes repeated URLs', () => {
    const servers = buildStaticIceServers({
      ...emptyEnv,
      VITE_STUN_URLS: 'stun:stun.l.google.com:19302, stun:stun.example.com:3478',
    })
    const urls = servers.map((server) => server.urls)
    expect(urls).toContain('stun:stun.l.google.com:19302')
    expect(urls).toContain('stun:stun.cloudflare.com:3478')
    expect(urls).toContain('stun:stun.example.com:3478')
    expect(urls.filter((url) => url === 'stun:stun.l.google.com:19302')).toHaveLength(
      1,
    )
  })

  it('adds both TURN providers with credentials', () => {
    const servers = buildStaticIceServers({
      ...emptyEnv,
      VITE_TURN_A_URLS: 'turn:a.example.com:3478?transport=udp',
      VITE_TURN_A_USERNAME: 'user-a',
      VITE_TURN_A_CREDENTIAL: 'secret-a',
      VITE_TURN_B_URLS:
        'turn:global.relay.metered.ca:80,turns:global.relay.metered.ca:443?transport=tcp',
      VITE_TURN_B_USERNAME: 'user-b',
      VITE_TURN_B_CREDENTIAL: 'secret-b',
    })
    expect(servers).toContainEqual({
      urls: ['turn:a.example.com:3478?transport=udp'],
      username: 'user-a',
      credential: 'secret-a',
    })
    expect(servers).toContainEqual({
      urls: [
        'turn:global.relay.metered.ca:80',
        'turns:global.relay.metered.ca:443?transport=tcp',
      ],
      username: 'user-b',
      credential: 'secret-b',
    })
  })

  it('accepts a legacy JSON ICE list', () => {
    const servers = buildStaticIceServers({
      ...emptyEnv,
      VITE_PEER_ICE_SERVERS: JSON.stringify([
        { urls: 'turn:legacy.example.com:3478', username: 'u', credential: 'c' },
      ]),
    })
    expect(servers).toContainEqual({
      urls: 'turn:legacy.example.com:3478',
      username: 'u',
      credential: 'c',
    })
  })

  it('merges credentials fetched from the same-origin endpoint', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          iceServers: [
            {
              urls: 'turns:minted.example.com:443',
              username: 'minted',
              credential: 'short-lived',
            },
          ],
        }),
        { status: 200 },
      ),
    )
    const servers = await loadIceServers({
      env: { ...emptyEnv, VITE_TURN_CREDENTIALS_URL: '/api/turn-credentials' },
      fetchImpl,
    })
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/turn-credentials',
      expect.objectContaining({ headers: { accept: 'application/json' } }),
    )
    expect(servers[0]).toEqual({
      urls: 'turns:minted.example.com:443',
      username: 'minted',
      credential: 'short-lived',
    })
  })

  it('falls back to static servers when the endpoint fails', async () => {
    const servers = await loadIceServers({
      env: { ...emptyEnv, VITE_TURN_CREDENTIALS_URL: '/api/turn-credentials' },
      fetchImpl: vi.fn(async () => {
        throw new Error('offline')
      }),
    })
    expect(servers.some((server) => server.urls === 'stun:stun.l.google.com:19302')).toBe(
      true,
    )
  })
})

describe('signaling configuration', () => {
  it('uses PeerJS Cloud by default', () => {
    const configs = buildSignalingConfigs({ ...emptyEnv, VITE_PEER_HOST: undefined })
    expect(configs).toHaveLength(1)
    expect(configs[0]).toMatchObject({
      host: '0.peerjs.com',
      port: 443,
      secure: true,
    })
  })

  it('appends a self-hosted PeerServer after the cloud', () => {
    const configs = buildSignalingConfigs({
      ...emptyEnv,
      VITE_PEER_HOST: 'peer.example.com',
      VITE_PEER_PORT: '443',
      VITE_PEER_PATH: '/peerjs',
      VITE_PEER_SECURE: 'true',
      VITE_PEER_KEY: 'peerjs',
    })
    expect(configs.map((config) => config.host)).toEqual([
      '0.peerjs.com',
      'peer.example.com',
    ])
    expect(configs[1]).toMatchObject({
      port: 443,
      path: '/peerjs',
      secure: true,
      key: 'peerjs',
    })
  })
})

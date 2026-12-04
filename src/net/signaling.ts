import type { SignalingConfig } from './types'

const CLOUD: SignalingConfig = {
  label: 'PeerJS Cloud',
  host: '0.peerjs.com',
  port: 443,
  path: '/',
  secure: true,
  key: 'peerjs',
}

function envValue(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * PeerJS Cloud is the primary signaling server. If a self-hosted PeerServer is
 * configured it is appended as a fallback, matching the documented order.
 *
 * Netlify can serve the static PWA but cannot host this WebSocket server;
 * point VITE_PEER_HOST at a WebSocket-capable host (or localhost for Docker).
 */
export function buildSignalingConfigs(
  env: Partial<ImportMetaEnv> = import.meta.env,
): SignalingConfig[] {
  const configs: SignalingConfig[] = [CLOUD]
  const host = envValue(env.VITE_PEER_HOST)
  if (!host) return configs

  const port = Number(envValue(env.VITE_PEER_PORT) || '443')
  const secureValue = envValue(env.VITE_PEER_SECURE)
  configs.push({
    label: 'Self-hosted PeerServer',
    host,
    port: Number.isFinite(port) && port > 0 ? port : 443,
    path: envValue(env.VITE_PEER_PATH) || '/',
    secure: secureValue !== 'false',
    key: envValue(env.VITE_PEER_KEY) || 'peerjs',
  })
  return configs
}

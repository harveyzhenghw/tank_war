/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  /** Self-hosted PeerServer host. Leave empty to use PeerJS Cloud. */
  readonly VITE_PEER_HOST?: string
  readonly VITE_PEER_PORT?: string
  readonly VITE_PEER_PATH?: string
  readonly VITE_PEER_SECURE?: string
  readonly VITE_PEER_KEY?: string

  /** Comma-separated STUN URLs. */
  readonly VITE_STUN_URLS?: string

  /** Optional TURN provider A (for example ExpressTURN). */
  readonly VITE_TURN_A_URLS?: string
  readonly VITE_TURN_A_USERNAME?: string
  readonly VITE_TURN_A_CREDENTIAL?: string
  readonly VITE_TURN_A_CREDENTIALS_URL?: string

  /** TURN provider B (Metered / Open Relay). */
  readonly VITE_TURN_B_URLS?: string
  readonly VITE_TURN_B_USERNAME?: string
  readonly VITE_TURN_B_CREDENTIAL?: string
  readonly VITE_TURN_B_CREDENTIALS_URL?: string

  /** Same-origin endpoint that returns RTCIceServer[]; defaults to /api/turn-credentials. */
  readonly VITE_TURN_CREDENTIALS_URL?: string

  /** Legacy override: a JSON array of RTCIceServer objects. */
  readonly VITE_PEER_ICE_SERVERS?: string

  /** Enable host migration. */
  readonly VITE_HOST_MIGRATION?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

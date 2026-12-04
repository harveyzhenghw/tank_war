import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Tank War',
        short_name: 'Tank War',
        description:
          'A fast 2D top-down tank battler. Campaign, skirmish and local two-player, playable offline.',
        theme_color: '#12160f',
        background_color: '#0b0e0a',
        display: 'standalone',
        orientation: 'any',
        start_url: '.',
        scope: '.',
        categories: ['games'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/icon-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
        // Never answer an API or signaling request with the app shell. PeerJS
        // Cloud signaling is cross-origin and self-hosted PeerServer uses a
        // WebSocket upgrade, while TURN is UDP/TCP, so the service worker can
        // not cache those hops. The denylist keeps a self-hosted `/peerjs`
        // path from ever falling back to the cached app shell.
        navigateFallbackDenylist: [/^\/api\//, /^\/peerjs/, /^\/ice\//],
      },
      devOptions: { enabled: false },
    }),
  ],
  build: {
    target: 'es2020',
    sourcemap: false,
  },
})
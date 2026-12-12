import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
// GitHub Pages project URL: https://ceceliaclz.github.io/HBD-For-Chelsie2026/
export default defineConfig({
  // MAP_BASE lets a trial copy live in a sub-folder next to the real one.
  base: process.env.MAP_BASE ?? '/HBD-For-Chelsie2026/',
  // Font slices stay separate files, fetched only when a page needs them.
  build: { assetsInlineLimit: 0 },
  plugins: [
    react(),
    // Workbox SW generation hangs in this environment; keep manifest-only for deploy.
    VitePWA({
      disable: process.env.DISABLE_PWA === '1',
      registerType: 'autoUpdate',
      includeAssets: ['pwa-192.png', 'pwa-512.png'],
      manifest: {
        name: '我们的地图',
        short_name: '我们的地图',
        theme_color: '#f3eadf',
        background_color: '#f3eadf',
        display: 'standalone',
        icons: [
          {
            src: 'pwa-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
        ],
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        globPatterns: [
          '**/*.{js,css,html}',
          'geo/**/*.{json,geojson}',
          'data/**/*.json',
          'pwa-*.png',
        ],
      },
    }),
  ],
})

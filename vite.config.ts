import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'Agro Terrain 3D — Diseño Agronómico y Emparrado',
        short_name: 'AgroTerrain3D',
        description:
          'Simulador 2D/3D offline para replanteo, siembra, estructura de emparrado y presupuesto agrícola en campo.',
        theme_color: '#047857',
        background_color: '#f4f6f4',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Permite precachear el bundle de Three.js + Turf.js + Worker para uso 100% offline en campo
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        runtimeCaching: [
          {
            urlPattern:
              /^https:\/\/(server\.arcgisonline\.com|[a-c]\.tile\.openstreetmap\.org|[a-c]\.tile\.opentopomap\.org|tiles\.maps\.eox\.at|api\.maptiler\.com\/tiles\/satellite-v2)\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'agro-satellite-tiles-v1',
              expiration: {
                maxEntries: 250,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern:
              /^https:\/\/(s3\.amazonaws\.com\/elevation-tiles-prod\/terrarium|api\.maptiler\.com\/tiles\/terrain-rgb-v2)\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'agro-dem-tiles-v1',
              expiration: {
                maxEntries: 120,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /^https:\/\/(api|archive-api)\.open-meteo\.com\/v1\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'agro-open-meteo-v1',
              expiration: {
                maxEntries: 60,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
        ],
      },
    }),
  ],
server: {
  allowedHosts: ['.trycloudflare.com'],
},
});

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
        theme_color: '#1E5631',
        background_color: '#F5F4F0',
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
        // Permite precachear los chunks de Three.js + Turf.js + Worker para uso 100% offline en campo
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
  build: {
    // Three.js v0.188 core es un único módulo ES indivisible (~764 kB minificado / ~196 kB gzip)
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          const norm = id.replace(/\\/g, '/');

          if (norm.includes('/node_modules/three/build/')) {
            return 'vendor-three';
          }
          if (
            norm.includes('/node_modules/three/examples/') ||
            norm.includes('/node_modules/@react-three/') ||
            norm.includes('/node_modules/three-stdlib/') ||
            norm.includes('/node_modules/troika-') ||
            norm.includes('/node_modules/camera-controls/') ||
            norm.includes('/node_modules/maath/') ||
            norm.includes('/node_modules/zustand/') ||
            norm.includes('/node_modules/its-fine/')
          ) {
            return 'vendor-r3f';
          }
          if (
            norm.includes('/node_modules/leaflet/') ||
            norm.includes('/node_modules/react-leaflet/') ||
            norm.includes('/node_modules/@react-leaflet/')
          ) {
            return 'vendor-maps';
          }
          if (
            norm.includes('/node_modules/geotiff/') ||
            norm.includes('/node_modules/proj4/') ||
            norm.includes('/node_modules/@turf/')
          ) {
            return 'vendor-geo';
          }
          if (
            norm.includes('/node_modules/jspdf/') ||
            norm.includes('/node_modules/jspdf-autotable/')
          ) {
            return 'vendor-pdf';
          }
          if (norm.includes('/node_modules/js-aruco2/')) {
            return 'vendor-aruco';
          }
          if (norm.includes('/node_modules/@capacitor/')) {
            return 'vendor-capacitor';
          }
          if (
            norm.includes('/node_modules/react/') ||
            norm.includes('/node_modules/react-dom/') ||
            norm.includes('/node_modules/scheduler/') ||
            norm.includes('/node_modules/lucide-react/')
          ) {
            return 'vendor-react';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    allowedHosts: ['.trycloudflare.com'],
  },
});

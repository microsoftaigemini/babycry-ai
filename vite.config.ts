import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    viteStaticCopy({
      targets: [
        {
          src: 'node_modules/onnxruntime-web/dist/*.wasm',
          dest: 'ort',
        },
        {
          src: 'node_modules/onnxruntime-web/dist/*.mjs',
          dest: 'ort',
        },
      ],
    }),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'models/baby_cry_classifier.onnx'],
      manifest: {
        name: 'BabyCry AI — Cry & Emotion Detector',
        short_name: 'BabyCry AI',
        description: '100% offline real-time baby cry & voice emotion classification using ONNX Runtime Web.',
        theme_color: '#0B1120',
        background_color: '#0B1120',
        display: 'standalone',
        orientation: 'portrait',
        start_url: './',
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,wasm,mjs,onnx}'],
        globIgnores: [
          '**/ort/*asyncify*',
          '**/ort/*jspi*',
          '**/ort/*jsep*',
          '**/ort/*.webgl*',
          '**/ort/*.webgpu*',
          '**/ort/ort.all*',
          '**/ort/ort.node*',
          '**/assets/*jsep*',
        ],
        maximumFileSizeToCacheInBytes: 40 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.includes('/ort/') || url.pathname.includes('/models/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'babycry-ml-assets',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
            },
          },
        ],
      },
    }),
  ],
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom'],
          'lucide-icons': ['lucide-react'],
        },
      },
    },
  },
  worker: {
    format: 'es',
  },
});

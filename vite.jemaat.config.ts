// ============================================================
// Build aplikasi jemaat (PWA) -- TERPISAH dari aplikasi pengurus
// ============================================================
// Hasilnya di dist/jemaat, dilayani di https://<domain>/jemaat/.
//
// Kenapa build sendiri, bukan entry kedua di vite.config.ts: konfigurasi
// pengurus menggabungkan SEMUA node_modules ke satu chunk `vendor` (~1,3 MB)
// dan mem-precache seluruh modul pengurus (>3 MB). Jemaat yang membuka dari HP
// dengan kuota terbatas cukup mengunduh bundle kecil ini. Manifest dan service
// worker juga terpisah (scope /jemaat/), jadi aplikasi jemaat bisa dipasang ke
// layar utama sebagai aplikasi sendiri.
//
// Dev:   npm run dev (server API, port 3000) lalu npm run dev:jemaat (port 5174)
// Build: npm run build (menjalankan build pengurus lalu build ini)
// ============================================================
import { defineConfig } from 'vite';
import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  root: path.resolve(__dirname, 'src/jemaat'),
  base: '/jemaat/',
  publicDir: false, // ikon & logo dipakai bersama dari /icons dan / (public pengurus)
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false, // didaftarkan manual di src/jemaat/main.tsx
      manifest: {
        id: '/jemaat/',
        // Cadangan build; server menimpanya dengan identitas gereja (server/lib/branding.ts).
        name: 'Jemaat',
        short_name: 'Jemaat',
        description: 'Data diri, keluarga, dan informasi untuk jemaat',
        lang: 'id',
        theme_color: '#144f6b',
        background_color: '#faf9f7',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/jemaat/',
        start_url: '/jemaat/',
        icons: [
          { src: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html}'],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Ikon & logo bersama (di luar /jemaat/).
            urlPattern: ({ url }) => url.pathname.startsWith('/icons/') || url.pathname.startsWith('/logo-'),
            handler: 'CacheFirst',
            options: { cacheName: 'jemaat-static', expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 30 } },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  build: {
    outDir: path.resolve(__dirname, 'dist/jemaat'),
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    port: 5174,
    proxy: { '/api': 'http://localhost:3000', '/icons': 'http://localhost:3000', '/logo-': 'http://localhost:3000' },
  },
});

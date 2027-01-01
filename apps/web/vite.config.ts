import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import {
  DESIGNS_CACHE_NAME,
  DESIGNS_CACHE_URL,
  DESIGNS_DIR,
  designAssetName,
} from './src/pwa/designsCache.js';
import { WIDGETS_CACHE_NAME, WIDGETS_CACHE_URL } from './src/pwa/widgetsCache.js';

// Every API prefix the app calls (client.ts uses relative paths); anything else is a client
// route. Shared between server.proxy (vite dev — the compose `web` service Playwright tests run
// against) and preview.proxy (vite preview — the compose `web-preview` service the Lighthouse
// budget check runs against, since a Lighthouse score against an unminified, unbundled dev
// server is structurally meaningless, never mind ~0.9). vite preview does NOT inherit
// server.proxy; without this second copy, / (login) would 500 fetching /currencies etc.
const apiProxy = Object.fromEntries(
  [
    '/auth',
    '/capture',
    '/connections',
    '/categories',
    '/currencies',
    '/expenses',
    '/feedback',
    '/flags',
    '/healthz',
    '/imports',
    '/jobs',
    '/places',
    '^/stocks/',
    '^/news/',
    '/me',
    '/notion',
    '/panels',
    '/summary',
    '/widgets',
  ].map((p) => [p, process.env['API_PROXY_TARGET'] ?? 'http://localhost:3000']),
);

export default defineConfig(({ command }) => ({
  plugins: [
    vue(),
    // research.md R18: generateSW, navigation fallback for the SPA, a font runtime-cache rule
    // (targets Google Fonts as a placeholder; the identity uses system font stacks), manifest with an
    // /add shortcut for the 15-second phone-add flow. Icons are solid-color placeholders (apps/web/public/icons) —
    // swap for real brand assets before shipping.
    VitePWA({
      registerType: 'autoUpdate',
      // vite-plugin-pwa injects the manifest <link> and precache/workbox assets on `vite build`
      // only, by design — `devOptions.enabled` opts `vite dev` in too. e2e-ci runs the compose
      // stack's `vite dev` server (infra/docker-compose.yml), not a production build, so without
      // this pwa.spec.ts's link[rel="manifest"] checks always timed out finding nothing.
      devOptions: { enabled: true },
      workbox: {
        // Spec 007 FR-011: the Event horizon renderer is a lazy chunk fetched only when that preset
        // is chosen; precaching it would download it for every user.
        // The design stylesheets likewise: each is fetched when chosen (the rule below keeps it).
        globIgnores: ['**/eventHorizon-*.js', `${DESIGNS_DIR}/**`, '**/MonthCalendar-*.js'],
        navigateFallback: '/index.html',
        // C9: same API prefixes as the dev proxy list below — the SW must never serve the SPA
        // shell for these (OAuth redirects, capture webhooks, etc. need the real response).
        navigateFallbackDenylist: [
          /^\/auth/,
          /^\/capture/,
          /^\/categories/,
          /^\/connections/,
          /^\/currencies/,
          /^\/expenses/,
          /^\/feedback/,
          /^\/flags/,
          /^\/healthz/,
          /^\/imports/,
          /^\/jobs/,
          /^\/me/,
          /^\/notion/,
          /^\/panels/,
          /^\/summary/,
          /^\/widgets/,
          /^\/places/,
          /^\/stocks\//,
          /^\/news\//,
        ],
        runtimeCaching: [
          // Spec edge case: an installed PWA opened offline shows the last widget figures.
          // The list only, either page (not /widgets/types or /widgets/refresh); regexp, not a function,
          // because generateSW serialises this config. Build only: in the dev SW (e2e-ci) the SW
          // would fetch /widgets itself, past Playwright's page.route mocks.
          ...(command === 'build'
            ? [
                {
                  urlPattern: WIDGETS_CACHE_URL,
                  method: 'GET' as const,
                  handler: 'NetworkFirst' as const,
                  options: {
                    cacheName: WIDGETS_CACHE_NAME,
                    networkTimeoutSeconds: 3,
                    expiration: { maxEntries: 2 },
                    cacheableResponse: { statuses: [200] },
                  },
                },
              ]
            : []),
          {
            urlPattern: DESIGNS_CACHE_URL,
            handler: 'CacheFirst',
            options: {
              cacheName: DESIGNS_CACHE_NAME,
              expiration: { maxEntries: 20 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      manifest: {
        name: 'Desk',
        short_name: 'Desk',
        description: 'Expenses dashboard',
        theme_color: '#1a1e27', // the graphite of the Desk sign (public/icons/desk-mark.svg)
        background_color: '#f2f4f7',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
        shortcuts: [
          {
            name: 'Add expense',
            url: '/add',
            icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
      },
    }),
  ],
  // Emits nonce="%NONCE%" on the module script tag; node.ts substitutes the real per-request
  // nonce when serving index.html (research.md R11).
  html: {
    cspNonce: '%NONCE%',
  },
  build: { rolldownOptions: { output: { assetFileNames: designAssetName } } },
  server: {
    port: 5173,
    strictPort: true,
    proxy: apiProxy,
  },
  preview: {
    port: 4173,
    strictPort: true,
    proxy: apiProxy,
  },
}));

import { defineConfig, devices } from '@playwright/test';

// Two projects: `ci` runs against the compose stack with mocked connectors on every PR;
// `local` runs on the self-hosted desk-local runner against real accounts, never blocking a PR.
export default defineConfig({
  testDir: './tests',
  // T082: waits for Mailpit/the API when E2E_WAIT_FOR_STACK is set (ci.yml only) — see
  // global-setup.ts for why (docker compose --wait has no healthcheck to block on for mailpit).
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  // `github` turns each failure into a check-run annotation: the job log is too long to read
  // the list output back once the compose logs are dumped after a failure.
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }], ['github']] : 'list',
  use: { trace: 'on-first-retry' },
  // R6: tight, shared tolerance; the `visual` project renders in the pinned Playwright image.
  // Screenshots wait for two identical frames; 5 s timed out under --workers=2 load (BackgroundMotion, capture).
  expect: {
    timeout: 15_000,
    toHaveScreenshot: { maxDiffPixelRatio: 0.005, animations: 'disabled' },
  },
  projects: [
    {
      name: 'ci',
      grepInvert: /@local|@visual|@manual|@screenshots|@no-notion/,
      // Run alone as ci-stocks-failures: it fails and pauses the shared stocks mock.
      // looks.spec.ts is too long for this job: it is ci-looks.
      testIgnore: [/widgets-stocks-failures\.spec\.ts/, /looks\.spec\.ts/],
      use: {
        ...devices['Desktop Edge'],
        baseURL: process.env['E2E_BASE_URL'] || 'http://localhost:5173',
        channel: 'msedge',
      },
    },
    // Spec 008 T032: fails and pauses the process-wide stocks mock and the stored source pause, so
    // it must not overlap any other file; ci.yml runs it as its own step after the `ci` project.
    {
      name: 'ci-stocks-failures',
      testMatch: /widgets-stocks-failures\.spec\.ts/,
      use: {
        ...devices['Desktop Edge'],
        baseURL: process.env['E2E_BASE_URL'] || 'http://localhost:5173',
        channel: 'msedge',
      },
    },
    // Dashboard looks: one audit per design, about 80 s each, so ci.yml's `looks` job runs it in
    // groups picked by LOOK.
    {
      name: 'ci-looks',
      testMatch: /looks\.spec\.ts/,
      use: {
        ...devices['Desktop Edge'],
        baseURL: process.env['E2E_BASE_URL'] || 'http://localhost:5173',
        channel: 'msedge',
      },
    },
    // Spec 005 T018: needs the stack started with infra/docker-compose.no-notion.yml (api without
    // Notion credentials); ci.yml runs it as its own step after the `ci` project.
    {
      name: 'ci-no-notion',
      grep: /@no-notion/,
      use: {
        ...devices['Desktop Edge'],
        baseURL: process.env['E2E_BASE_URL'] || 'http://localhost:5173',
        channel: 'msedge',
      },
    },
    // Chromium only, no `channel`: the pinned mcr.microsoft.com/playwright image ships Chromium,
    // not Edge. Run via the update-snapshots workflow / ci.yml `visual` job (docs/runbooks/visual-snapshots.md).
    // Spec 007 T002 (2026-11-30): this image draws WebGL 2 through SwiftShader by default (ANGLE on
    // Vulkan SwiftShader) and a fixed frame was pixel-identical within and across three runs, so no
    // `--use-angle` launch argument is pinned. Pin `--use-angle=swiftshader` here if that ever drifts.
    {
      name: 'visual',
      grep: /@visual/,
      use: {
        ...devices['Desktop Chrome'],
        baseURL: process.env['E2E_BASE_URL'] || 'http://localhost:5173',
      },
    },
    // Spec 004 T050: landing screenshots of the real app, written into apps/landing/public/screenshots/.
    // Chromium in the pinned image like `visual`; run by update-snapshots.yml, never by `ci`.
    {
      name: 'screenshots',
      grep: /@screenshots/,
      use: {
        ...devices['Desktop Chrome'],
        baseURL: process.env['E2E_BASE_URL'] || 'http://localhost:5173',
      },
    },
    // Spec 004 T027: one-off screenshot capture, run by hand (tests/before.spec.ts header).
    {
      name: 'manual',
      grep: /@manual/,
      use: {
        ...devices['Desktop Edge'],
        channel: 'msedge', // run by hand on Rostom's machine, which has no bundled Chromium
        baseURL: process.env['E2E_BASE_URL'] || 'http://localhost:5173',
      },
    },
    {
      name: 'local',
      grep: /@local/,
      use: {
        ...devices['Desktop Edge'],
        baseURL: process.env['E2E_LOCAL_BASE_URL'] || 'https://ros-desk-staging.fly.dev',
        channel: 'msedge',
      },
    },
    // T092: mobile device projects for the responsive/PWA/onboarding specs (@mobile-tagged).
    {
      name: 'pixel-7',
      grepInvert: /@local|@visual|@manual|@screenshots/,
      grep: /@mobile/,
      use: {
        ...devices['Pixel 7'],
        baseURL: process.env['E2E_BASE_URL'] || 'http://localhost:5173',
        channel: 'msedge',
      },
    },
    {
      name: 'iphone-14',
      grepInvert: /@local|@visual|@manual|@screenshots/,
      grep: /@mobile/,
      use: {
        ...devices['iPhone 14'],
        baseURL: process.env['E2E_BASE_URL'] || 'http://localhost:5173',
        channel: 'msedge',
      },
    },
  ],
});

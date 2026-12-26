import { defineConfig } from 'vitest/config';

// `pnpm worker:smoke`: runs the real Worker in workerd (wrangler dev, local only) against a throwaway
// Postgres. `wrangler deploy --dry-run` only proves that the bundle builds.
export default defineConfig({
  test: {
    globals: true,
    include: ['test-worker/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});

import { describe, expect, it } from 'vitest';
import { DESIGNS_CACHE_URL, designAssetName } from './designsCache.js';

describe('design stylesheets are fetched on demand, not precached', () => {
  it.each([
    '/assets/designs/ledger-4p9UvcOH.css',
    '/assets/designs/chalkboard-a_b-1.css',
    '/assets/MonthCalendar-C1x_9a.js',
    '/assets/MonthCalendar-D4k2.css',
  ])('the cache rule matches %s', (path) =>
    expect(DESIGNS_CACHE_URL.test(`https://x${path}`)).toBe(true),
  );

  it.each([
    '/assets/index-Dzkej5Lx.css',
    '/assets/MonthView-BvEVSI1h.css',
    '/assets/designs/ledger-4p9UvcOH.js',
    '/widgets',
  ])('the cache rule does not match %s', (path) =>
    expect(DESIGNS_CACHE_URL.test(`https://x${path}`)).toBe(false),
  );

  it('puts only a design stylesheet under assets/designs/', () => {
    const name = (file: string) => designAssetName({ originalFileNames: [file] });
    expect(name('../../packages/ui/src/designs/ledger.css')).toBe(
      'assets/designs/[name]-[hash][extname]',
    );
    for (const other of [
      '../../packages/ui/src/designs/options.css',
      '../../packages/ui/src/tokens.css',
      'src/views/MonthView.vue',
    ])
      expect(name(other)).toBe('assets/[name]-[hash][extname]');
    expect(designAssetName({})).toBe('assets/[name]-[hash][extname]');
  });
});

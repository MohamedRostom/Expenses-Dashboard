import { createApp, h } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it } from 'vitest';
import type { StocksListingFiguresT, StocksWidgetFiguresT } from '@desk/contracts';
import StocksWidget from './StocksWidget.vue';
import source from './StocksWidget.vue?raw';

const listing = (ticker: string): StocksListingFiguresT => ({
  id: `${ticker}.US`,
  ticker,
  exchange: 'US',
  name: `${ticker} Inc`,
  unit: 'USD',
  status: 'ok',
  asOf: '2026-12-04',
  fetchedAt: '2026-12-04T21:00:00Z',
  closes: [
    ['2026-12-03', 1_100_000],
    ['2026-12-04', 1_200_000],
  ],
});
const figures = (tickers: string[]): StocksWidgetFiguresT => ({
  attribution: 'EODHD',
  listings: tickers.map(listing),
});

async function mount(f: StocksWidgetFiguresT) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/stocks', component: {} }],
  });
  const el = document.createElement('div');
  document.body.appendChild(el);
  createApp({ render: () => h(StocksWidget, { figures: f }) })
    .use(router)
    .mount(el);
  await router.isReady();
  return el;
}

describe('StocksWidget', () => {
  it('zero listings: "No companies yet" with a link to the Stocks tab, and the info line', async () => {
    const el = await mount(figures([]));
    expect(el.textContent).toContain('No companies yet');
    const a = [...el.querySelectorAll('a')].find((x) =>
      x.textContent?.includes('Add companies on the Stocks tab'),
    )!;
    expect(a.getAttribute('href')).toBe('/stocks');
    expect(el.querySelector('.desk-stocks-grid')).toBeNull();
    expect(el.textContent).toContain('End-of-day closes, for information only.');
  });

  it('three listings render three tiles in a grid of at most four columns, with the info line', async () => {
    const el = await mount(figures(['AAPL', 'MSFT', 'NVDA']));
    expect(el.querySelectorAll('.desk-stocks-grid > li')).toHaveLength(3);
    expect(el.textContent).toContain('End-of-day closes, for information only.');
    const squash = (t: string) => t.replace(/\s+/g, '');
    expect(squash(source)).toContain(
      squash('repeat(auto-fill, minmax(max(9rem, calc((100% - 3 * var(--space-2)) / 4)), 1fr))'),
    );
  });

  it('has no period picker', async () => {
    const el = await mount(figures(['AAPL']));
    expect(el.querySelector('[role="radiogroup"]')).toBeNull();
  });
});

import { createApp, h } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it } from 'vitest';
import type { StocksListingFiguresT, StocksWidgetFiguresT } from '@desk/contracts';
import StocksWidget from './StocksWidget.vue';
import source from './StocksWidget.vue?raw';
import tile from './StockTile.vue?raw';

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

  it('three listings render three tiles inside a labelled, focusable scroller, with the info line', async () => {
    const el = await mount(figures(['AAPL', 'MSFT', 'NVDA']));
    expect(el.querySelectorAll('.desk-stocks-grid > li')).toHaveLength(3);
    expect(el.textContent).toContain('End-of-day closes, for information only.');
    const scroller = el.querySelector('[role="region"]')!;
    expect(scroller.getAttribute('aria-label')).toBe('Stock closes');
    expect(scroller.getAttribute('tabindex')).toBe('0');
    const ul = scroller.querySelector('ul')!;
    expect(ul.getAttribute('role')).toBeNull();
    expect(ul.querySelectorAll('li')).toHaveLength(3);
  });

  it('is a row that scrolls and snaps from 1024 px, one tile per line below', () => {
    expect(source).toContain('@media (min-width: 1024px)');
    expect(source).toContain('overflow-x: auto');
    expect(source).toContain('scroll-snap-type');
    expect(source).not.toContain('auto-fill');
  });

  it('has no period picker', async () => {
    const el = await mount(figures(['AAPL']));
    expect(el.querySelector('[role="radiogroup"]')).toBeNull();
  });

  it('draws the scroller focus ring inside the frame', () => {
    expect(source).toMatch(/\.desk-stocks-scroller:focus-visible\s*\{[^}]*outline-offset: -2px/);
    expect(source).toMatch(/\.desk-stocks-scroller:focus-visible\s*\{[^}]*var\(--color-focus\)/);
  });

  it('the narrow tile gives the change line its own full-width row', () => {
    expect(tile).toMatch(/'ticker close'\s+'name date'\s+'change change'\s+'note note'/);
  });

  it('tiles are at least 9rem wide in the row and snap to start', () => {
    expect(tile).toMatch(/flex: 0 0 (9|1\d)(\.\d+)?rem/);
    expect(tile).toContain('scroll-snap-align: start');
  });
});

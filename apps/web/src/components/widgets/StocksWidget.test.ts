import { createApp, h, nextTick, ref } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

async function mount(f: StocksWidgetFiguresT, reactive = ref(f)) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/stocks', component: {} }],
  });
  const el = document.createElement('div');
  document.body.appendChild(el);
  createApp({ render: () => h(StocksWidget, { figures: reactive.value }) })
    .use(router)
    .mount(el);
  await router.isReady();
  return el;
}

// happy-dom/jsdom lay nothing out: stub the two measures the overflow check reads.
function stubWidths(scroll: number, client: number) {
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
    configurable: true,
    get: () => scroll,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => client,
  });
}
afterEach(() => {
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollWidth;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
});

describe('StocksWidget', () => {
  it('tiles that all fit: a plain container, no region role, label or Tab stop', async () => {
    stubWidths(500, 500);
    const el = await mount(figures(['AAPL', 'MSFT']));
    await nextTick();
    const scroller = el.querySelector('.desk-stocks-scroller')!;
    expect(scroller.getAttribute('role')).toBeNull();
    expect(scroller.getAttribute('aria-label')).toBeNull();
    expect(scroller.getAttribute('tabindex')).toBeNull();
  });

  it('tiles that overflow: a labelled, focusable region', async () => {
    stubWidths(900, 500);
    const el = await mount(figures(['AAPL', 'MSFT', 'NVDA']));
    await nextTick();
    const scroller = el.querySelector('.desk-stocks-scroller')!;
    expect(scroller.getAttribute('role')).toBe('region');
    expect(scroller.getAttribute('aria-label')).toBe('Stock closes');
    expect(scroller.getAttribute('tabindex')).toBe('0');
  });

  it('swapping the tiles for an overflowing set of the same size is observed', async () => {
    stubWidths(500, 500);
    const f = ref(figures(['AAPL', 'MSFT']));
    const el = await mount(f.value, f);
    await nextTick();
    const scroller = el.querySelector('.desk-stocks-scroller')!;
    expect(scroller.getAttribute('tabindex')).toBeNull();
    stubWidths(900, 500);
    f.value = figures(['NVDA', 'TSLA']);
    for (let i = 0; i < 4; i++) await nextTick();
    expect(scroller.getAttribute('role')).toBe('region');
    expect(scroller.getAttribute('aria-label')).toBe('Stock closes');
    expect(scroller.getAttribute('tabindex')).toBe('0');
  });

  it('disconnects its ResizeObserver on unmount', async () => {
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect = disconnect;
      },
    );
    stubWidths(500, 500);
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/stocks', component: {} }],
    });
    const el = document.createElement('div');
    document.body.appendChild(el);
    const app = createApp({ render: () => h(StocksWidget, { figures: figures(['AAPL']) }) }).use(
      router,
    );
    app.mount(el);
    await router.isReady();
    await nextTick();
    await nextTick();
    disconnect.mockClear();
    app.unmount();
    expect(disconnect).toHaveBeenCalled();
  });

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

  it('three listings render three tiles inside a scroller, with the info line', async () => {
    const el = await mount(figures(['AAPL', 'MSFT', 'NVDA']));
    expect(el.querySelectorAll('.desk-stocks-grid > li')).toHaveLength(3);
    expect(el.textContent).toContain('End-of-day closes, for information only.');
    const ul = el.querySelector('.desk-stocks-scroller ul')!;
    expect(ul.getAttribute('role')).toBeNull();
    expect(ul.querySelectorAll('li')).toHaveLength(3);
  });

  // The Tab stop appears whenever the row overflows, so the row must be able to scroll at every width.
  it('the scroller scrolls sideways at every width, not only from 1024 px', () => {
    expect(source.split('@media')[0]).toMatch(/\.desk-stocks-scroller\s*\{[^}]*overflow-x: auto/);
  });

  it('is a row that scrolls and snaps from 1024 px, one tile per line below', () => {
    expect(source).toContain('@media (min-width: 1024px)');
    expect(source).toContain('overflow-x: auto');
    expect(source).toContain('scroll-snap-type');
    expect(source).not.toContain('auto-fill');
  });

  it('keeps a --space-1 of padding (and snap padding) inside the scroller from 1024 so the inset ring clears the tiles', () => {
    expect(source).toMatch(
      /@media \(min-width: 1024px\)\s*\{\s*\.desk-stocks-scroller\s*\{[^}]*padding: var\(--space-1\);[^}]*scroll-padding-inline: var\(--space-1\)/,
    );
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

  it('tiles are at least 11rem including padding, grow to 15rem, and snap to start', () => {
    const rule = tile.split('@media (min-width: 1024px)')[1]!.split('.desk-tile-close')[0]!;
    expect(rule).toContain('box-sizing: border-box');
    expect(rule).toContain('flex: 1 0 11rem');
    expect(rule).toContain('max-inline-size: 15rem');
    expect(tile).toContain('scroll-snap-align: start');
  });

  it('fades the clipped edge, but not while the scroller has keyboard focus', () => {
    expect(source).toMatch(/:focus-visible\s*\{[^}]*mask-image: none/);
    expect(source).toContain('mask-image: linear-gradient');
  });

  function scrollTo(el: Element, left: number) {
    Object.defineProperty(el, 'scrollLeft', { configurable: true, writable: true, value: left });
    el.dispatchEvent(new Event('scroll'));
  }

  it('overflowing at the start fades the end only; scrolled to the end fades the start only', async () => {
    stubWidths(900, 500);
    const el = await mount(figures(['AAPL', 'MSFT', 'NVDA']));
    await nextTick();
    const s = el.querySelector('.desk-stocks-scroller')!;
    expect(s.classList.contains('is-clip-end')).toBe(true);
    expect(s.classList.contains('is-clip-start')).toBe(false);
    scrollTo(s, 400);
    await nextTick();
    expect(s.classList.contains('is-clip-start')).toBe(true);
    expect(s.classList.contains('is-clip-end')).toBe(false);
  });

  it('tiles that all fit fade neither edge', async () => {
    stubWidths(500, 500);
    const el = await mount(figures(['AAPL', 'MSFT']));
    await nextTick();
    const s = el.querySelector('.desk-stocks-scroller')!;
    expect(s.classList.contains('is-clip-start')).toBe(false);
    expect(s.classList.contains('is-clip-end')).toBe(false);
  });

  it('keeps its Tab stop while focused even if the row stops overflowing, and drops it on blur', async () => {
    stubWidths(900, 500);
    const el = await mount(figures(['AAPL', 'MSFT', 'NVDA']));
    await nextTick();
    const s = el.querySelector<HTMLElement>('.desk-stocks-scroller')!;
    s.focus();
    await nextTick();
    expect(document.activeElement).toBe(s);
    stubWidths(500, 500);
    s.dispatchEvent(new Event('scroll'));
    await nextTick();
    expect(s.getAttribute('tabindex')).toBe('0');
    expect(s.getAttribute('role')).toBe('region');
    s.blur();
    await nextTick();
    expect(s.getAttribute('tabindex')).toBeNull();
  });
});

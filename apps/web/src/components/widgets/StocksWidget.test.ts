import { createApp, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { StocksFiguresT, StocksListingFiguresT } from '@desk/contracts';
import StocksWidget from './StocksWidget.vue';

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
    ['2026-11-04', 1_000_000],
    ['2026-12-03', 1_100_000],
    ['2026-12-04', 1_200_000],
  ],
});
const figures = (tickers: string[], period: StocksFiguresT['period'] = '1M'): StocksFiguresT => ({
  period,
  attribution: 'EODHD',
  listings: tickers.map(listing),
});

const flush = async () => {
  for (let i = 0; i < 5; i++) await nextTick();
};

async function mount(f: StocksFiguresT, patch = vi.fn().mockResolvedValue(undefined)) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  createApp(StocksWidget, { figures: f, patch }).mount(el);
  await flush();
  const radio = (p: string) =>
    el.querySelector<HTMLInputElement>(`input[type="radio"][value="${p}"]`)!;
  return { el, patch, radio };
}

describe('StocksWidget', () => {
  it('zero listings: empty state, no period picker, still the info line', async () => {
    const { el } = await mount(figures([]));
    expect(el.textContent).toContain('No stocks yet');
    expect(el.textContent).toContain('Add a listing from the widget settings.');
    expect(el.querySelector('[role="radiogroup"]')).toBeNull();
    expect(el.textContent).toContain('End-of-day closes, for information only.');
  });

  it('one row per listing, with the info line', async () => {
    const { el } = await mount(figures(['AAPL', 'MSFT']));
    expect(el.querySelectorAll('li.desk-stock-row')).toHaveLength(2);
    expect(el.textContent).toContain('End-of-day closes, for information only.');
  });

  it('switching period redraws at once, then patches once with the same listings', async () => {
    let resolve!: () => void;
    const patch = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    const { el, radio } = await mount(figures(['AAPL', 'MSFT']), patch);
    radio('6M').checked = true;
    radio('6M').dispatchEvent(new Event('change'));
    await flush();
    // the row's range label shows the new period before the patch has settled
    expect(el.querySelector('.desk-stock-range')!.textContent).toContain('6M');
    expect(patch).toHaveBeenCalledTimes(1);
    expect(patch).toHaveBeenCalledWith({
      settings: { listings: ['AAPL.US', 'MSFT.US'], period: '6M' },
    });
    resolve();
  });

  it('keeps the local period when the patch is rejected, and says offline when offline', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const patch = vi.fn().mockRejectedValue(new Error('x'));
    const { el, radio } = await mount(figures(['AAPL']), patch);
    radio('1Y').checked = true;
    radio('1Y').dispatchEvent(new Event('change'));
    await flush();
    expect(el.querySelector('.desk-stock-range')!.textContent).toContain('1Y');
    expect(el.textContent).toContain('Period not saved, you appear to be offline.');
    vi.unstubAllGlobals();
  });
});

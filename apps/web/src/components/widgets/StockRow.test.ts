import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import type { StocksListingFiguresT } from '@desk/contracts';
import StockRow from './StockRow.vue';
import source from './StockRow.vue?raw';
import { formatTradingDay } from '../../utils/format.js';

const listing = (over: Partial<StocksListingFiguresT> = {}): StocksListingFiguresT => ({
  id: 'AAPL.US',
  ticker: 'AAPL',
  exchange: 'US',
  name: 'Apple Inc',
  unit: 'USD',
  status: 'ok',
  asOf: '2026-12-04',
  fetchedAt: '2026-12-04T21:00:00Z',
  closes: [
    ['2026-11-27', 1_000_000],
    ['2026-12-01', 1_100_000],
    ['2026-12-02', 1_050_000],
    ['2026-12-03', 1_200_000],
    ['2026-12-04', 1_150_000],
  ],
  ...over,
});

async function mount(l: StocksListingFiguresT, period: '1W' | '1M' | '6M' | '1Y' = '1M') {
  const el = document.createElement('div');
  const app = createApp(StockRow, { listing: l, period });
  app.mount(el);
  await nextTick();
  return { el, app };
}

describe('StockRow', () => {
  it('shows name, ticker, exchange, latest close with unit and date (FR-004)', async () => {
    const { el, app } = await mount(listing());
    const t = el.textContent ?? '';
    for (const s of ['Apple Inc', 'AAPL', 'US', '$115.00 USD', formatTradingDay('2026-12-04')])
      expect(t).toContain(s);
    app.unmount();
  });

  it('the line is a labelled image naming period, first and last close, change and high and low (FR-006)', async () => {
    const { el, app } = await mount(listing());
    const label = el.querySelector('svg[role="img"]')!.getAttribute('aria-label')!;
    expect(label).toContain('1M');
    expect(label).toContain('$100.00 USD');
    expect(label).toContain('$115.00 USD');
    expect(label).toContain('up +$15.00 USD (+15.00 %)');
    expect(label).toContain('high $120.00 USD');
    expect(label).toContain('low $100.00 USD');
    app.unmount();
  });

  it('shows the period high and low as text', async () => {
    const { el, app } = await mount(listing());
    const t = el.textContent ?? '';
    expect(t).toContain('High');
    expect(t).toContain('$120.00 USD');
    expect(t).toContain('Low');
    expect(t).toContain('$100.00 USD');
    app.unmount();
  });

  const longer = () =>
    listing({ closes: [['2026-11-01', 500_000], ['2026-11-20', 800_000], ...listing().closes] });

  it('only plots the selected period', async () => {
    const w = await mount(longer(), '1W');
    expect(w.el.querySelectorAll('tbody tr')).toHaveLength(5);
    w.app.unmount();
    const m = await mount(longer(), '1M');
    expect(m.el.querySelectorAll('tbody tr')).toHaveLength(6);
    m.app.unmount();
  });

  it('shows the first-to-last change for the period as visible text, differing by period (FR-005)', async () => {
    const w = await mount(longer(), '1W');
    const wk = w.el.querySelector<HTMLElement>('.desk-stock-period')!;
    expect(wk.previousElementSibling?.textContent).toBe('1W');
    expect(wk.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(wk.textContent).not.toMatch(/[▲▼▬]/);
    expect(wk.textContent).toContain('up');
    expect(wk.textContent!.replace(/\s+/g, ' ')).toContain('+$15.00 USD (+15.00 %)');
    w.app.unmount();
    const m = await mount(longer(), '1M');
    const mo = m.el.querySelector<HTMLElement>('.desk-stock-period')!;
    expect(mo.textContent!.replace(/\s+/g, ' ')).toContain('+$35.00 USD (+43.75 %)');
    expect(mo.textContent).not.toContain('+15.00 %');
    m.app.unmount();
  });

  it('less history than the period labels the period with its real start date, visible and in the text alternative (edge case: short history)', async () => {
    // 1M from 2026-12-04 starts 2026-11-04; the listing's first close is 2026-11-27.
    const { el, app } = await mount(listing(), '1M');
    // "since Nov 26" replaces the period label, so the headline stays on one line.
    const dd = el.querySelector<HTMLElement>('.desk-stock-period')!;
    expect(dd.previousElementSibling!.textContent).toBe(`since ${formatTradingDay('2026-11-27')}`);
    expect(el.querySelector('.desk-stock-since')).toBeNull();
    const label = el.querySelector('svg[role="img"]')!.getAttribute('aria-label')!;
    expect(label.startsWith(`AAPL 1M since ${formatTradingDay('2026-11-27')}: `)).toBe(true);
    expect(el.querySelectorAll('tbody tr')).toHaveLength(5);
    app.unmount();
  });

  it('a period the history covers carries no start date', async () => {
    const { el, app } = await mount(longer(), '1M');
    const dd = el.querySelector<HTMLElement>('.desk-stock-period')!;
    expect(dd.previousElementSibling!.textContent).toBe('1M');
    expect(dd.querySelector('.desk-stock-since')).toBeNull();
    const label = el.querySelector('svg[role="img"]')!.getAttribute('aria-label')!;
    expect(label.startsWith('AAPL 1M: ')).toBe(true);
    app.unmount();
  });

  it('lifts the Remove button so its label lines up with the name (negative block-start margin)', () => {
    expect(source).toMatch(/\.desk-stock-actions\s*\{[^}]*margin-block-start: calc\(\(1lh - /);
  });

  it('each table summary names its ticker', async () => {
    const { el, app } = await mount(listing());
    expect(el.querySelector('summary')?.textContent?.trim()).toBe('Table of AAPL closes');
    app.unmount();
  });

  it('a native details table lists the closes under the caption (FR-006)', async () => {
    const { el, app } = await mount(listing());
    const d = el.querySelector('details')!;
    expect(d.querySelector('caption')?.textContent?.trim()).toBe(
      'published closes, not adjusted for splits or dividends',
    );
    expect(d.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(d.querySelector('tbody tr')?.textContent).toContain('2026-11-27');
    expect(d.querySelector('tbody tr')?.textContent).toContain('$100.00 USD');
    app.unmount();
  });

  it('a stale listing says so with its last fetch', async () => {
    const { el, app } = await mount(listing({ status: 'stale' }));
    expect(el.textContent).toMatch(/out of date/);
    expect(el.querySelector('.desk-stock-note')!.textContent).toContain(
      `last fetched ${formatTradingDay('2026-12-04')}`,
    );
    app.unmount();
  });

  it('a gone listing says "no longer available" and keeps the last closes', async () => {
    const { el, app } = await mount(listing({ status: 'gone' }));
    expect(el.textContent).toContain('no longer available');
    expect(el.querySelectorAll('tbody tr').length).toBeGreaterThan(0);
    app.unmount();
  });

  it('a listing with no closes shows a no-data line instead of a chart', async () => {
    const { el, app } = await mount(listing({ closes: [], asOf: null, fetchedAt: null }));
    expect(el.textContent).toContain('No prices yet');
    expect(el.querySelector('svg')).toBeNull();
    app.unmount();
  });

  it('pence quote in p, with the unit named', async () => {
    const { el, app } = await mount(
      listing({
        id: 'VOD.LSE',
        ticker: 'VOD',
        exchange: 'LSE',
        unit: 'GBX',
        closes: [
          ['2026-12-03', 700_000],
          ['2026-12-04', 720_000],
        ],
      }),
    );
    expect(el.textContent).toContain('72.00p');
    app.unmount();
  });

  it('the root is a glass panel', async () => {
    const { el, app } = await mount(listing());
    expect(el.firstElementChild!.classList.contains('surface')).toBe(true);
    app.unmount();
  });

  it('takes the glass fill: no background override on the panel root (R23)', () => {
    expect(source).not.toMatch(/background:\s*none/);
    expect(source).toMatch(/class="[^"]*\bsurface\b/);
  });

  it('names the company in an h2', async () => {
    const { el, app } = await mount(listing());
    expect(el.querySelector('h2.desk-stock-name')?.textContent).toBe('Apple Inc');
    app.unmount();
  });

  it('shows one headline change over the period under the close, and no daily pill', async () => {
    const { el, app } = await mount(longer(), '1M');
    expect(el.querySelector('.desk-stock-change')).toBeNull();
    const h = el.querySelector('.desk-stock-headline')!;
    expect(h.querySelector('.desk-stock-plabel')?.textContent).toBe('1M');
    expect(h.textContent!.replace(/\s+/g, ' ')).toContain('up +$35.00 USD (+43.75 %)');
    expect(el.querySelectorAll('.desk-stock-period')).toHaveLength(1);
    expect(h.previousElementSibling?.classList.contains('desk-stock-quote')).toBe(true);
    app.unmount();
  });

  it('the change breaks only between amount and percent', async () => {
    const { el, app } = await mount(listing());
    const nw = [...el.querySelectorAll('.desk-stock-headline .desk-stock-nw')].map((n) =>
      n.textContent!.replace(/\s+/g, ' ').trim(),
    );
    expect(nw).toEqual(['up +$15.00 USD', '(+15.00 %)']);
    app.unmount();
  });

  it('renders the actions slot in the top row', async () => {
    const el = document.createElement('div');
    const app = createApp({
      render: () =>
        h(
          StockRow,
          { listing: listing(), period: '1M' },
          { actions: () => h('button', { id: 'act' }, 'Remove') },
        ),
    });
    app.mount(el);
    await nextTick();
    expect(el.querySelector('.desk-stock-top #act')).not.toBeNull();
    app.unmount();
  });

  it('formats every figure through @desk/core and tabular mono; the line uses no status colour', () => {
    expect(source).toContain('formatPrice');
    expect(source).toContain('font-variant-numeric: tabular-nums');
    expect(source).not.toMatch(/--color-(warn|danger|delay|cancel)/);
  });
});

describe('StockRow table summary target', () => {
  it('is 44px tall below the desktop breakpoint and keeps its marker', () => {
    const src = readFileSync(resolve(__dirname, 'StockRow.vue'), 'utf-8');
    expect(src).toMatch(
      /@media \(max-width: 1023px\) \{\s*\.desk-stock-table summary \{\s*line-height: var\(--target-min\);\s*\}/,
    );
  });
});

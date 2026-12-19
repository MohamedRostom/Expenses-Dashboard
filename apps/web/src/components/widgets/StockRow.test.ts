import { createApp, h, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import type { StocksListingFiguresT } from '@desk/contracts';
import StockRow from './StockRow.vue';
import source from './StockRow.vue?raw';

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
    for (const s of ['Apple Inc', 'AAPL', 'US', '$115.00 USD', '2026-12-04'])
      expect(t).toContain(s);
    app.unmount();
  });

  it('change since the previous close carries arrow, sign and word, never colour alone (FR-004, FR-007)', async () => {
    const { el, app } = await mount(listing());
    const c = el.querySelector<HTMLElement>('.desk-stock-change')!;
    // Latest 115.00 against the previous close 120.00: a fall of 5.00, 4.17 %.
    expect(c.dataset.direction).toBe('down');
    expect(c.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(c.textContent).not.toMatch(/[▲▼▬]/);
    expect(c.textContent).toContain('down');
    expect(c.textContent).toContain('-4.17 %');
    expect(c.textContent).toContain('-$5.00 USD');
    app.unmount();
  });

  it('rising change reads up with a plus sign', async () => {
    const { el, app } = await mount(
      listing({
        closes: [
          ['2026-12-03', 1_000_000],
          ['2026-12-04', 1_100_000],
        ],
      }),
    );
    const c = el.querySelector<HTMLElement>('.desk-stock-change')!;
    expect(c.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(c.textContent).not.toMatch(/[▲▼▬]/);
    expect(c.textContent).toContain('up');
    expect(c.textContent).toContain('+10.00 %');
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
    // The label column keeps just the period, so the figures grid holds at 360 px.
    const dd = el.querySelector<HTMLElement>('.desk-stock-period')!;
    expect(dd.previousElementSibling!.textContent).toBe('1M');
    expect(dd.querySelector('.desk-stock-since')?.textContent).toBe('since 2026-11-27');
    const label = el.querySelector('svg[role="img"]')!.getAttribute('aria-label')!;
    expect(label.startsWith('AAPL 1M since 2026-11-27: ')).toBe(true);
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

  it('an unchanged day reads an icon and "unchanged"', async () => {
    const { el, app } = await mount(
      listing({
        closes: [
          ['2026-12-03', 1_000_000],
          ['2026-12-04', 1_000_000],
        ],
      }),
    );
    const c = el.querySelector<HTMLElement>('.desk-stock-change')!;
    expect(c.dataset.direction).toBe('unchanged');
    expect(c.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(c.textContent).not.toMatch(/[▲▼▬]/);
    expect(c.textContent).toContain('unchanged');
    app.unmount();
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
    expect(el.textContent).toContain('2026-12-04');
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

  it('panel prop puts the glass class on the root', async () => {
    const el = document.createElement('div');
    const app = createApp(StockRow, { listing: listing(), period: '1M', panel: true });
    app.mount(el);
    await nextTick();
    expect(el.firstElementChild!.classList.contains('surface')).toBe(true);
    app.unmount();
  });

  it('without panel the root carries no glass class', async () => {
    const { el, app } = await mount(listing());
    expect(el.firstElementChild!.classList.contains('surface')).toBe(false);
    app.unmount();
  });

  const panelMount = async (over: Partial<StocksListingFiguresT> = {}) => {
    const el = document.createElement('div');
    const app = createApp(StockRow, { listing: listing(over), period: '1M', panel: true });
    app.mount(el);
    await nextTick();
    return { el, app };
  };

  it('panel mode names the company in an h2; the widget keeps strong', async () => {
    const p = await panelMount();
    expect(p.el.querySelector('h2.desk-stock-name')?.textContent).toBe('Apple Inc');
    p.app.unmount();
    const w = await mount(listing());
    expect(w.el.querySelector('h2')).toBeNull();
    expect(w.el.querySelector('strong.desk-stock-name')).not.toBeNull();
    w.app.unmount();
  });

  it('panel mode shows one headline change over the period under the close, and no daily pill', async () => {
    const { el, app } = await panelMount();
    expect(el.querySelector('.desk-stock-change')).toBeNull();
    const h = el.querySelector('.desk-stock-headline')!;
    expect(h.querySelector('.desk-stock-plabel')?.textContent).toBe('1M');
    expect(h.textContent!.replace(/\s+/g, ' ')).toContain('up +$15.00 USD (+15.00 %)');
    expect(el.querySelectorAll('.desk-stock-period')).toHaveLength(1);
    expect(h.previousElementSibling?.classList.contains('desk-stock-quote')).toBe(true);
    app.unmount();
  });

  it('the change breaks only between amount and percent', async () => {
    const { el, app } = await panelMount();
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

import { createApp, h } from 'vue';
import { describe, expect, it } from 'vitest';
import type { StocksListingFiguresT } from '@desk/contracts';
import StockTile from './StockTile.vue';
import source from './StockTile.vue?raw';
import { formatTradingDay } from '../../utils/format.js';

const base: StocksListingFiguresT = {
  id: 'AAPL.US',
  ticker: 'AAPL',
  exchange: 'US',
  name: 'Apple Inc',
  unit: 'USD',
  status: 'ok',
  asOf: '2026-12-04',
  fetchedAt: '2026-12-04T21:00:00Z',
  closes: [
    ['2026-12-03', 1_000_000],
    ['2026-12-04', 1_100_000],
  ],
};

function mount(l: Partial<StocksListingFiguresT> = {}) {
  const el = document.createElement('ul');
  document.body.appendChild(el);
  createApp({ render: () => h(StockTile, { listing: { ...base, ...l } }) }).mount(el);
  return el;
}

describe('StockTile', () => {
  it('shows ticker, name, last close and the change since the previous close in words', () => {
    const el = mount();
    const li = el.querySelector('li')!;
    expect(li.textContent).toContain('AAPL');
    expect(li.textContent).toContain('Apple Inc');
    expect(li.querySelector('.desk-tile-close')!.textContent).toBe('$110.00 USD');
    const chg = li.querySelector('.desk-tile-change')!;
    expect(chg.getAttribute('data-direction')).toBe('up');
    expect(chg.querySelector('svg')).toBeTruthy();
    expect(chg.textContent).toContain('up');
    expect(chg.textContent).toContain('up +$10.00 USD');
    expect(chg.textContent).toContain('+10.00 %');
  });

  it('says a gone listing is no longer available, and a stale one may be out of date', () => {
    expect(mount({ status: 'gone' }).textContent).toContain('no longer available');
    expect(mount({ status: 'stale' }).textContent).toContain('may be out of date');
  });

  it('shows the trading date of the latest close under the close, not asOf', () => {
    const el = mount({ asOf: '2026-12-01' });
    const d = el.querySelector('.desk-tile-date')!;
    expect(d.textContent).toBe(formatTradingDay('2026-12-04'));
    expect(d.textContent).toMatch(/^(\d{1,2} [A-Z][a-z]{2}|[A-Z][a-z]{2} \d{1,2})$/);
    const kids = [...el.querySelector('li')!.children].map((c) => c.className);
    expect(kids.indexOf('desk-tile-date')).toBe(kids.indexOf('desk-tile-close') + 1);
    expect(kids.indexOf('desk-tile-change')).toBeGreaterThan(kids.indexOf('desk-tile-date'));
  });

  it('a stale note names the date', () => {
    expect(mount({ status: 'stale' }).textContent).toContain(
      `prices from ${formatTradingDay('2026-12-04')} may be out of date`,
    );
  });

  it('with no closes there is no date', () => {
    expect(mount({ closes: [], asOf: null }).querySelector('.desk-tile-date')).toBeNull();
  });

  it('with one close there is no change', () => {
    const el = mount({ closes: [['2026-12-04', 1_100_000]] });
    expect(el.querySelector('.desk-tile-close')).toBeTruthy();
    expect(el.querySelector('.desk-tile-change')).toBeNull();
  });

  it('with no closes says so', () => {
    expect(mount({ closes: [], asOf: null }).textContent).toContain('No prices yet');
  });

  it('notes come after the change line, so closes in a row share a baseline', () => {
    const el = mount({ status: 'stale' });
    const kids = [...el.querySelector('li')!.children].map((c) => c.className);
    expect(kids.indexOf('desk-tile-note')).toBeGreaterThan(kids.indexOf('desk-tile-change'));
    expect(kids.indexOf('desk-tile-note')).toBeGreaterThan(kids.indexOf('desk-tile-close'));
  });

  it('unchanged reads "unchanged (0.00 %)" with no amount', () => {
    const el = mount({
      closes: [
        ['2026-12-03', 1_100_000],
        ['2026-12-04', 1_100_000],
      ],
    });
    const t = el.querySelector('.desk-tile-change')!.textContent!.replace(/\s+/g, ' ').trim();
    expect(t).toBe('unchanged (0.00 %)');
  });

  it('from 1024 the change line is two lines in every tile (amount, then percent)', () => {
    expect(source).toMatch(
      /@media \(min-width: 1024px\)[\s\S]*\.desk-tile-change\s*\{[^}]*flex-direction: column;[^}]*align-items: flex-start/,
    );
  });
});

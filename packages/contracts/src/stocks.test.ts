import { describe, expect, it } from 'vitest';
import { ListingResult, StocksFigures, StocksSearchQuery, StocksSearchResponse } from './stocks.js';
import { Widget } from './widgets.js';

const vod = {
  id: 'VOD.LSE',
  ticker: 'VOD',
  exchange: 'LSE',
  name: 'Vodafone Group PLC',
  unit: 'GBX',
};
const listing = {
  ...vod,
  status: 'ok',
  asOf: '2026-12-03',
  fetchedAt: '2026-12-04T06:00:00.000Z',
  closes: [
    ['2026-12-02', 71.2],
    ['2026-12-03', 72.5],
  ],
};
const figures = { period: '1M', attribution: 'EODHD', listings: [listing] };

describe('ListingResult', () => {
  it('parses a listing', () => expect(ListingResult.parse(vod)).toEqual(vod));
  it('rejects an unknown exchange or unit', () => {
    expect(ListingResult.safeParse({ ...vod, exchange: 'NYSE' }).success).toBe(false);
    expect(ListingResult.safeParse({ ...vod, unit: 'EUR' }).success).toBe(false);
  });
});

describe('search', () => {
  it('trims q and bounds it to 1..40', () => {
    expect(StocksSearchQuery.parse({ q: '  vod ' }).q).toBe('vod');
    expect(StocksSearchQuery.safeParse({ q: '   ' }).success).toBe(false);
    expect(StocksSearchQuery.safeParse({ q: 'x'.repeat(41) }).success).toBe(false);
    expect(StocksSearchQuery.safeParse({ q: 'x'.repeat(40) }).success).toBe(true);
  });
  it('caps results at 15', () => {
    const many = (n: number) => ({ results: Array.from({ length: n }, () => vod) });
    expect(StocksSearchResponse.safeParse(many(15)).success).toBe(true);
    expect(StocksSearchResponse.safeParse(many(16)).success).toBe(false);
  });
});

describe('StocksFigures', () => {
  it('parses ok, stale and gone listings with nullable dates', () => {
    for (const status of ['ok', 'stale', 'gone']) {
      expect(
        StocksFigures.safeParse({ ...figures, listings: [{ ...listing, status }] }).success,
      ).toBe(true);
    }
    const none = { ...listing, asOf: null, fetchedAt: null, closes: [] };
    expect(StocksFigures.safeParse({ ...figures, listings: [none] }).success).toBe(true);
  });
  it('accepts the four periods and only EODHD', () => {
    for (const period of ['1W', '1M', '6M', '1Y']) {
      expect(StocksFigures.safeParse({ ...figures, period }).success).toBe(true);
    }
    expect(StocksFigures.safeParse({ ...figures, period: '5Y' }).success).toBe(false);
    expect(StocksFigures.safeParse({ ...figures, attribution: 'other' }).success).toBe(false);
  });
  it('rejects non-integer closes tuples with a bad shape', () => {
    const bad = { ...listing, closes: [['2026-12-03']] };
    expect(StocksFigures.safeParse({ ...figures, listings: [bad] }).success).toBe(false);
  });
});

describe('Widget kind stocks', () => {
  it('parses with figures and without', () => {
    const base = {
      id: 'w',
      position: 0,
      settings: {},
      kind: 'stocks',
      state: 'ready',
      asOf: '2026-12-04',
    };
    expect(Widget.safeParse({ ...base, figures }).success).toBe(true);
    expect(Widget.safeParse(base).success).toBe(true);
  });
});

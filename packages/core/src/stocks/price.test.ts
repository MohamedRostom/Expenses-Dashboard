import fc from 'fast-check';
import {
  change,
  formatPercent,
  formatPrice,
  periodStats,
  slicePeriod,
  toUnits,
  type Close,
} from './price.js';

describe('toUnits', () => {
  it('is exact for every decimal with up to four places below 10^11', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 999_999_999_999_999 }), (u) => {
        const s = (u / 10000).toString();
        expect(toUnits(Number(s))).toBe(u);
      }),
    );
  });
  it('throws for NaN, non-positive and >= 10^15 units', () => {
    for (const n of [NaN, Infinity, 0, -1, 0.00004, 1e11]) expect(() => toUnits(n)).toThrow();
  });
});

describe('change', () => {
  it('rounds half away from zero for both signs', () => {
    // 1 -> 1.005 is exactly +50 bp; 200 -> 201 is +50 bp; 400 -> 401 is 25 bp.
    expect(change(200, 201).bp).toBe(50);
    expect(change(4000, 4001).bp).toBe(3); // 2.5 -> 3
    expect(change(4000, 3999).bp).toBe(-3); // -2.5 -> -3
    expect(change(4000, 4001).direction).toBe('up');
    expect(change(4000, 3999).direction).toBe('down');
  });
  it('reports unchanged', () => {
    expect(change(5, 5)).toEqual({ units: 0, bp: 0, direction: 'unchanged' });
  });
});

const series: Close[] = [
  ['2026-01-01', 100],
  ['2026-06-01', 110],
  ['2026-11-26', 120],
  ['2026-11-27', 130],
  ['2026-12-03', 140],
  ['2026-12-04', 150],
];

describe('slicePeriod', () => {
  it('keeps closes on or after today minus the period', () => {
    expect(slicePeriod(series, '1W', '2026-12-04').map((c) => c[0])).toEqual([
      '2026-11-27',
      '2026-12-03',
      '2026-12-04',
    ]);
    expect(slicePeriod(series, '1M', '2026-12-04').map((c) => c[0])).toEqual([
      '2026-11-26',
      '2026-11-27',
      '2026-12-03',
      '2026-12-04',
    ]);
    expect(slicePeriod(series, '6M', '2026-12-04')).toHaveLength(4);
    expect(slicePeriod(series, '1Y', '2026-12-04')).toHaveLength(6);
  });
  it('returns everything when history is shorter', () => {
    expect(slicePeriod(series.slice(4), '1Y', '2026-12-04')).toEqual(series.slice(4));
  });
});

describe('periodStats', () => {
  it('summarises a slice', () => {
    expect(
      periodStats([
        ['a', 100],
        ['b', 150],
        ['c', 120],
      ]),
    ).toEqual({
      first: 100,
      last: 120,
      high: 150,
      low: 100,
      change: { units: 20, bp: 2000, direction: 'up' },
    });
  });
  it('single close has null change; flat series is unchanged', () => {
    expect(periodStats([['a', 100]])?.change).toBeNull();
    expect(
      periodStats([
        ['a', 100],
        ['b', 100],
      ])?.change?.direction,
    ).toBe('unchanged');
  });
});

describe('formatPrice', () => {
  it('formats each unit', () => {
    expect(formatPrice(1234500, 'GBX')).toBe('123.45p');
    expect(formatPrice(12300, 'GBP')).toBe('£1.23');
    expect(formatPrice(12300, 'USD')).toBe('$1.23 USD');
    expect(formatPrice(1894300, 'USD')).toBe('$189.43 USD');
  });
  it('groups the whole-number part with commas', () => {
    expect(formatPrice(12_345_000, 'USD')).toBe('$1,234.50 USD');
    expect(formatPrice(23_450_000, 'GBX')).toBe('2,345.00p');
    expect(formatPrice(12_345_678_900, 'GBP')).toBe('£1,234,567.89');
    expect(formatPrice(9_999_000, 'USD')).toBe('$999.90 USD');
  });
  it('shows up to four decimals below one unit, trailing zeros trimmed to two', () => {
    expect(formatPrice(512, 'USD')).toBe('$0.0512 USD');
    expect(formatPrice(5000, 'USD')).toBe('$0.50 USD');
    expect(formatPrice(5100, 'GBP')).toBe('£0.51');
    expect(formatPrice(9990, 'GBX')).toBe('0.999p');
    expect(formatPrice(1000, 'USD')).toBe('$0.10 USD');
    expect(formatPrice(0, 'GBX')).toBe('0.00p');
  });
});

describe('formatPercent', () => {
  it('signs with ASCII hyphen and spaced percent', () => {
    expect(formatPercent(52)).toBe('+0.52 %');
    expect(formatPercent(-125)).toBe('-1.25 %');
    expect(formatPercent(0)).toBe('0.00 %');
  });
});

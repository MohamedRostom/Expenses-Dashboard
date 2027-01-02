import { describe, expect, it } from 'vitest';
import {
  describeDevice,
  formatAge,
  formatDate,
  formatMoney,
  formatMonth,
  formatSeen,
  formatTradingDay,
} from './format.js';

describe('formatSeen', () => {
  const now = new Date(2026, 9, 18, 12, 0);
  it('drops the year for the current year', () => {
    const out = formatSeen(new Date(2026, 9, 18, 4, 8).toISOString(), 'en-US', now);
    expect(out).toBe('Oct 18, 4:08 AM');
  });
  it('keeps the year for another year', () => {
    expect(formatSeen(new Date(2025, 11, 1, 9, 5).toISOString(), 'en-US', now)).toContain('2025');
  });
});

describe('formatMoney', () => {
  it('formats GBP (exponent 2) with ISO code appended', () => {
    expect(formatMoney(1234, 'GBP', 'en-GB')).toBe('£12.34 GBP');
  });

  it('formats JPY (exponent 0, no decimals)', () => {
    expect(formatMoney(1234, 'JPY', 'en-GB')).toBe('JP¥1,234 JPY');
  });

  it('shows a currency Intl writes in letters once', () => {
    expect(formatMoney(150000, 'EGP', 'en-GB')).toBe('EGP\u00a01,500.00');
    expect(formatMoney(100, 'CHF', 'en-GB')).toBe('CHF\u00a01.00');
    expect(formatMoney(100, 'USD', 'en-US')).toBe('$1.00 USD');
    expect(formatMoney(100, 'GBP', 'en-GB')).toBe('£1.00 GBP');
  });

  it('formats KWD (exponent 3)', () => {
    const result = formatMoney(1234, 'KWD', 'en-GB');
    expect(result).toMatch(/1\.234/);
    expect(result.match(/KWD/g)).toHaveLength(1);
  });
});

describe('formatDate', () => {
  it('formats an ISO date string', () => {
    expect(formatDate('2026-09-18', 'en-GB')).toBe('18 Sept 2026');
  });
});

describe('describeDevice', () => {
  it('names Chrome on Windows', () => {
    const ua =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
    expect(describeDevice(ua)).toBe('Chrome on Windows');
  });

  it('names Safari on iOS, not confused with the Chrome/Safari overlap', () => {
    const ua =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    expect(describeDevice(ua)).toBe('Safari on iOS');
  });

  it('names Firefox on Linux', () => {
    expect(
      describeDevice('Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0'),
    ).toBe('Firefox on Linux');
  });

  it('falls back to "Unknown device" for a missing user agent', () => {
    expect(describeDevice(null)).toBe('Unknown device');
  });

  it('falls back to "Unknown device" for an unrecognised user agent', () => {
    expect(describeDevice('curl/8.4.0')).toBe('Unknown device');
  });
});

describe('formatMonth', () => {
  it.each([
    ['2026-11', 'Nov 2026'],
    ['2026-01', 'Jan 2026'],
    ['2026-12', 'Dec 2026'],
  ])('%s -> %s', (month, label) => {
    expect(formatMonth(month, 'en-GB')).toBe(label);
  });
});

describe('formatTradingDay', () => {
  it('prints a short day in the locale order, never shifted by the zone', () => {
    expect(formatTradingDay('2026-12-03', 'en-US')).toBe('Dec 3');
    expect(formatTradingDay('2026-12-03', 'en-GB')).toBe('3 Dec');
    expect(formatTradingDay('2027-01-01', 'en-US')).toBe('Jan 1');
  });
});

describe('formatAge', () => {
  const now = new Date('2026-12-23T12:00:00Z');
  it.each([
    ['2026-12-23T11:59:50Z', '1m'],
    ['2026-12-23T12:05:00Z', '1m'], // a clock slightly behind the publisher's
    ['2026-12-23T11:40:00Z', '20m'],
    ['2026-12-23T11:00:01Z', '59m'],
    ['2026-12-23T11:00:00Z', '1h'],
    ['2026-12-22T12:00:01Z', '23h'],
    ['2026-12-22T12:00:00Z', '1d'],
    ['2026-12-20T10:00:00Z', '3d'],
  ])('%s reads %s', (iso, age) => {
    expect(formatAge(iso, now)).toBe(age);
  });
});

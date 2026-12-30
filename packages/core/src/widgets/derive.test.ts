import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { aqiBand, daysUntil, uvBand, zoneOffset } from './derive.js';

describe('daysUntil', () => {
  it.each([
    ['2026-12-30', '2026-12-30', 0],
    ['2026-12-31', '2026-12-30', 1],
    ['2026-12-29', '2026-12-30', -1],
    ['2027-01-01', '2026-12-31', 1], // year end
    ['2028-03-01', '2028-02-28', 2], // leap year
    ['2027-03-01', '2027-02-28', 1],
    ['2026-03-30', '2026-03-28', 2], // over the UK spring DST change
    ['2026-10-26', '2026-10-24', 2], // and the autumn one
  ])('%s from %s is %i', (date, today, n) => {
    expect(daysUntil(date, today)).toBe(n);
  });

  it('counts exactly the days added', () => {
    const iso = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10);
    const day = fc.integer({ min: -25_000, max: 80_000 });
    fc.assert(fc.property(day, day, (a, b) => daysUntil(iso(a), iso(b)) === a - b));
  });
});

describe('aqiBand', () => {
  it.each([
    [0, 'Good'],
    [20, 'Good'],
    [20.4, 'Good'],
    [21, 'Fair'],
    [40, 'Fair'],
    [41, 'Moderate'],
    [60, 'Moderate'],
    [61, 'Poor'],
    [80, 'Poor'],
    [81, 'Very poor'],
    [100, 'Very poor'],
    [101, 'Extremely poor'],
    [500, 'Extremely poor'],
  ])('%s is %s', (index, band) => {
    expect(aqiBand(index)).toBe(band);
  });
});

describe('uvBand', () => {
  it.each([
    [0, 'Low'],
    [2.4, 'Low'],
    [2.5, 'Moderate'],
    [5.4, 'Moderate'],
    [5.5, 'High'],
    [7.4, 'High'],
    [7.5, 'Very high'],
    [10.4, 'Very high'],
    [10.5, 'Extreme'],
    [14, 'Extreme'],
  ])('%d is %s', (index, word) => {
    expect(uvBand(index)).toBe(word);
  });
});

describe('zoneOffset', () => {
  const at = (iso: string) => new Date(iso);
  it.each([
    ['Asia/Kolkata', 'Europe/London', '2026-12-30T12:00:00Z', 330, 0],
    // across the UK DST change: Tokyo is 9 h ahead, then 8 h
    ['Asia/Tokyo', 'Europe/London', '2026-03-28T12:00:00Z', 540, 0],
    ['Asia/Tokyo', 'Europe/London', '2026-03-29T12:00:00Z', 480, 0],
    // over midnight
    ['Asia/Tokyo', 'Europe/London', '2026-12-30T16:00:00Z', 540, 1],
    ['America/New_York', 'Europe/London', '2026-12-30T02:00:00Z', -300, -1],
    // over the date line
    ['Pacific/Auckland', 'Pacific/Honolulu', '2026-12-30T12:00:00Z', 1380, 1],
    ['Pacific/Honolulu', 'Pacific/Auckland', '2026-12-30T12:00:00Z', -1380, -1],
    ['Europe/London', 'Europe/London', '2026-12-30T00:00:00Z', 0, 0],
    // 25 h apart: two calendar days for an hour a day, reported as tomorrow
    ['Pacific/Kiritimati', 'Pacific/Pago_Pago', '2026-12-30T10:30:00Z', 1500, 1],
  ])('%s from %s at %s', (city, from, now, minutes, dayDiff) => {
    expect(zoneOffset(city, from, at(now))).toEqual({ minutes, dayDiff });
  });

  it('is not thrown off by seconds', () => {
    expect(
      zoneOffset('Asia/Kolkata', 'Europe/London', at('2026-12-30T12:00:59.999Z')).minutes,
    ).toBe(330);
  });
});

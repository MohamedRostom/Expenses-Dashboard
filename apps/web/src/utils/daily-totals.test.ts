import { describe, expect, it } from 'vitest';
import { dailyTotals, fillStep, leadingBlanks } from './daily-totals.js';

const row = (date: string, amountDefault: number | null, currencyOriginal = 'EUR') => ({
  date,
  amountDefault,
  amountOriginal: 999,
  currencyOriginal,
});

describe('dailyTotals', () => {
  it('has every day of the month, zero where nothing was spent', () => {
    const feb = dailyTotals([], '2028-02', 'GBP');
    expect(feb).toHaveLength(29);
    expect(feb[0]).toEqual({ date: '2028-02-01', day: 1, total: 0, pending: 0 });
    expect(feb[28]!.date).toBe('2028-02-29');
  });

  it('adds the home-currency amounts of a day, and drops other months', () => {
    const days = dailyTotals(
      [row('2026-10-02', 100), row('2026-10-02', 250), row('2026-09-30', 7), row('2026-11-02', 7)],
      '2026-10',
      'GBP',
    );
    expect(days[1]!.total).toBe(350);
    expect(days.reduce((t, d) => t + d.total, 0)).toBe(350);
  });

  it('leaves a pending rate out of the total and counts it', () => {
    const day = dailyTotals(
      [row('2026-10-02', 100), row('2026-10-02', null)],
      '2026-10',
      'GBP',
    )[1]!;
    expect(day).toMatchObject({ total: 100, pending: 1 });
  });

  it('counts a home-currency row the server has not converted yet at its own amount', () => {
    const day = dailyTotals([row('2026-10-02', null, 'GBP')], '2026-10', 'GBP')[1]!;
    expect(day).toMatchObject({ total: 999, pending: 0 });
  });
});

describe('calendar grid', () => {
  it('starts the week on Monday', () => {
    expect(leadingBlanks('2026-06')).toBe(0); // 1 June 2026 is a Monday
    expect(leadingBlanks('2026-11')).toBe(6); // 1 November 2026 is a Sunday
    expect(leadingBlanks('2027-01')).toBe(4); // a Friday
  });

  it('deepens in five steps, spread so one large day does not flatten the rest', () => {
    expect(fillStep(0, 100)).toBe(0);
    expect(fillStep(100, 100)).toBe(5);
    expect(fillStep(1, 100_000)).toBe(1);
    expect(fillStep(10, 100)).toBe(2);
    expect(fillStep(25, 100)).toBe(3);
  });
});

/** The Calendar design's month (spec 2027-01-01): what each day cost, in the home currency. */
import type { ExpenseResponseT } from '@desk/contracts';

export interface DayTotal {
  date: string;
  day: number;
  /** Minor units of the home currency. */
  total: number;
  /** Entries whose rate has not arrived: not in the total. */
  pending: number;
}

type Row = Pick<ExpenseResponseT, 'date' | 'amountDefault' | 'amountOriginal' | 'currencyOriginal'>;

const parts = (month: string) => month.split('-').map(Number) as [number, number];

export function dailyTotals(expenses: Row[], month: string, currency: string): DayTotal[] {
  const [y, m] = parts(month);
  const days = Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => ({
    date: `${month}-${String(i + 1).padStart(2, '0')}`,
    day: i + 1,
    total: 0,
    pending: 0,
  }));
  for (const e of expenses) {
    const day = e.date.startsWith(month) ? days[Number(e.date.slice(8)) - 1] : undefined;
    if (!day) continue;
    // A home-currency row added just now has no amountDefault yet; its own amount is the answer.
    const amount =
      e.amountDefault ?? (e.currencyOriginal === currency ? e.amountOriginal : undefined);
    if (amount === undefined) day.pending += 1;
    else day.total += amount;
  }
  return days;
}

/** Empty cells before the 1st in a week that starts on Monday. */
export function leadingBlanks(month: string): number {
  const [y, m] = parts(month);
  return (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
}

/** 0 (nothing) to 5 (the dearest day). The square root keeps the order and stops one rent day
 * pushing every other day to the palest step. */
export const fillStep = (total: number, max: number): number =>
  total > 0 && max > 0 ? Math.min(5, Math.ceil(Math.sqrt(total / max) * 5)) : 0;

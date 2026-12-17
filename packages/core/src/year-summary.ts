import { type CategoryRow, type ExpenseRow, monthSummary } from './month-summary.js';

export interface MonthTotal {
  month: string;
  spent: number;
  budgeted: number;
}

export interface CategoryYear {
  id: string;
  total: number;
  /** Twelve amounts, January first. */
  months: number[];
}

export interface YearSummaryResult {
  year: number;
  months: MonthTotal[];
  /** Categories with spend that year, largest total first (ties keep input order). */
  categories: CategoryYear[];
}

/** Composes monthSummary over the 12 months of `year` ('YYYY'); year total is the sum of the
 * months, so it inherits the same pending/binned exclusions. */
export function yearSummary(
  expenses: ExpenseRow[],
  categories: CategoryRow[],
  year: string,
): YearSummaryResult {
  const months: MonthTotal[] = [];
  const byCategory = new Map<string, number[]>();
  for (let m = 1; m <= 12; m++) {
    const month = `${year}-${String(m).padStart(2, '0')}`;
    const { tiles, categories: rows } = monthSummary(expenses, categories, month);
    for (const c of rows) {
      const arr = byCategory.get(c.id) ?? new Array<number>(12).fill(0);
      arr[m - 1] = c.spent;
      byCategory.set(c.id, arr);
    }
    months.push({ month, spent: tiles.spent, budgeted: tiles.budget });
  }
  const year_ = months.reduce((acc, m) => acc + m.spent, 0);
  const perCategory = [...byCategory].map(([id, ms]) => ({
    id,
    total: ms.reduce((a, b) => a + b, 0),
    months: ms,
  }));
  const withSpend = perCategory.filter((c) => c.total > 0).sort((a, b) => b.total - a.total);
  return { year: year_, months, categories: withSpend };
}

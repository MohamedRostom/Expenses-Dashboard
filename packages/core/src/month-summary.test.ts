import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { monthSummary, type CategoryRow, type ExpenseRow } from './month-summary.js';
import { yearSummary } from './year-summary.js';

const cats: CategoryRow[] = [
  { id: 'food', budgetMinor: 10_000 },
  { id: 'misc', budgetMinor: null },
];

function exp(
  partial: Partial<ExpenseRow> & Pick<ExpenseRow, 'categoryId' | 'expenseDate'>,
): ExpenseRow {
  return {
    amountDefault: 1_000,
    deletedAt: null,
    ...partial,
  };
}

describe('monthSummary', () => {
  it('excludes binned (deleted) rows from totals', () => {
    const rows = [
      exp({ categoryId: 'food', expenseDate: '2026-09-01', amountDefault: 1_000 }),
      exp({
        categoryId: 'food',
        expenseDate: '2026-09-02',
        amountDefault: 5_000,
        deletedAt: '2026-09-03T00:00:00Z',
      }),
    ];
    const result = monthSummary(rows, cats, '2026-09');
    expect(result.tiles.spent).toBe(1_000);
  });

  it('excludes pending rows (amountDefault null) from totals', () => {
    const rows = [
      exp({ categoryId: 'food', expenseDate: '2026-09-01', amountDefault: 1_000 }),
      exp({ categoryId: 'food', expenseDate: '2026-09-02', amountDefault: null }),
    ];
    const result = monthSummary(rows, cats, '2026-09');
    expect(result.tiles.spent).toBe(1_000);
    expect(result.pendingCount).toBe(1);
  });

  it('remaining may be negative when spend exceeds budget', () => {
    const rows = [exp({ categoryId: 'food', expenseDate: '2026-09-01', amountDefault: 15_000 })];
    const result = monthSummary(rows, cats, '2026-09');
    expect(result.tiles.remaining).toBe(10_000 - 15_000);
    expect(result.tiles.remaining).toBeLessThan(0);
  });

  it('categories without a budget still count in spent, with budget null and no over-budget flag', () => {
    const rows = [exp({ categoryId: 'misc', expenseDate: '2026-09-01', amountDefault: 2_000 })];
    const result = monthSummary(rows, cats, '2026-09');
    expect(result.tiles.spent).toBe(2_000);
    const miscEntry = result.categories.find((c) => c.id === 'misc');
    expect(miscEntry?.budget).toBeNull();
    expect(miscEntry?.overBudget).toBe(false);
  });

  it('ignores rows outside the requested month', () => {
    const rows = [exp({ categoryId: 'food', expenseDate: '2026-08-15', amountDefault: 1_000 })];
    const result = monthSummary(rows, cats, '2026-09');
    expect(result.tiles.spent).toBe(0);
  });
});

describe('yearSummary', () => {
  it('year total equals the sum of its months', () => {
    const rows: ExpenseRow[] = [
      exp({ categoryId: 'food', expenseDate: '2026-01-05', amountDefault: 1_000 }),
      exp({ categoryId: 'food', expenseDate: '2026-02-05', amountDefault: 2_000 }),
      exp({ categoryId: 'food', expenseDate: '2026-03-05', amountDefault: 3_000 }),
      // pending and binned rows must not leak into the year total either
      exp({ categoryId: 'food', expenseDate: '2026-04-05', amountDefault: null }),
      exp({
        categoryId: 'food',
        expenseDate: '2026-05-05',
        amountDefault: 9_000,
        deletedAt: '2026-05-06T00:00:00Z',
      }),
    ];
    const result = yearSummary(rows, cats, '2026');
    const summedMonths = result.months.reduce((acc, m) => acc + m.spent, 0);
    expect(result.year).toBe(summedMonths);
    expect(result.year).toBe(6_000);
  });
});

describe('yearSummary categories', () => {
  it("returns each category's twelve monthly amounts and total", () => {
    const rows = [
      exp({ categoryId: 'food', expenseDate: '2026-01-05', amountDefault: 1_000 }),
      exp({ categoryId: 'food', expenseDate: '2026-03-09', amountDefault: 2_500 }),
      exp({ categoryId: 'misc', expenseDate: '2026-01-20', amountDefault: 400 }),
      exp({ categoryId: 'misc', expenseDate: '2026-03-02', amountDefault: 600 }),
    ];
    const { categories } = yearSummary(rows, cats, '2026');
    expect(categories).toEqual([
      { id: 'food', total: 3_500, months: [1_000, 0, 2_500, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      { id: 'misc', total: 1_000, months: [400, 0, 600, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    ]);
  });

  it('leaves out categories with no spend that year', () => {
    const rows = [
      exp({ categoryId: 'food', expenseDate: '2026-01-05' }),
      exp({ categoryId: 'misc', expenseDate: '2025-12-31' }),
    ];
    expect(yearSummary(rows, cats, '2026').categories.map((c) => c.id)).toEqual(['food']);
  });

  it('excludes binned and pending rows, as the month totals do', () => {
    const rows = [
      exp({ categoryId: 'food', expenseDate: '2026-01-05', amountDefault: null }),
      exp({ categoryId: 'misc', expenseDate: '2026-01-05', deletedAt: '2026-01-06T00:00:00Z' }),
    ];
    expect(yearSummary(rows, cats, '2026').categories).toEqual([]);
  });

  it('sorts by total, largest first', () => {
    const rows = [
      exp({ categoryId: 'food', expenseDate: '2026-01-05', amountDefault: 100 }),
      exp({ categoryId: 'misc', expenseDate: '2026-01-05', amountDefault: 900 }),
    ];
    expect(yearSummary(rows, cats, '2026').categories.map((c) => c.id)).toEqual(['misc', 'food']);
  });

  it('keeps input order for equal totals, whichever month spends first', () => {
    const rows = [
      exp({ categoryId: 'misc', expenseDate: '2026-01-05', amountDefault: 500 }),
      exp({ categoryId: 'food', expenseDate: '2026-02-05', amountDefault: 500 }),
    ];
    expect(yearSummary(rows, cats, '2026').categories.map((c) => c.id)).toEqual(['food', 'misc']);
  });

  it("category months plus uncategorised spend equal each month's spent", () => {
    const row = fc.record({
      categoryId: fc.constantFrom<string | null>('food', 'misc', null),
      expenseDate: fc
        .tuple(fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }))
        .map(([m, d]) => `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`),
      amountDefault: fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: null }),
      deletedAt: fc.option(fc.constant('2026-12-01T00:00:00Z'), { nil: null }),
    });
    fc.assert(
      fc.property(fc.array(row, { maxLength: 40 }), (rows) => {
        const { months, categories } = yearSummary(rows, cats, '2026');
        months.forEach((m, i) => {
          const uncategorised = rows
            .filter(
              (r) =>
                r.categoryId === null &&
                r.deletedAt === null &&
                r.amountDefault !== null &&
                r.expenseDate.startsWith(m.month),
            )
            .reduce((acc, r) => acc + (r.amountDefault ?? 0), 0);
          const catSum = categories.reduce((acc, c) => acc + (c.months[i] ?? 0), 0);
          expect(catSum + uncategorised).toBe(m.spent);
        });
      }),
    );
  });
});

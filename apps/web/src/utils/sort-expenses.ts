const ORDERS = ['date-desc', 'date-asc', 'amount-desc', 'amount-asc'] as const;
export type ExpenseOrder = (typeof ORDERS)[number];
export const DEFAULT_ORDER: ExpenseOrder = 'date-desc';
export const ENTRIES_ORDER_KEY = 'desk.entries.order';

const isOrder = (s: string): s is ExpenseOrder => (ORDERS as readonly string[]).includes(s);
export const parseOrder = (stored: string | null | undefined): ExpenseOrder =>
  stored && isOrder(stored) ? stored : DEFAULT_ORDER;

interface Sortable {
  id: string;
  date: string;
  createdAt: string;
  amountDefault: number | null;
}

const desc = (x: string, y: string) => (x < y ? 1 : x > y ? -1 : 0);

// Newest first: date desc, then createdAt desc (the explicit added-order tie-break). Ids are
// time-ordered v7 UUIDs or client-supplied (apps/api/src/services/expenses.ts), so id is only a
// last, stable tie-break.
const byNewest = (a: Sortable, b: Sortable) =>
  desc(a.date, b.date) || desc(a.createdAt, b.createdAt) || desc(a.id, b.id);

/** Ties in both amount orders fall back to newest first. A null amountDefault (rate pending)
 * sorts last in both directions. */
export function sortExpenses<T extends Sortable>(list: readonly T[], order: ExpenseOrder): T[] {
  const out = [...list];
  if (order === 'date-desc') return out.sort(byNewest);
  if (order === 'date-asc') return out.sort((a, b) => byNewest(b, a));
  if (order !== 'amount-desc' && order !== 'amount-asc') {
    // A new ExpenseOrder fails to compile here until it has its own branch.
    const unhandled: never = order;
    throw new Error(`Unhandled expense order: ${String(unhandled)}`);
  }
  const dir = order === 'amount-desc' ? -1 : 1;
  return out.sort((a, b) => {
    if (a.amountDefault === null || b.amountDefault === null) {
      if (a.amountDefault === b.amountDefault) return byNewest(a, b);
      return a.amountDefault === null ? 1 : -1;
    }
    return (a.amountDefault - b.amountDefault) * dir || byNewest(a, b);
  });
}

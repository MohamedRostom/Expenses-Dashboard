export type ExpenseOrder = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc';
export const DEFAULT_ORDER: ExpenseOrder = 'date-desc';
export const ENTRIES_ORDER_KEY = 'desk.entries.order';

const ORDERS: readonly string[] = ['date-desc', 'date-asc', 'amount-desc', 'amount-asc'];
export const parseOrder = (stored: string | null | undefined): ExpenseOrder =>
  stored && ORDERS.includes(stored) ? (stored as ExpenseOrder) : DEFAULT_ORDER;

interface Sortable {
  id: string;
  date: string;
  amountDefault: number | null;
}

// Newest first: date desc, then id desc (ids are compared as strings, in insertion order).
const byNewest = (a: Sortable, b: Sortable) =>
  a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0;

/** Ties in both amount orders fall back to newest first. A null amountDefault (rate pending)
 * sorts last in both directions. */
export function sortExpenses<T extends Sortable>(list: readonly T[], order: ExpenseOrder): T[] {
  const out = [...list];
  if (order === 'date-desc') return out.sort(byNewest);
  if (order === 'date-asc') return out.sort((a, b) => byNewest(b, a));
  const dir = order === 'amount-desc' ? -1 : 1;
  return out.sort((a, b) => {
    if (a.amountDefault === null || b.amountDefault === null) {
      if (a.amountDefault === b.amountDefault) return byNewest(a, b);
      return a.amountDefault === null ? 1 : -1;
    }
    return (a.amountDefault - b.amountDefault) * dir || byNewest(a, b);
  });
}

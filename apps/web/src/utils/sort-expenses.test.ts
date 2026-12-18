import { describe, expect, it } from 'vitest';
import { DEFAULT_ORDER, ENTRIES_ORDER_KEY, parseOrder, sortExpenses } from './sort-expenses';

// createdAt follows the id here, so id and createdAt agree unless a test says otherwise.
const e = (
  id: string,
  date: string,
  amountDefault: number | null,
  createdAt = `2026-12-30T10:00:0${id}Z`,
) => ({
  id,
  date,
  amountDefault,
  createdAt,
});
const list = [
  e('1', '2026-12-15', 500),
  e('3', '2026-12-28', 100),
  e('2', '2026-12-28', 900),
  e('4', '2026-12-01', null),
  e('5', '2026-12-10', 500),
];
const ids = (o: Parameters<typeof sortExpenses>[1]) => sortExpenses(list, o).map((x) => x.id);

describe('sortExpenses', () => {
  it('defaults to date desc, same-date ties by id desc', () => {
    expect(DEFAULT_ORDER).toBe('date-desc');
    expect(ids('date-desc')).toEqual(['3', '2', '1', '5', '4']);
  });
  it('same-date ties go by createdAt desc (added last first), not by id', () => {
    const rows = [
      e('z', '2026-12-28', 1, '2026-12-28T09:00:00Z'),
      e('a', '2026-12-28', 1, '2026-12-28T11:00:00Z'),
    ];
    expect(sortExpenses(rows, 'date-desc').map((x) => x.id)).toEqual(['a', 'z']);
  });
  it('date-asc is the exact reverse', () => {
    expect(ids('date-asc')).toEqual(['3', '2', '1', '5', '4'].reverse());
  });
  it('amount-desc: ties by date desc then id desc, null last', () => {
    expect(ids('amount-desc')).toEqual(['2', '1', '5', '3', '4']);
  });
  it('amount-asc: same tie rule, null still last', () => {
    expect(ids('amount-asc')).toEqual(['3', '1', '5', '2', '4']);
  });
  it('does not mutate the input', () => {
    const before = list.map((x) => x.id);
    sortExpenses(list, 'amount-asc');
    expect(list.map((x) => x.id)).toEqual(before);
  });
});

describe('parseOrder', () => {
  it('accepts known orders', () => {
    expect(parseOrder('amount-asc')).toBe('amount-asc');
  });
  it.each(['date-desc', 'date-asc', 'amount-desc', 'amount-asc'])('round-trips %s', (v) => {
    expect(parseOrder(v)).toBe(v);
  });
  it('rejects a key that is not an order', () => {
    expect(parseOrder('item-desc')).toBe(DEFAULT_ORDER);
  });
  it.each([null, undefined, '', 'nope'])('falls back to default for %s', (v) => {
    expect(parseOrder(v)).toBe(DEFAULT_ORDER);
  });
  it('has one storage key', () => {
    expect(ENTRIES_ORDER_KEY).toBe('desk.entries.order');
  });
});

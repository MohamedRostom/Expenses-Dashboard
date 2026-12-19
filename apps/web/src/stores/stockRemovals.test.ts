import { beforeEach, describe, expect, it } from 'vitest';
import {
  markRemoved,
  reconcile,
  resetStockRemovals,
  restore,
  sent,
  visible,
  isPending,
} from './stockRemovals.js';

const rows = (...ids: string[]) => ids.map((id) => ({ id }));

describe('stockRemovals', () => {
  beforeEach(resetStockRemovals);

  it('hides a pending id and shows it again on restore', () => {
    markRemoved('A');
    expect(isPending('A')).toBe(true);
    expect(visible(rows('A', 'B'))).toEqual(rows('B'));
    restore('A');
    expect(visible(rows('A', 'B'))).toEqual(rows('A', 'B'));
  });

  it('keeps a sent id hidden while a stale board lists it, until a board drops it', () => {
    markRemoved('A');
    sent('A');
    expect(isPending('A')).toBe(false);
    reconcile(rows('A', 'B'));
    expect(visible(rows('A', 'B'))).toEqual(rows('B'));
    reconcile(rows('B'));
    expect(visible(rows('A', 'B'))).toEqual(rows('A', 'B')); // listed again later: shown
  });

  it('restore also clears a sent id', () => {
    markRemoved('A');
    sent('A');
    restore('A');
    expect(visible(rows('A'))).toEqual(rows('A'));
  });

  it('reconcile never touches pending ids', () => {
    markRemoved('A');
    reconcile(rows('B'));
    expect(isPending('A')).toBe(true);
  });
});

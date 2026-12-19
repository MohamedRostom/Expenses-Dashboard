import { beforeEach, describe, expect, it, vi } from 'vitest';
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

  describe('pagehide', () => {
    const hide = () => window.dispatchEvent(new Event('pagehide'));

    it('runs the close of every pending removal', () => {
      const a = vi.fn();
      const b = vi.fn();
      markRemoved('A', a);
      markRemoved('B', b);
      hide();
      expect(a).toHaveBeenCalledTimes(1);
      expect(b).toHaveBeenCalledTimes(1);
    });

    it('does not run it after restore or sent', () => {
      const a = vi.fn();
      const b = vi.fn();
      markRemoved('A', a);
      markRemoved('B', b);
      restore('A');
      sent('B');
      hide();
      expect(a).not.toHaveBeenCalled();
      expect(b).not.toHaveBeenCalled();
    });

    it('resetStockRemovals clears it', () => {
      const a = vi.fn();
      markRemoved('A', a);
      resetStockRemovals();
      hide();
      expect(a).not.toHaveBeenCalled();
    });

    it('survives a close that removes its own entry', () => {
      const a = vi.fn(() => sent('A'));
      const b = vi.fn();
      markRemoved('A', a);
      markRemoved('B', b);
      hide();
      expect(b).toHaveBeenCalledTimes(1);
    });
  });

  it('reconcile never touches pending ids', () => {
    markRemoved('A');
    reconcile(rows('B'));
    expect(isPending('A')).toBe(true);
  });
});

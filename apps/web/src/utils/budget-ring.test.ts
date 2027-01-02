import { describe, expect, it } from 'vitest';
import { budgetShare } from './budget-ring.js';

describe('budgetShare (the ring in designs that show one)', () => {
  it('is the part of the budget spent, full from the budget on', () => {
    expect(budgetShare(1234, 5000)).toBeCloseTo(0.2468);
    expect(budgetShare(0, 5000)).toBe(0);
    expect(budgetShare(5000, 5000)).toBe(1);
    expect(budgetShare(9000, 5000)).toBe(1);
    expect(budgetShare(-100, 5000)).toBe(0);
  });
  it('is nothing without a budget', () => {
    expect(budgetShare(1234, 0)).toBeNull();
  });
});

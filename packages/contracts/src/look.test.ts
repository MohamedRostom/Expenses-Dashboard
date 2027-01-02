import { describe, expect, it } from 'vitest';
import { CORNER_IDS, DESIGN_IDS, SPACING_IDS } from './look.js';

describe('dashboard looks', () => {
  it('lists the sixteen designs, corners and spacing in spec order, defaults first', () => {
    expect(DESIGN_IDS).toEqual([
      'glassy',
      'departures',
      'ledger',
      'focus',
      'mosaic',
      'newspaper',
      'terminal',
      'receipt',
      'poster',
      'instruments',
      'blocks',
      'calendar',
      'transit',
      'blueprint',
      'ticket',
      'chalkboard',
    ]);
    expect(CORNER_IDS).toEqual(['own', 'square', 'round']);
    expect(SPACING_IDS).toEqual(['comfortable', 'compact']);
  });
});

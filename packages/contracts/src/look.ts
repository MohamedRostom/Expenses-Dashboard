/** Dashboard looks (spec 2027-01-01). The CHECKs in packages/db/migrations/0031_looks.sql must
 * list exactly these ids; the first of each list is the default. */
export const DESIGN_IDS = [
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
] as const;
export type DesignId = (typeof DESIGN_IDS)[number];

export const CORNER_IDS = ['own', 'square', 'round'] as const;
export type CornerId = (typeof CORNER_IDS)[number];

export const SPACING_IDS = ['comfortable', 'compact'] as const;
export type SpacingId = (typeof SPACING_IDS)[number];

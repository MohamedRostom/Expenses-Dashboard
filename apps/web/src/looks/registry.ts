/** Dashboard looks (spec 2027-01-01): what each design is, which one is on screen, and how its
 * stylesheet is fetched. */
import { DESIGN_IDS, type DesignId } from '@desk/contracts';
import { readonly, ref } from 'vue';
// `no-inline`: a small stylesheet would otherwise become a data: URL, which the CSP refuses.
import ledger from '@desk/ui/designs/ledger.css?url&no-inline';
import departures from '@desk/ui/designs/departures.css?url&no-inline';
import terminal from '@desk/ui/designs/terminal.css?url&no-inline';
import newspaper from '@desk/ui/designs/newspaper.css?url&no-inline';
import poster from '@desk/ui/designs/poster.css?url&no-inline';
import receipt from '@desk/ui/designs/receipt.css?url&no-inline';
import ticket from '@desk/ui/designs/ticket.css?url&no-inline';
import focus from '@desk/ui/designs/focus.css?url&no-inline';
import instruments from '@desk/ui/designs/instruments.css?url&no-inline';
import mosaic from '@desk/ui/designs/mosaic.css?url&no-inline';
import blocks from '@desk/ui/designs/blocks.css?url&no-inline';
import transit from '@desk/ui/designs/transit.css?url&no-inline';
import blueprint from '@desk/ui/designs/blueprint.css?url&no-inline';
import calendar from '@desk/ui/designs/calendar.css?url&no-inline';
import chalkboard from '@desk/ui/designs/chalkboard.css?url&no-inline';

export interface Design {
  label: string;
  blurb: string;
  /** Always draws dark, whatever the saved theme. */
  dark: boolean;
  /** Glass panels; a design that isn't takes the solid panel path. */
  glass: boolean;
  /** Draws a budget ring (markup, not only CSS). */
  ring: boolean;
  /** What the accent must show against, when the design paints its own panels. */
  surfaces?: { light: string[]; dark: string[] };
  /** Fetches the stylesheet. Absent on Glassy (it has none) and on designs not built yet. */
  load?: (() => Promise<unknown>) | undefined;
}

const sheets = new Map<string, Promise<void>>();

/** Adds the stylesheet once; resolves when it has loaded. A failed one is forgotten and asked again.
 * Not `import('x.css')`: Vite marks a sheet as seen before it loads, so a retry would "succeed"
 * with no stylesheet. */
export function stylesheet(href: string): Promise<void> {
  let sheet = sheets.get(href);
  if (!sheet) {
    sheet = new Promise<void>((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.onload = () => resolve();
      link.onerror = () => {
        link.remove();
        sheets.delete(href);
        reject(new Error(`stylesheet failed: ${href}`));
      };
      document.head.append(link);
    });
    sheets.set(href, sheet);
  }
  return sheet;
}

const design = (label: string, blurb: string, more: Partial<Design> = {}): Design => ({
  label,
  blurb,
  dark: false,
  glass: false,
  ring: false,
  ...more,
});

export const DESIGNS: Record<DesignId, Design> = {
  glassy: design('Glassy', 'Frosted panels over a warm ground.', { glass: true }),
  departures: design('Departures', 'A departure board: dark cells and split figures.', {
    dark: true,
    load: () => stylesheet(departures),
    // departures.css's sheet and row cell.
    surfaces: { light: ['#0c0f12', '#171c21'], dark: ['#0c0f12', '#171c21'] },
  }),
  ledger: design('Ledger', 'One ruled sheet with the most rows on a screen.', {
    load: () => stylesheet(ledger),
    // ledger.css's sheet and stripe.
    surfaces: { light: ['#ffffff', '#eef4f0'], dark: ['#101417', '#151c18'] },
  }),
  focus: design('Focus', 'What is left this month, in a ring, before anything else.', {
    glass: true,
    ring: true,
    load: () => stylesheet(focus),
  }),
  mosaic: design('Mosaic', 'Tiles of different sizes, the biggest for what matters.', {
    load: () => stylesheet(mosaic),
    // mosaic.css's plain panel and tile colours.
    surfaces: {
      light: ['#ffffff', '#cfe6ff', '#e8e2fd', '#fbddf2', '#e8f1c2', '#d3f0de', '#c9eef0'],
      dark: ['#17181c', '#09182f', '#190f39', '#290a26', '#141a05', '#041d15', '#031f22'],
    },
  }),
  newspaper: design('Newspaper', 'Columns, rules and headlines.', {
    load: () => stylesheet(newspaper),
    surfaces: { light: ['#f2f2ef'], dark: ['#17181a'] },
  }),
  terminal: design('Terminal', 'Green figures on black, in a fixed-width face.', {
    dark: true,
    load: () => stylesheet(terminal),
    // terminal.css's sheet.
    surfaces: { light: ['#08100b'], dark: ['#08100b'] },
  }),
  receipt: design('Receipt', 'A till roll: entries first, totals underneath.', {
    load: () => stylesheet(receipt),
    // receipt.css's paper.
    surfaces: { light: ['#ffffff'], dark: ['#17181a'] },
  }),
  poster: design('Poster', 'Very large figures on flat colour.', {
    load: () => stylesheet(poster),
    surfaces: { light: ['#ffffff'], dark: ['#141518'] },
  }),
  instruments: design('Instruments', 'Dials and gauges for the month and its budgets.', {
    ring: true,
    load: () => stylesheet(instruments),
    // instruments.css's recessed screen, dial face and plate.
    surfaces: {
      light: ['#fafbfb', '#ffffff', '#f0f2f3'],
      dark: ['#101316', '#15191d', '#0d0f11'],
    },
  }),
  blocks: design('Blocks', 'Solid blocks with heavy outlines.', {
    load: () => stylesheet(blocks),
    // blocks.css's plain panel and tile colours.
    surfaces: {
      light: ['#ffffff', '#e4f57a', '#bdf0ce', '#d3e6ff', '#ffdbee', '#e8e2fd'],
      dark: ['#141416', '#171c04', '#071c11', '#09182f', '#290a26', '#190f39'],
    },
  }),
  calendar: design('Calendar', 'The month as a grid of days, deeper where more was spent.', {
    load: () => stylesheet(calendar),
    // calendar.css's paper.
    surfaces: { light: ['#ffffff'], dark: ['#1a1c20'] },
  }),
  transit: design('Transit map', 'Entries as stops on a line, budgets ending at a terminus.', {
    load: () => stylesheet(transit),
    // transit.css's sheet.
    surfaces: { light: ['#ffffff'], dark: ['#111214'] },
  }),
  blueprint: design('Blueprint', 'White hairlines on a blue drawing grid.', {
    dark: true,
    load: () => stylesheet(blueprint),
    // blueprint.css's paper.
    surfaces: { light: ['#05184a'], dark: ['#05184a'] },
  }),
  ticket: design('Ticket', 'Boarding-pass cards with perforated edges.', {
    load: () => stylesheet(ticket),
    // ticket.css's paper.
    surfaces: { light: ['#ffffff'], dark: ['#17181a'] },
  }),
  chalkboard: design('Chalkboard', 'Chalk strokes on green slate.', {
    dark: true,
    load: () => stylesheet(chalkboard),
    // chalkboard.css's slate.
    surfaces: { light: ['#0f1f18'], dark: ['#0f1f18'] },
  }),
};

/** The designs a person can pick: Glassy and those with a stylesheet. */
export const availableDesigns = (): DesignId[] =>
  DESIGN_IDS.filter((id) => id === 'glassy' || DESIGNS[id].load);

const current = ref<DesignId>('glassy');
/** The design on screen, set together with `data-design` (boot.ts). */
export const effectiveDesign = readonly(current);
export function showDesign(id: DesignId): void {
  if (id === 'glassy') document.documentElement.removeAttribute('data-design');
  else document.documentElement.setAttribute('data-design', id);
  current.value = id;
}

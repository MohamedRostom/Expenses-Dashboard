<!--
Class names a design may use (stable; renaming one means updating every design that names it):

Month      main.desk-month-view > .desk-month-view-hello, .desk-widget-strip,
           .desk-month-view-figures
             .desk-month-view-bento > .desk-tile--primary, .desk-month-view-stats > .desk-tile (x4)
             .desk-month-view-pending, .desk-empty-state
             .desk-month-view-columns > .desk-panel-entries[data-panel='entries'],
               .desk-month-view-side > [data-panel='chart'], [data-testid='forecast-tile'],
                                       [data-panel='categories']
Tile       .desk-tile-block (--primary, --filled, --critical): .desk-tile-value, .desk-tile-label,
           .desk-forecast-basis, .desk-tile-status, .desk-tile-action
Panel      .desk-panel-frame > .desk-panel-frame-flap.surface > .desk-panel-frame-heading
           bodies: .desk-entries-tools, .desk-month-view-pad, .desk-month-view-bars
Entries    .desk-entries-table tr: .desk-entries-converted, .desk-entries-rate-row,
           .desk-entries-pending, .desk-entries-rejected
Bars       .desk-category-bars > .desk-category-bars-row, svg.desk-category-bars-svg
Widgets    .desk-widget-frame.surface
Controls   .desk-btn, .desk-tab.selected, .desk-key-hint
Shell      .desk-topbar, .desk-sidebar, .desk-bottom-bar
-->

# Designs

One stylesheet per design, every rule starting `:root[data-design='<id>']`. `ledger.css` is the
worked example. To add one: write `<id>.css`, then in `apps/web/src/looks/registry.ts` import it
with `?url&no-inline`, give its entry `load` and, if it paints its own panels, `surfaces`.
`designs.test.ts` holds the selector and the person's own choices; `surfaces.test.ts` holds the six
preset accents at 3:1; the audit holds the rest.

## The cascade

- Order against component CSS is not fixed: after a reload the sheet is ahead of the lazy route CSS,
  picked live it is behind. Win on specificity, never on order. A component rule is usually
  (0,2,0) or (0,3,0) with its scope attribute; `.desk-month-view` in front of your selector is enough
  for most.
- `tokens.css`'s dark blocks are (0,2,0), so a colour token needs `:root[data-design='<id>']:root`.
  Use `light-dark()` there: `color-scheme` follows the theme.
- A token the person can choose needs its guard (`:not([data-corners])`, `-accent`, `-font`,
  `-spacing`). Hard-coded values ignore their choice: write `var(--radius-xl)`, and
  `var(--panel-pad, var(--space-4))` for padding.
- A design that is not glass takes `data-panels="solid"`, whose `.surface` rule is (0,3,0).
- Flattening a panel: `overflow: visible` on `.desk-panel-frame-flap`, or the row lamps are clipped.
- Laying Month out again: `display: contents` on `-bento`, `-stats`, `-columns` and `-side` makes
  every block an item of `-figures`. Move with `order` or a column, and only past things that take
  no focus. The chart, forecast and pending line are not always there, so avoid named areas.
- A phone cannot afford much edge: every pixel of margin comes out of the entries' names.

## The audit

`tests/e2e/tests/looks.spec.ts` runs `fixtures/look-audit.ts` over every screen, a dialog and a
menu, both themes, 360 and 1280, then corners, spacing and axe. One design takes 70 to 90 s.

The compose `web` service has the code baked in, so serve the web app from the working tree
instead: the rest from compose, and the dev server on 5173 beside the compose API.

```bash
docker compose -f infra/docker-compose.yml up -d --build --wait postgres mailpit mocks api web-preview
pnpm --filter @desk/web dev
LOOK=<id> LOOK_SHOTS=<dir> pnpm test:e2e --project=ci looks --workers=2
```

It also holds every design to a long sum in letters ("-EGP 100,270.64") and to forced colours.
The design is found by its `.css` file. Read the screenshots too: the audit knows nothing about
ugly. The offline test needs the built app (`web-preview`, 4173, or `E2E_PREVIEW_URL`); rebuild it
after a change.

What the findings hold a design to, beside the default look:

- Controls may be no smaller than the default look's where those are under 44 px.
- `graphic`: a bar fill needs 3:1 against what is round its track, and a field or button that paints
  an edge or a fill needs 3:1 against the surface, or to be no fainter than the default look's.
- `hidden`: every word, field value, placeholder, control and graphic (`svg`, `img`, and classes
  with `-bar`, `-fill`, `-track`, `-tick`, `-dial`, `-lamp`) stays, and no new scrolling box appears.

`KNOWN_GLASSY` in the spec is what the default look itself fails today; it never covers a design.

# Year view line chart: design

Date: 2026-12-17. Owner: Rostom. Status: awaiting the owner's approval.

## Intent

The year view's "Month by month" panel shows twelve bars of total spend. Rostom wants a second way to read the same year: a line chart that shows how his biggest categories move from month to month next to his overall spending, with several categories visible at once, each drawn in that category's own colour. The bars stay; a switch in the panel picks between them and the lines.

## Goals

- A `Bars | Line` switch in the Month by month panel, remembered in the browser.
- In line view, a line for the total and one line for each of the year's top five categories that is switched on, each in its category colour.
- A row of chips under the chart, one for Total and one for each top category. Each chip shows the line's colour dot and its name, and switches that line on or off.
- Clicking or activating a month opens it, as a bar does today.
- A month over budget is marked on the total line in Cancel Red with its own marker shape.
- The table under the chart carries the numbers of every visible line.

## Non-goals

There is no chart library, and no zooming, panning or hover tooltips. Per-category budget lines are out, as are year-on-year comparison and any category beyond the top five. The bars view doesn't change, apart from now living behind the switch.

## Anti-goals

The change fails, even if it works, in any of these cases:
- a line that can only be told apart by its colour;
- Cancel Red or Delay Amber used to mean anything other than status;
- a chart at 360 px wide that can't be read;
- future months of the current year drawn as zero spend, so every line falls off a cliff in the last months.

## Constraints

- **Charts:** hand-written SVG, with no new dependency (CLAUDE.md, DESIGN.md).
- **Colour carries nothing alone:** every line also has a name on its chip and a column in the table, and over-budget months also get a shape.
- **Status colours** stay off every series (the Status Is Not a Series Rule). Seeded category colours already avoid the status band; a user can still choose any colour for a category (see Builder's calls).
- **A new user-facing feature** goes behind a flag until it is announced (constitution 1.1.1).
- **Money** stays integer minor units in the user's default currency.
- **Ownership:** every route must prove user A never sees user B's data. `/summary/year` is already in the ownership matrix; the new field must be covered by it.
- **Design tools** for UI work, as CLAUDE.md lists them:
  - the redesign-existing-projects audit before building;
  - impeccable and design-taste-frontend while building;
  - `impeccable@4.1.0 detect` at 360 and 1280 after;
  - impeccable-finish-reviewer before the commit.

## Approaches

**A. Widen the year summary response and add a line chart component (chosen by Rostom).** `/summary/year` also returns each category's monthly spend. A new `YearLines.vue` beside `YearBars.vue` in `packages/ui/src/charts` draws the lines, and `YearView.vue` hosts the switch. The core already computes each category's spend per month while building the year summary and discards it, so the API change needs no new query.

**B. One component with a bars mode and a line mode.** Rejected. The two views share little: the bars are twelve separate buttons with an SVG each, while a line chart needs one shared drawing. One component would make both harder to change.

**C. Fetch each category's history from `/summary/category/:id`.** Rejected. That endpoint counts back from today instead of covering a calendar year, takes one request per category, and the app can't know the top five without fetching all of them.

## Decided by Rostom

- The line view shows several categories at once, each in its category colour, plus a line for overall spend.
- Approach A.
- Through the approval of approach A:
  - the colour exception is recorded in DESIGN.md, CLAUDE.md and ADR-0008;
  - the feature ships behind a flag named `charts.year_lines`.

## Data

`YearSummary` (`packages/contracts/src/expenses.ts`) gains a `categories` array:

```ts
categories: Array<{
  id: string;
  name: string;
  colour: string;   // the category's stored colour, '#rrggbb'
  total: number;    // the year's spend in minor units
  months: number[]; // 12 amounts in minor units, January first
}>;
```

The array holds every category with spend in that year: those whose total is above zero. It is sorted by `total` (largest first), then by name. The field is additive, so a client that doesn't know it ignores it. In `packages/core/src/year-summary.ts`, `yearSummary` keeps each month's `categories` from `monthSummary` instead of discarding them, so the same binned and pending exclusions apply. The route adds each category's `name` and `colour` from the category rows it already loads. Regenerate `packages/contracts/openapi.json`.

## The line view

**Switch.** The switch is the existing `Tabs` pill with two tabs, `Bars` and `Line`, at the top of the Month by month panel. It appears only when `charts.year_lines` is on; with the flag off the panel shows bars exactly as today.

**Chips.** Under the chart sits a row of toggle buttons (`aria-pressed`), which wraps at narrow widths:
- one chip for Total;
- one for each of the top five categories (the first five entries of `categories` for the year shown).

**Default lines.** On the first visit, Total and the top three categories are on.

**Remembering the choice.** The browser keeps the chart choice and the set of lines switched on, under keys named like `desk.entries.order`:
- `desk.year.chart`: `'bars'` or `'line'`;
- `desk.year.lines`: a JSON array of `'total'` and category ids.

A stored id that isn't in the shown year's top five is ignored. If nothing stored remains visible, the defaults apply.

**Drawing.** The chart is one SVG the same height as the bars (10 rem), with twelve month columns across its full width:
- Each line joins its twelve monthly points with straight segments: curves would suggest values between months.
- The vertical scale runs from zero to the largest value among the visible lines, rounded up to a round number. It rescales when lines are switched on or off.
- Three light gridlines (zero, half, top) are labelled with the same compact figures the bars use (`1.2K`).
- The Total line is drawn in the foreground ink, thicker than the others and on top, so it never shares a category's colour.
- Each category line is drawn in its stored colour.

**The current year.** Lines stop at the current month, taken from the app's clock (frozen in e2e). Future months get no point, rather than a zero. Past months with no spend are real zeros and are drawn.

**Over budget.** On the Total line, a month whose spend is above its budget (budget above zero) gets a larger Cancel Red diamond instead of the usual dot, and its accessible label says "over budget". Category lines carry no status.

**Opening a month.** As in `YearBars`, the chart area is a grid of twelve transparent buttons, one per month column, laid over the SVG. Clicking one emits `select(month)`, which `YearView` already handles. Each button's label names the month and every visible line's value, for example "March 2026: Total £1,234.00, Groceries £210.00, Rent £950.00".

**Table.** In line view the table has these columns:
- Month;
- Total;
- Budgeted;
- one column per visible category, headed with its name.

In bars view the table stays as it is today.

## Flag

Add flag `charts.year_lines` in migration `0020`, written by hand like 0012 to 0019, with `default_on = false` in every environment. CI's e2e switches it off globally and on per test, as it does for the other feature flags. The visual job switches it on so the line view gets baselines.

## Documents to update

- **DESIGN.md:**
  - Amend the chart rules (the "single hue" wording in the components section and in the as-built table): the year line chart draws each category in its own colour, by the owner's decision of 2026-12-17; status colours still never form a series.
  - Add a "Year Lines (chart)" component section beside "Category Bars (chart)".
- **CLAUDE.md:** amend the design-system sentence on charts the same way.
- **ADR-0008:** add a dated amendment note recording the exception.
- **CHANGELOG.md:** add one line.
- **Catalogue:** add a `YearLines.story.ts` beside the other chart stories.

## Tests, each written to fail first

- **Core:**
  - `yearSummary` returns each category's twelve months;
  - each month's category amounts, plus uncategorised spend, add up to that month's total;
  - binned and pending rows stay out;
  - the sort order (largest total first, ties broken by name);
  - the sums property-based with fast-check, as the other money code is.
- **API:** the new field's shape and order; user B's categories never appear in user A's year (the ownership matrix); categories with no spend that year are left out.
- **UI (`YearLines`):**
  - point positions against the scale, and rescaling when a line is switched off;
  - the current year stopping at the current month;
  - the over-budget diamond and its label;
  - chips toggling with `aria-pressed`;
  - each month button's label;
  - the table's columns following the visible lines.
- **Web (`YearView`):**
  - the switch hidden with the flag off and shown with it on;
  - both choices remembered across a reload;
  - stored ids outside the top five ignored.
- **e2e `ci`:**
  - switch to Line, turn a category off and on, and open a month from the line view;
  - axe on the line view;
  - remembering the choice across a reload.
- **Visual:** the line view in light and dark at 360 and 1280, rendered through the `update-snapshots` workflow.

## Builder's calls (made in the design, for Rostom to check)

- Top five categories, judged by the shown year's total.
- On the first visit, Total plus the top three are on.
- Total is a chip like the others, so it can be switched off to give the category lines the full height of the chart.
- At least one line always stays on. The chip of the last visible line can't be switched off; it is `aria-disabled` and says why.
- The Total line is drawn in ink rather than the accent, because a category's colour can be the accent green.
- A category coloured red or hard to see is still drawn in its own colour, since the user chose it. Its chip and its table column carry its identity, and status keeps its diamond shape.
- Two categories with the same colour stay apart by their chips and the table.
- Expenses with no category count toward Total only.
- Straight segments, not curves.
- Lines stop at the current month in the current year.

## Left to the builder

- How the scale's top is rounded.
- Point and stroke sizes.
- The chips' exact look, within the pill controls DESIGN.md defines.
- Whether `YearLines` shares small helpers with `YearBars` (`monthLabel`, the compact formatter) through a shared module, or keeps its own.
- The order of the work, within test-first.

## Where the work happens

The work happens on branch `feature/009-year-line-chart`, in worktree `Expenses-Dashboard-year-lines`, from `origin/main` at `daf21da`. Spec number 009 follows 008, the stock charts work on a local branch.

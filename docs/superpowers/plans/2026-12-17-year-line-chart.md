# Year View Line Chart Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `Bars | Line` switch to the year view's "Month by month" panel, where Line draws Total and the year's top five categories, each in its own colour, with chips to switch lines on and off.

**Architecture:**
- `yearSummary` (core) keeps each category's monthly spend.
- `/summary/year` returns it as `categories` with names and colours.
- A new `YearLines.vue` chart in `@desk/ui` draws the lines.
- `YearView.vue` hosts the switch behind flag `charts.year_lines`, and remembers the choice in `localStorage` through small pure helpers.

**Tech Stack:** TypeScript, Vue 3, Hono, Drizzle, Zod, Vitest (+ fast-check), Testcontainers Postgres, Playwright + axe.

**Spec:** `docs/superpowers/specs/2026-12-17-year-line-chart-design.md` (approved 2026-12-17).

## Global Constraints

- **Charts:** hand-written SVG; no new dependency.
- **Money:** integer minor units in the user's default currency; never floats in data.
- **Status colours:** Cancel Red and Delay Amber never form a series. Over budget is a Cancel Red diamond on the Total line only.
- **Colour is never the only cue:** every line has a named chip and a table column.
- **The Total line:** foreground ink, thicker than category lines, drawn on top.
- **The flag:** `charts.year_lines`, `default_on = false`. With it off, the panel is exactly today's bars.
- **Storage keys:**
  - `desk.year.chart`: `'bars'` or `'line'`;
  - `desk.year.lines`: a JSON array of `'total'` and category ids.
- **Lines:**
  - top five categories by the shown year's total;
  - first visit: Total plus the top three;
  - the last visible line can't be switched off (`aria-disabled`);
  - straight segments;
  - in the current year, no point after the current month.
- **Process:** test-first, so every test is seen failing before its code is written.
- **Commits:** Conventional Commits with no Claude attribution lines. Never push, open a PR or merge without Rostom's explicit request.
- **Design tools:** each UI commit carries a "Design tools" section, as CLAUDE.md requires.

## Review Focus

1. **All spend uncategorised** (`categories: []`, total > 0): the line view shows the Total chip only and draws Total. *Test in Task 4.*
2. **Every visible value zero** (a year with no spend in the visible lines): the scale stays at least 1, and no point has `NaN` coordinates. *Test in Task 4.*
3. **A year entirely after the current month** (browsing next year): no points drawn, and every month's label reads "no data yet". A past year shows all twelve points. *Test in Task 4.*
4. **Corrupt or stale `desk.year.lines`** (bad JSON, or ids from another year's top five): the defaults apply. A partly valid list keeps its valid ids. *Test in Task 5.*
5. **A long category name at 360:** the chip truncates visually, but its accessible name is the full name. *Test in Task 4.*

---

### Task 1: Core: per-category months in `yearSummary`

**Files:**
- Modify: `packages/core/src/year-summary.ts`
- Test: `packages/core/src/month-summary.test.ts` (holds the existing `yearSummary` tests)

**Interfaces:**
- Produces: `export interface CategoryYear { id: string; total: number; months: number[] }`, plus `YearSummaryResult.categories: CategoryYear[]`.
  - `months` has length 12, January first.
  - Only categories with `total > 0` are included.
  - Order is by `total` descending; ties keep input order. The route breaks ties by name.

- [ ] **Step 1: Write failing tests** in a new `describe('yearSummary categories')`:
  - `it('returns each category's twelve monthly amounts and total')`: two categories with spend in Jan and Mar. Assert the exact `months` arrays and `total`.
  - `it('leaves out categories with no spend that year')`.
  - `it('excludes binned and pending rows, as the month totals do')`.
  - `it('sorts by total, largest first')`.
  - `it('category months plus uncategorised spend equal each month's spent')`: a fast-check property over random expenses, where for every month `sum(categories[i].months[m]) + uncategorised(m) === months[m].spent`.
- [ ] **Step 2: Run, expect FAIL** (`categories` is undefined): `pnpm --filter @desk/core test -- month-summary`
- [ ] **Step 3: Implement.** In the existing 12-month loop, accumulate `monthSummary(...).categories` into a `Map<id, number[12]>`, then filter by `total > 0` and sort.
- [ ] **Step 4: Run, expect PASS**, then run `pnpm --filter @desk/core test` (all of core; coverage ≥ 85 %).
- [ ] **Step 5: Commit** `feat(core): yearSummary keeps each category's monthly spend (spec 009)`

### Task 2: Contract and `/summary/year` route

**Files:**
- Modify: `packages/contracts/src/expenses.ts:122-133` (`YearSummary`)
- Modify: `apps/api/src/routes/summary.ts:73-106`
- Regenerate: `packages/contracts/openapi.json`
- Test: `apps/api/test/summary.test.ts` and `apps/api/test/ownership.test.ts`
- Modify: every web test or fixture that builds a `YearSummaryT` (found by `pnpm typecheck`)

**Interfaces:**
- Consumes: `YearSummaryResult.categories` (Task 1).
- Produces: `YearSummaryT['categories']: { id: string; name: string; colour: string; total: number; months: number[] }[]`.
  - Zod: `z.array(z.number().int()).length(12)` for `months`, and `z.number().int()` for `total`.
  - Order: `total` descending, then `name.localeCompare` ascending.

- [ ] **Step 1: Write failing tests** in `summary.test.ts`:
  - `it('GET /summary/year returns each category with spend, its name, colour and twelve months')`;
  - `it('GET /summary/year orders categories by total, then by name')`: two categories with equal totals;
  - `it('GET /summary/year leaves out categories with no spend that year')`.

  In `ownership.test.ts`, alongside the existing summary cases: user B's category with spend never appears in user A's `/summary/year` `categories`.
- [ ] **Step 2: Run, expect FAIL:** `cd apps/api && npx vitest run test/summary.test.ts test/ownership.test.ts` (needs Docker running).
- [ ] **Step 3: Implement** the contract field. In the route, build `categories` from `result.categories` by joining the already-loaded `categoryRows` by id for `name` and `colour`, then apply the tie-break sort.
- [ ] **Step 4: Regenerate and fix types:**
  - `pnpm --filter @desk/contracts generate:openapi`;
  - `pnpm typecheck`;
  - add `categories: []` to every `YearSummaryT` literal the typecheck flags (web tests, `tests/e2e/tests/visual.spec.ts` `summary/year` route mocks).
- [ ] **Step 5: Run, expect PASS:** the two API files, then `pnpm --filter @desk/web test`.
- [ ] **Step 6: Commit** `feat(api): /summary/year returns each category's monthly spend (spec 009)`

### Task 3: Flag `charts.year_lines`

**Files:**
- Create: `packages/db/migrations/0020_year_lines_flag.sql`
- Modify: `packages/db/migrations/meta/_journal.json` (append `{"idx": 20, "version": "7", "when": 1793000000000, "tag": "0020_year_lines_flag", "breakpoints": true}`)
- Modify: the flag key list that `apps/api/test/all-flags.test.ts` reads
- Modify: `.github/workflows/ci.yml` (e2e job: `--global off` beside the `appearance.event_horizon` line, with its comment; visual job: `--global on` beside line 162)
- Modify: `.github/workflows/update-snapshots.yml` (switch it on beside `appearance.event_horizon`)
- Test: `apps/api/test/all-flags.test.ts`

**Interfaces:**
- Produces: flag key `'charts.year_lines'`, read in web as `useFlagsStore().isOn('charts.year_lines')`.

- [ ] **Step 1: Write the failing test:** `it('includes charts.year_lines')`, beside the existing `includes appearance.event_horizon` test.
- [ ] **Step 2: Run, expect FAIL:** `cd apps/api && npx vitest run test/all-flags.test.ts`
- [ ] **Step 3: Implement:**
  - the migration, a single line: `INSERT INTO "flags" ("key", "description", "default_on") VALUES ('charts.year_lines', 'Year view line chart (spec 009)', false) ON CONFLICT ("key") DO NOTHING;`;
  - the journal entry;
  - the key in the list;
  - the workflow lines.
- [ ] **Step 4: Run, expect PASS:** `all-flags.test.ts` and `flags.test.ts`.
- [ ] **Step 5: Commit** `feat(db): charts.year_lines flag, off by default (spec 009)`

### Task 4: `YearLines.vue` chart

**Files:**
- Create: `packages/ui/src/charts/YearLines.vue`, `YearLines.test.ts`, `YearLines.story.ts` (copy the shape of `YearBars.story.ts`)
- Modify: `packages/ui/src/index.ts` (export `YearLines` and its types beside `YearBars`)

**Interfaces:**
- Consumes: the `YearSummaryT['months']` and `categories` shapes (Task 2), passed in by the view.
- Produces:
  ```ts
  export interface YearLineCategory { id: string; name: string; colour: string; months: number[] }
  props: {
    total: { month: string; spent: number; budgeted: number }[]; // 12
    categories: YearLineCategory[];   // already the top five
    visible: string[];                // 'total' | category ids
    currency: string;
    currentMonth: string;             // 'YYYY-MM'; months after it get no point
    formatMoney?: (minor: number) => string;
    formatMonth?: (month: string) => string;
  }
  emits: select: [month: string]; 'update:visible': [ids: string[]]
  ```
  Markup hooks used by the tests and later tasks:
  - `polyline[data-series="<id>"]` for each visible line, with `data-series="total"` for Total;
  - a point `[data-point]` per drawn month;
  - over-budget points carry `[data-over-budget]`;
  - chips are `button[data-chip="<id>"]` with `aria-pressed`;
  - month buttons are `button[data-month="YYYY-MM"]`.

- [ ] **Step 1: Write failing tests**, one `it` each:
  - draws one polyline per visible id, and none for hidden ids;
  - Total's polyline has the thicker stroke class, and is the last in the SVG;
  - category polylines use the category's `colour` as `stroke`;
  - the scale fits the visible lines: switching off the largest line lowers every remaining point's height ratio;
  - all-zero visible lines give finite coordinates (Review Focus 2);
  - with `currentMonth: '2026-03'` and a 2026 year, each line has 3 points; with `'2025-12'`, 0 points; with `'2027-01'`, 12 points (Review Focus 3);
  - a month with `spent > budgeted > 0` has a `[data-over-budget]` point on Total, and its month button's label contains "over budget";
  - month button label for a drawn month: `'Mar 2026: Total £1,234.00, Groceries £210.00'` (with `formatMonth` and `formatMoney` passed). For a future month: `'Dec 2026: no data yet'`;
  - clicking a month button emits `select` with `'2026-03'`;
  - chips: Total plus one per category. Clicking a pressed chip emits `update:visible` without it. The only remaining visible chip is `aria-disabled="true"`, has the `title` `'At least one line stays on'`, and emits nothing;
  - `categories: []` renders only the Total chip and the Total line (Review Focus 1);
  - a 60-character category name: the chip's accessible name is the full name (Review Focus 5);
  - the table has columns Month, Total, Budgeted, then one per visible category, in chip order.
- [ ] **Step 2: Run, expect FAIL:** `pnpm --filter @desk/ui test -- YearLines`
- [ ] **Step 3: Implement**, with these design values. Everything else is the builder's choice within DESIGN.md:
  - a 10 rem chart;
  - a twelve-column overlay of transparent month buttons, as in `YearBars`;
  - a viewBox drawn with `preserveAspectRatio="none"`, with strokes set to `vector-effect="non-scaling-stroke"`;
  - three gridlines (0, half, top) labelled with `YearBars`' compact format;
  - the scale top rounded up to a round number, minimum 1;
  - over budget drawn as a Cancel Red diamond (`--color-critical`).
- [ ] **Step 4: Run, expect PASS:** `pnpm --filter @desk/ui test` (all of ui), `pnpm --filter @desk/ui typecheck`.
- [ ] **Step 5: Design tools:**
  - the `Skill: redesign-existing-projects` audit of the year view before building;
  - `Skill: impeccable` and `Skill: design-taste-frontend` while building;
  - `npx -y impeccable@4.1.0 detect packages/ui/src/charts/YearLines.vue` with zero non-advisory findings, or each one justified.
- [ ] **Step 6: Commit** `feat(ui): YearLines chart, Total and category lines with toggle chips (spec 009)`, with a "Design tools" section.

### Task 5: Year view switch and remembered choice

**Files:**
- Create: `apps/web/src/utils/year-chart.ts`, `apps/web/src/utils/year-chart.test.ts`
- Modify: `apps/web/src/views/YearView.vue`
- Test: `apps/web/src/views/YearView.test.ts`

**Interfaces:**
- Consumes: `YearLines` and its props (Task 4); `YearSummaryT['categories']` (Task 2); the flag key (Task 3).
- Produces, in `year-chart.ts`:
  - `export const YEAR_CHART_KEY = 'desk.year.chart'`;
  - `export const YEAR_LINES_KEY = 'desk.year.lines'`;
  - `export function parseYearChart(raw: string | null): 'bars' | 'line'`, which returns `'bars'` unless `raw` is `'line'`;
  - `export function resolveVisibleLines(raw: string | null, topIds: string[]): string[]`, which keeps the stored `'total'` and the ids found in `topIds`, in stored order, and falls back to `['total', ...topIds.slice(0, 3)]` when nothing valid remains or the JSON is bad.

- [ ] **Step 1: Write failing tests.**

  In `year-chart.test.ts`:
  - `parseYearChart`: `'line'`, `'bars'`, `null`, `'junk'`;
  - `resolveVisibleLines`:
    - `null` gives the defaults;
    - `'not json'` gives the defaults;
    - `'["total","gone"]'` gives `['total']`;
    - `'["gone"]'` gives the defaults;
    - a valid subset is kept (Review Focus 4).

  In `YearView.test.ts`:
  - with the flag off, there is no `Bars | Line` tablist and `YearBars` renders;
  - with it on, the tablist shows `Bars` selected by default;
  - choosing `Line` renders `YearLines` with the top five categories and the default visible set, and writes `desk.year.chart`;
  - a stored `'line'` and a stored lines list are honoured on mount;
  - `update:visible` writes `desk.year.lines`;
  - selecting a month from the line view routes to that month, as the bars test does.
- [ ] **Step 2: Run, expect FAIL:** `pnpm --filter @desk/web test -- year-chart YearView`
- [ ] **Step 3: Implement.**
  - `currentMonth` is a `computed` returning `'YYYY-MM'` from `new Date()`, the same clock `year` defaults from.
  - The `Tabs` (`tabs: [{id:'bars',label:'Bars'},{id:'line',label:'Line'}]`) sits inside the existing `PanelFrame heading="Month by month"`, above the chart.
- [ ] **Step 4: Run, expect PASS:** `pnpm --filter @desk/web test` and `pnpm typecheck`.
- [ ] **Step 5: Design tools:** `npx -y impeccable@4.1.0 detect apps/web/src/views/YearView.vue`, plus a screenshot check at 360 and 1280 with the flag on.
- [ ] **Step 6: Commit** `feat(web): Bars | Line switch on the year view, remembered per browser (spec 009)`, with a "Design tools" section.

### Task 6: e2e, docs, finish review

**Files:**
- Create: `tests/e2e/tests/year-lines.spec.ts`
- Modify: `tests/e2e/tests/visual.spec.ts` (the `year` entry: its `summary/year` mock gains three categories, and shots of the line view in light and dark at 360 and 1280)
- Modify:
  - `DESIGN.md` (the chart rules where they say "single hue", the as-built table row "Charts are hand-written SVG, single hue", and a new "Year Lines (chart)" section after "Category Bars (chart)");
  - `CLAUDE.md` (the design-system sentence "Charts are a small hand-written SVG layer … single hue");
  - `docs/adr/ADR-0008-glassy-v2-identity.md` (a dated amendment note: category lines take category colours, by owner decision of 2026-12-17);
  - `CHANGELOG.md` (one line under Added).

**Interfaces:**
- Consumes:
  - `setUserFlag(email, 'charts.year_lines')` from `tests/e2e/fixtures/event-horizon.ts`;
  - the axe helper in `tests/e2e/fixtures/index.ts`;
  - the markup hooks from Task 4.

- [ ] **Step 1: Write the failing e2e tests:**
  - `test('switching to Line shows Total and the top categories, and a chip toggles a line')`;
  - `test('the line view's month button opens that month')`;
  - `test('the Bars | Line choice and the visible lines survive a reload')`;
  - `test('the line view has no axe violations')`.
- [ ] **Step 2: Run, expect PASS** (Tasks 1 to 5 built it); a test that fails points at a gap to fix in its owning task: start the stack, then `pnpm test:e2e --project=ci tests/year-lines.spec.ts`. Run with no `--` before `--project`: with `--`, the `manual` project overwrites `docs/design/before/`.
- [ ] **Step 3: Update the four documents** and the visual spec entry.
- [ ] **Step 4: Run the whole suite:**
  - `pnpm lint`, `pnpm format:check`, `pnpm typecheck`;
  - `pnpm test:unit`;
  - the API suite with coverage (`cd apps/api && npx vitest run --coverage --maxWorkers=2`, with the stack stopped);
  - `pnpm worker:build`;
  - the OpenAPI is not stale (`git diff --exit-code packages/contracts/openapi.json` after a generate);
  - e2e `ci --workers=2` and `ci-no-notion`.

  All green, coverage ≥ 85 % on `core` and `api`.
- [ ] **Step 5: Run the `impeccable-finish-reviewer` agent** on the line view, and fix what it raises.
- [ ] **Step 6: Commit** `test(e2e): year line chart scenarios; docs: category colours on the year line chart (spec 009)`, with a "Design tools" section.
- [ ] **Step 7: Owner-gated.** The visual baselines for the line view, and the year shots that gain the switch, come from the `update-snapshots` workflow, which needs the branch pushed. Stop here and ask Rostom before pushing.

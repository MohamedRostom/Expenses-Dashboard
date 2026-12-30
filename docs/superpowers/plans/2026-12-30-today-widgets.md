# Widgets on Month and Today Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Today shows every widget a person has; Month shows up to 8 starred ones, each page in its own order.

**Architecture:** One nullable column, `widgets.month_position`, holds both the star and the Month order. `GET /widgets` and `PUT /widgets/order` take a `page`; the web store remembers which page it is on, and `WidgetStrip.vue` gets a `page` prop and picks its actions from it.

**Tech Stack:** Hono, Drizzle, Postgres 16, zod contracts, Vue 3, Pinia, Vitest, Testcontainers, Playwright. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-30-today-widgets-design.md`

## Global Constraints

- Month holds at most 8 widgets. A person holds at most 50 in all; the 50 is shown only once reached.
- Every existing widget starts starred, in its current order.
- No new feature flag. Stars show only where `panels.today` is on; without it Month looks and works as before.
- Month computes no figures for unstarred widgets.
- One widget per kind except Weather (`kind_taken`) stays.
- Copy, exact: `Month is full (8 of 8). Unstar one first.` and `Show on Month`.
- Star button: at least 44px (`--target-min`), `aria-pressed`, state never by colour alone.
- CI only: visual baselines come from the `update-snapshots` workflow, never from this PC. e2e runs with `--workers=2`, as `pnpm test:e2e --project=ci <file>` without `--`.
- Commits: Conventional Commits, no Claude attribution, never stage `.gitignore`. Nothing is pushed.

## Review Focus

1. **Leaving Month for Today while Month's list is still loading:** the late answer must not replace Today's list (Task 4).
2. **Today switched off for someone with an unstarred Sunrise:** they can bring it back from the Add sheet, not hit `kind_taken` (Tasks 2, 5, 6).
3. **Two devices starring the eighth and ninth widget at once:** one wins, the other gets `month_full`, never a 500 (Task 2).
4. **Undo after removing from the middle of Month:** the widget returns to its old place, not the end (Tasks 4, 5).
5. **Opening the installed app offline on either page:** that page's last widgets show (Task 4).

---

### Task 1: Column, migration and limits

**Files:**
- Create: `packages/db/migrations/0026_widgets_month_position.sql`
- Modify: `packages/db/migrations/meta/_journal.json`, `packages/db/src/schema.ts:629`, `packages/core/src/widgets/settings.ts:11`, `packages/core/src/widgets/index.ts`, `packages/core/src/index.ts:64`
- Test: `apps/api/test/widgets-month-migration.test.ts`, `packages/core/src/widgets/settings.test.ts:17`

**Interfaces:**
- Produces: `widgets.monthPosition` (`integer('month_position')`, nullable); `MONTH_WIDGET_LIMIT = 8` and `WIDGET_CAP = 50` from `@desk/core`. `WIDGET_LIMIT` stays exported until Task 4 removes its last use.

- [ ] **Step 1: Write the failing tests**

In `settings.test.ts`: `expect(MONTH_WIDGET_LIMIT).toBe(8)` and `expect(WIDGET_CAP).toBe(50)`.

`widgets-month-migration.test.ts` copies the setup of `stock-list-migration.test.ts` (a temporary folder whose journal stops at idx 25), inserts one user with widgets at positions 0, 2 and 5, then runs the real migrations:

```ts
it('stars every existing widget in its current order', async () => {
  expect(rows.map((r) => [r.position, r.month_position])).toEqual([[0, 0], [2, 2], [5, 5]]);
});
it('lets many widgets be unstarred but refuses two in one Month place', async () => {
  await expect(setMonthPosition([null, null, 5])).resolves.toBeDefined();
  await expect(setMonthPosition([5, null, 5])).rejects.toThrow();
});
```

`setMonthPosition(values)` is a local helper that updates the three rows in one statement.

- [ ] **Step 2: Run them; both fail**

Run in parallel: `pnpm --filter @desk/core exec vitest run src/widgets/settings.test.ts` and `pnpm --filter @desk/api exec vitest run test/widgets-month-migration.test.ts`
Expected: FAIL (missing exports; column `month_position` does not exist).

- [ ] **Step 3: Write the migration, journal entry, schema column and constants**

```sql
ALTER TABLE "widgets" ADD COLUMN "month_position" integer;--> statement-breakpoint
UPDATE "widgets" SET "month_position" = "position";--> statement-breakpoint
-- Hand-written (drizzle can't generate DEFERRABLE), like widgets_user_id_position_unique in 0010.
ALTER TABLE "widgets" ADD CONSTRAINT "widgets_user_id_month_position_unique" UNIQUE ("user_id","month_position") DEFERRABLE INITIALLY DEFERRED;
```

Journal entry: idx 26, `when` 1793600000000, tag `0026_widgets_month_position`, version and breakpoints as idx 25.

- [ ] **Step 4: Run both again, plus `test/migrations.test.ts`**

Expected: PASS.

- [ ] **Step 5: Commit** `feat(db): widgets get a Month position`

---

### Task 2: Contracts and API

**Files:**
- Modify: `packages/contracts/src/widgets.ts`, `packages/contracts/src/errors.ts`, `packages/contracts/scripts/openapi.ts:133`, `packages/contracts/openapi.json` (generated), `apps/api/src/services/widgets.ts`, `apps/api/src/routes/widgets.ts`
- Test: `apps/api/test/widgets-month.test.ts` (new), `apps/api/test/widgets.test.ts`, `apps/api/test/ownership.test.ts`

**Interfaces:**
- Consumes: Task 1's column and constants.
- Produces, in contracts:
  - `WidgetPage = z.enum(['month', 'today'])`, type `WidgetPageT`
  - `starred: z.boolean()` in the widget `base`
  - `starred: z.boolean().optional()` in `WidgetCreate` and `WidgetPatch`
  - `OrderBody = { ids, page: WidgetPage.default('today') }`; `WidgetsQuery = { page: WidgetPage.default('today') }`
  - `HiddenWidget = { id: string, kind: WidgetKind, place?: string }`, type `HiddenWidgetT`; `hidden: z.array(HiddenWidget).optional()` in `WidgetsResponse`
  - error code `month_full`
- Produces, in the service: `list(user, page)`, `reorder(user, ids, page)`, `hidden(user): Promise<HiddenWidgetT[]>`; `create` and `patch` accept `starred`; `WidgetRow` has `starred`; `exportFor` rows have `monthPosition: number | null`.

- [ ] **Step 1: Write the failing tests in `widgets-month.test.ts`**

Use the harness and the `London`/`Paris` places as `widgets.test.ts` does. `n` weather widgets are made with distinct coordinates by direct SQL insert, not through the API.

| Test | Asserts |
|---|---|
| `month returns only starred widgets, in Month order` | ids, `limit` 8 |
| `today returns every widget with starred set` | ids, `starred` values, `limit` 50, no `hidden` key |
| `no page means today` | same body as `?page=today` |
| `an unknown page is 422` | `validation_failed` |
| `month lists unstarred widgets as hidden, without figures` | `hidden` equals `[{ id, kind: 'weather', place: 'Paris' }]` |
| `month works out no figures for unstarred widgets` | the query count for `?page=month` is equal with 1 starred + 0 unstarred spend-pace/fixed-costs kinds and with those kinds unstarred (count as `widgets.test.ts:274` does) |
| `POST starred:false adds to Today only` | absent from month, `starred` false |
| `POST starred:true with 8 starred is 409 month_full` | code, and the message is the exact copy |
| `POST without starred stars while Month has room, then does not` | eighth `starred` true, ninth 201 with `starred` false |
| `the fifty-first widget is 409 limit_reached` | code |
| `PATCH starred:true goes last on Month; repeating it changes nothing` | Month order before and after |
| `PATCH starred:false leaves Today's order alone` | Today ids unchanged |
| `the ninth star is 409 month_full` | code |
| `two stars at once at 7 starred give one 200 and one 409 month_full` | sorted statuses `[200, 409]` from `Promise.all` |
| `PUT order page:month changes Month only` | both lists |
| `PUT order page:month with an unstarred id is 422; a foreign id is 404` | codes |
| `starring and unstarring write widget.starred and widget.unstarred` | audit rows, subject is the widget id |
| `export has monthPosition` | number for starred, null for not |

In `widgets.test.ts`: the empty response's `limit` becomes 50; `the ninth widget answers 409 limit_reached` is deleted (replaced above); the `duplicateOf` limit case expects 201 and `starred` false at 8; the export rows gain `monthPosition`. In `ownership.test.ts` add PATCH `{ starred: true }` and PUT order `{ page: 'month', ids }` with user B's id as user A, both 404.

- [ ] **Step 2: Run; they fail**

Run: `pnpm --filter @desk/api exec vitest run test/widgets-month.test.ts test/widgets.test.ts test/ownership.test.ts`
Expected: FAIL on the new assertions.

- [ ] **Step 3: Implement**

- `create` and any star take `SELECT id FROM users WHERE id = $1 FOR UPDATE` first in their transaction, so both limits hold under concurrent requests. Drop the `ponytail:` comment this makes untrue.
- A new star's position is `max(month_position) + 1`. Unstarring sets null and leaves gaps.
- Check order in `create`: the existing order, then `limit_reached` (50), then `month_full` (only for an explicit `starred: true`).
- `reorder` for `month` compares `ids` with the starred set only.
- `PATCH { starred }` alone must not write a `widget.updated` audit row.
- `listBody` for `month` passes only starred rows to `figuresFor`, and adds `hidden`.

- [ ] **Step 4: Run again, with the other widget suites**

Run: `pnpm --filter @desk/api exec vitest run test/widgets test/ownership.test.ts`
Expected: PASS. Then `pnpm --filter @desk/contracts generate:openapi` and `pnpm typecheck`.

- [ ] **Step 5: Commit** `feat(api): widgets have a page, a star and a Month limit`

---

### Task 3: Star button on the widget frame

**Files:**
- Modify: `apps/web/src/components/widgets/WidgetFrame.vue`
- Test: `apps/web/src/components/widgets/WidgetFrame.test.ts`

**Interfaces:**
- Produces: prop `starred?: boolean` (undefined means no star button), emit `star: [on: boolean]`, `data-testid="widget-star"`.

- [ ] **Step 1: Write the failing tests**

- `no star button when starred is undefined`
- `starred false: a button named "Show on Month" with aria-pressed="false"; clicking emits star [true]`
- `starred true: aria-pressed="true", a filled star; clicking emits star [false]`
- `compact: the star button is there and clicking it does not expand the widget`

- [ ] **Step 2: Run; they fail.** `pnpm --filter @desk/web exec vitest run src/components/widgets/WidgetFrame.test.ts`
- [ ] **Step 3: Implement.** A `<button type="button">` in the header before the `<details>` menu, holding an inline SVG star: outline when off, filled when on. Size from `--target-min`; existing tokens only.
- [ ] **Step 4: Run; PASS.**
- [ ] **Step 5: Commit** `feat(web): a star on each widget`

---

### Task 4: Store, client and offline cache

**Files:**
- Modify: `apps/web/src/stores/widgets.ts`, `apps/web/src/api/widgets.ts`, `apps/web/vite.config.ts:79-94`, `packages/core/src/index.ts` (drop `WIDGET_LIMIT`)
- Create: `apps/web/src/pwa/widgetsCache.ts`
- Test: `apps/web/src/stores/widgets.test.ts`, `apps/web/src/pwa/widgetsCache.test.ts`

**Interfaces:**
- Consumes: Task 2's contracts.
- Produces:
  - client: `getWidgets(page: WidgetPageT)`, `putWidgetsOrder(ids: string[], page: WidgetPageT)`
  - store state: `page: WidgetPageT` (starts `'month'`), `hidden: HiddenWidgetT[]`
  - store actions: `open(page): void`, `warm(page)`, `takeWarm(page)`, `star(id: string, on: boolean): Promise<void>`, `unstar(id: string): Promise<() => Promise<void>>` (resolves to an undo), `showHidden(id: string): Promise<void>`
  - `WIDGETS_CACHE_URL: RegExp` from `widgetsCache.ts`

- [ ] **Step 1: Write the failing tests**

Store:
- `open(page) on a different page clears the list; on the same page keeps it`
- `a late answer for the page just left is ignored` (resolve Month's `getWidgets` after `open('today')`; Today's list stands)
- `takeWarm('today') returns nothing after warm('month')`
- `add and duplicate send starred true on month and false on today`
- `star on today updates that widget at once and puts it back if the save fails`
- `unstar on month removes the widget; undo puts it back at its old index` (ids `[a, b, c]`, unstar b, undo, order saved as `[a, b, c]` with page `month`)
- `showHidden stars the widget and reloads month`
- `reorder sends the current page`

Cache pattern: matches `https://x/widgets`, `/widgets?page=month`, `/widgets?page=today`; does not match `/widgets/types`, `/widgets/refresh`, `/widgets/order`.

- [ ] **Step 2: Run; they fail.** `pnpm --filter @desk/web exec vitest run src/stores/widgets.test.ts src/pwa/widgetsCache.test.ts`
- [ ] **Step 3: Implement**

- `load()` notes `this.page` before the request and drops the answer, the error and the `loading` change if `this.page` has changed since.
- `warm(page)` and the strip call `open(page)` first.
- `widgetsCache.ts` is one exported constant, `/\/widgets(\?page=(month|today))?$/`. `vite.config.ts` imports it for `urlPattern` and sets `maxEntries: 2`.
- Undo is `PATCH { starred: true }` followed by `PUT /widgets/order` with the ids from before the removal.

- [ ] **Step 4: Run; PASS.** Then `pnpm --filter @desk/web build` and check that `apps/web/dist/sw.js` contains `page=(month|today)`.
- [ ] **Step 5: Commit** `feat(web): the widget store knows its page`

---

### Task 5: Strip, Add sheet and both views

**Files:**
- Modify: `apps/web/src/components/widgets/WidgetStrip.vue`, `apps/web/src/components/widgets/AddWidgetSheet.vue`, `apps/web/src/views/MonthView.vue:180,552`, `apps/web/src/views/TodayView.vue:33`
- Test: `WidgetStrip.test.ts`, `AddWidgetSheet.test.ts`, `MonthView.test.ts`, `TodayView.test.ts` beside them

**Interfaces:**
- Consumes: Task 3's `starred`/`star`, Task 4's store.
- Produces: `WidgetStrip` prop `page: WidgetPageT` (required); `AddWidgetSheet` props `hidden: HiddenWidgetT[]` and `show: (id: string) => Promise<void>`.

- [ ] **Step 1: Write the failing tests**

Strip, with `panels.today` on:
- `month: no star buttons; the button reads "Add widget (5 of 8)"`
- `month: Remove takes the star off with no dialog and shows a toast "Removed from Month. It is still on Today." with Undo`
- `today: every widget has a star; the button reads "Add widget"`
- `today at 50: the button reads "Add widget (50 of 50)" and is disabled`
- `today: starring announces "Weather shown on Month"; unstarring announces "Weather removed from Month"` (live region)
- `today: a month_full answer shows "Month is full (8 of 8). Unstar one first." as a toast`
- `today: Remove asks first, then deletes`

Strip, with `panels.today` off:
- `month: Remove asks first, then deletes, as before`

Add sheet:
- `hidden widgets come first, each with its name, its place and a "Show on Month" button`
- `a kind that is only hidden is not offered again and does not read "Already on your dashboard"`
- `choosing one calls show with its id and closes the sheet; a failure is shown in the sheet`
- `a hidden weather widget counts for hasWeather, so Sunrise borrows its place`

Views: `MonthView passes page="month" and warms month`; `TodayView passes page="today"`.

- [ ] **Step 2: Run; they fail.** `pnpm --filter @desk/web exec vitest run src/components/widgets src/views/MonthView.test.ts src/views/TodayView.test.ts`
- [ ] **Step 3: Implement.** Read the flag with `useFlagsStore().isOn('panels.today')`. `ownedKinds` is the listed kinds plus the hidden ones. Today's grid wraps onto as many rows as it needs.
- [ ] **Step 4: Run; PASS.** Then the whole web suite and `pnpm lint && pnpm typecheck`.
- [ ] **Step 5: Commit** `feat(web): Today shows every widget, Month the starred ones`

---

### Task 6: End-to-end and visual

**Files:**
- Create: `tests/e2e/tests/widgets-pages.spec.ts`
- Modify: `tests/e2e/tests/widgets-today.spec.ts`, `tests/e2e/tests/widgets.spec.ts:287,853`, `tests/e2e/tests/visual.spec.ts:588-672,990-1010`

- [ ] **Step 1: Make the existing mocks page-aware.** The globs `**/widgets` don't match `/widgets?page=month`; use `/\/widgets(\?page=\w+)?$/`. Mocked widgets gain `starred`. `widgets-today.spec.ts` asserted one shared order; it now asserts that reordering Today leaves Month alone.

- [ ] **Step 2: Write `widgets-pages.spec.ts`** against the real API, with `panels.today` set per user as `connections.spec.ts` does:

- `add on Today, star it, see it on Month`
- `remove from Month, still on Today; Undo returns it to its place`
- `the ninth star says Month is full` (eight weather widgets made through `page.request`)
- `Today off: an unstarred Sunrise comes back from the Add sheet`
- `keyboard only: star, unstar and reorder on Today; axe finds nothing on both pages`
- `at 360 wide: the star is at least 44 by 44 and the page has no sideways scroll`

- [ ] **Step 3: Rebuild the stack from this branch and run**

Run: `pnpm test:e2e --project=ci widgets --workers=2`
Expected: PASS, including `widgets-perf.spec.ts`.

- [ ] **Step 4: Add a visual screen `widgets-today-many`** (12 widgets, 5 starred) beside `widgets-today`. Don't record baselines here; list the changed screens in the handoff for the `update-snapshots` run.

- [ ] **Step 5: Commit** `test(e2e): widgets on Month and Today`

---

### Task 7: Design pass, documents and full check

**Files:**
- Modify: `CHANGELOG.md`, `CLAUDE.md` (current state), `docs/ROADMAP.md` (feature table), `DESIGN.md` (widget frame: the star), `specs/003-dashboard-widgets/spec.md` (FR-001 and FR-002: "Superseded 2026-12-30 by …"), `specs/003-dashboard-widgets/contracts/api.md:14`, `apps/web/src/views/HelpView.vue` if it describes widgets

- [ ] **Step 1: Design tools.** `redesign-existing-projects` audit before Task 3's UI work, `impeccable` and `design-taste-frontend` while building, then `npx -y impeccable@4.1.0 detect` on the changed files and both routes at 360 and 1280, then the `impeccable-finish-reviewer` agent. Fix or justify each finding.
- [ ] **Step 2: Update the documents above.** Record that Today must be switched on for people to see any of this.
- [ ] **Step 3: Full check, in parallel where independent:** `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, `pnpm test:api`, `pnpm worker:build`, then `pnpm worker:smoke` and `pnpm test:e2e --project=ci --workers=2`. Expected: all pass, `openapi.json` not stale, `core` and `api` coverage at least 85 % lines.
- [ ] **Step 4: Commit** `docs: widgets on Month and Today`. Leave the branch unpushed and say so.

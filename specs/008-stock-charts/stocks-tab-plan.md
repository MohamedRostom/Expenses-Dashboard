# Stocks tab and compact widget: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. In this repo that means CLAUDE.md's routing: the `coordinator` agent turns each task into a brief, the `implementer` agent builds it test-first, the coordinator reviews, and the main session decides.

**Goal:** Move stock reading to a new Stocks tab with one list of companies per person, reduce the month view widget to last-price tiles, and limit every widget kind except weather to one per person.

**Architecture:** A new `stock_list_entries` table holds each person's list (position = add order) and `users.stocks_period` holds the tab's period. The tab reads `GET /stocks/list`, a board of per-listing figures built by the same function the widget figures use, and writes through `POST`/`DELETE`/`PATCH /stocks/list`. Migration 0023 moves today's widget lists into the table, and every query that found "tracked" listings through `widgets.settings->'listings'` reads the table instead. The cap comes from `STOCKS_MAX_LISTINGS` (default 15), parsed in `apps/api/src/env.ts` and reported in the board.

**Tech Stack:** TypeScript, Hono, Drizzle + hand-written SQL migrations, zod contracts, Vue 3 + Pinia + vue-router, Vitest + Testcontainers, Playwright. No new dependency.

**Spec:** [stocks-tab-design.md](./stocks-tab-design.md), approved by Rostom on 2026-12-19 with its builder's calls. It is read together with [spec.md](./spec.md) and [ADR-0012](../../docs/adr/ADR-0012-stock-data-source.md).

**One deviation from the design:** the design names one migration (0022). This plan uses two:
- 0022 creates the table and the column (T049);
- 0023 moves the data and strips the widget settings (T050).

Splitting them keeps every commit coherent, and it means no local database that already applied 0022 misses the data move.

## Global Constraints

- The cap: `STOCKS_MAX_LISTINGS` is optional. Empty or unset means **15**; any other value must be a positive integer, or the app refuses to start, on Node and on Workers alike.
- Gating: `widgets.stocks` and `STOCKS_API_KEY`, no new flag. With either off, the nav item is hidden, `/stocks` redirects to the month view and the list routes answer like `/stocks/search` (404 with the flag off, `503 feature_unavailable` without a key).
- `0021_stocks.sql` is never edited. New migrations are hand-written, and their journal `when` values sit above 1793100000000: `0022_stock_list` uses 1793200000000 and `0023_stock_list_move` uses 1793300000000.
- No EODHD call on a page view: `GET /stocks/list` and `GET /widgets` make zero source calls. The only call is an add's existing `ensureListings` fetch.
- The e2e mock rules: never change the `AAPL.US` or `VOD.LSE` rows. `widgets-stocks-failures.spec.ts` owns every mock control, changes only `VWRL.LSE`, and runs alone as `ci-stocks-failures`.
- Glassy V2 (DESIGN.md): 24 px glass panels, figures in system mono with `tabular-nums`, one accent hue, status never shown by colour alone. Skeleton, empty and error states, with error copy that branches on the error code.
- UI tasks (T051, T052) run the design tools per CLAUDE.md:
  - before: `Skill: redesign-existing-projects`;
  - while building: `Skill: impeccable` and `Skill: design-taste-frontend`;
  - after: `npx -y impeccable@4.1.0 detect` on the files and the route at 360 and 1280;
  - before commit: the `impeccable-finish-reviewer` agent.

  The commit carries a "Design tools" section.
- Error codes are the closed enum in `packages/contracts/src/errors.ts`. After any contract change, run `pnpm --filter @desk/contracts generate:openapi` and commit `openapi.json`.
- The pre-commit hook runs `pnpm -r typecheck` across the monorepo, so every commit must typecheck everywhere. A task that changes a contract updates that contract's consumers in the same commit.
- Commits use Conventional Commits with no Claude attribution, and they stay local. The only push is in T056.

## Review Focus

1. **A widget that still names a listing that has since been purged.** Migration 0023 must skip that id, not abort on the foreign key. T050 seeds one.
2. **A person's data export after the move.** It must still contain their companies and period. T050 asserts it.
3. **The cap lowered below a list that already exists.** The list stays as it is, and adding answers `list_full`. T049 seeds three entries with a cap of 2.
4. **A server with no `STOCKS_API_KEY`.** `/flags` reports `widgets.stocks: false`, so the nav item is hidden and `/stocks` redirects. T049 tests the API side and T051 tests the router.
5. **Five nav items plus Add in the bottom bar at 360 px.** Every target meets `--target-min` and nothing overflows. T053 adds the `stocks` screen to the visual targets check.

---

### Task T049: The list API

**Files:**
- Create: `packages/db/migrations/0022_stock_list.sql`, `apps/api/src/services/stock-list.ts`, `apps/api/test/stock-list.test.ts`
- Modify:
  - `packages/db/migrations/meta/_journal.json`, `packages/db/src/schema.ts`
  - `packages/core/src/widgets/settings.ts`, plus its test
  - `packages/contracts/src/stocks.ts`, `packages/contracts/src/errors.ts`, `packages/contracts/scripts/openapi.ts`, `packages/contracts/openapi.json`
  - `apps/api/src/env.ts`, `apps/api/src/node.ts`, `apps/api/src/worker.ts`, `apps/api/src/app.ts`
  - `apps/api/src/services/widget-figures.ts` (extraction only), `apps/api/src/routes/stocks.ts`, `apps/api/src/routes/misc.ts`
  - `.env.example`, `infra/docker-compose.yml`
  - `.github/workflows/deploy-preview.yml`, `deploy-staging.yml`, `deploy-fly.yml`
- Test: `apps/api/test/stock-list.test.ts`, `apps/api/test/env.test.ts`, `apps/api/test/flags.test.ts`, `apps/api/test/migrations.test.ts`, `packages/core/src/widgets/settings.test.ts`

**Interfaces:**
- Produces:
  - Table `stock_list_entries`, with columns `user_id uuid` (FK users, cascade), `listing_id text` (FK stock_listings, cascade), `position int`, `added_at timestamptz` and primary key `(user_id, listing_id)`. Drizzle name: `stockListEntries`.
  - Column `users.stocks_period text NOT NULL DEFAULT '1M'`, checked against `1W|1M|6M|1Y`. Drizzle name: `stocksPeriod`.
  - `isListingId(id: string): boolean` in core. It is the existing `LISTING_ID` test, exported.
  - Contracts:
    - `StocksBoard` = `{ period: StocksPeriod, cap: int > 0, attribution: 'EODHD', listings: StocksListingFigures[], cause?: 'source_unreachable' | 'source_limit_reached' }`. The cause is declared locally, because importing `WidgetCause` would make `stocks.ts` and `widgets.ts` import each other.
    - `StocksListAdd` = `{ ids: string[] }`, min 1 and max 50. The cap itself is enforced by the server.
    - `StocksListPatch` = `{ period: StocksPeriod }`.
    - Error code `list_full`.
  - From `widget-figures.ts`, exported:
    - `listingFigures(db: Db, ids: string[], now: Date): Promise<StocksListingFiguresT[]>`. It is the body of today's `stocks` builder, in the order of `ids`, and skips ids with no row.
    - `stocksCause(db: Db, now: Date, stocks?: Pick<StocksService,'withinBudget'>): Promise<WidgetCauseT | undefined>`. It is today's `ctx.stocksCause` body, which `ctx` now calls inside `once`.
  - `createStockListService(deps: { db: Db; stocks: StocksService; clock: { now(): Date }; maxListings: number })` provides:
    - `board(user: SessionUser): Promise<StocksBoardT>`
    - `add(user: SessionUser, ids: string[]): Promise<StocksBoardT>`
    - `remove(user: SessionUser, id: string): Promise<void>`
    - `setPeriod(user: SessionUser, period: StocksPeriodT): Promise<void>`
  - `stockListOf(db: Db, userId: string): Promise<{ period: StocksPeriodT; listings: string[] }>`, with `listings` in position order.
  - `AppDeps.stocks` gains `maxListings: number`.
  - Routes: `GET /stocks/list` returns a `StocksBoard`; `POST /stocks/list` takes a `StocksListAdd` and returns a `StocksBoard`; `DELETE /stocks/list/:id` returns 204; `PATCH /stocks/list` takes a `StocksListPatch` and returns 204.

- [ ] **Step 1: Write the failing tests.**
  - `stock-list.test.ts` follows `stocks-service.test.ts`'s Testcontainers and `StocksFake` setup and its app client. Its cases:
    - `GET` with an empty list answers `{ period: '1M', cap: 15, attribution: 'EODHD', listings: [] }`, and the fake's `calls` stay at 0.
    - `POST { ids: ['AAPL.US','VOD.LSE'] }`, after a search for each, answers a board listing both in that order. A second `POST ['AAPL.US']` answers 200 with the list unchanged (an idempotent add).
    - With `maxListings: 2` and three entries inserted directly, `GET` lists all three, and `POST` of a fourth id answers `409 list_full` with `details.cap === 2`. The fake's `calls` don't change, because the cap check runs before `ensureListings`.
    - `POST` with an invalid id answers `422 validation_failed`, and an untracked id with no search answers `422`.
    - `DELETE /stocks/list/AAPL.US` answers 204, and a second `DELETE` answers `404 not_found`.
    - `PATCH { period: '6M' }` answers 204, a later `GET` shows `period: '6M'`, and `PATCH { period: '2Y' }` answers 422.
    - Isolation: user A's `GET` never lists user B's entries. A's `DELETE` of an id on B's list answers 404 and leaves B's list intact. A's `PATCH` leaves B's period at `1M`. Without a session, all four routes answer 401.
    - With the stocks service undefined, all four routes answer `503 feature_unavailable`. With the flag off, they answer 404.
    - Three entries reach `GET` with zero source calls, even after 20 reads.
  - `env.test.ts` checks that:
    - `STOCKS_MAX_LISTINGS` unset or `''` gives 15, and `'7'` gives 7;
    - `'0'`, `'-1'`, `'abc'` and `'1.5'` make the parse throw;
    - `parseWorkersBindings` behaves the same way.
  - `flags.test.ts`: with an app built without `deps.stocks`, `GET /flags` answers `widgets.stocks: false` even when the flag row is on, and with `deps.stocks` it answers `true`.
  - `migrations.test.ts`: after a migration from scratch, `stock_list_entries` exists, and `users.stocks_period` defaults to `'1M'` and rejects `'2Y'`.
  - `settings.test.ts`: `isListingId('AAPL.US')` and `isListingId('VOD.LSE')` are true; `'AAPL'` and `'aapl.us'` are false.

- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `pnpm --filter @desk/api exec vitest run test/stock-list.test.ts test/env.test.ts test/flags.test.ts test/migrations.test.ts`
  Expected: FAIL. The routes are 404, and `STOCKS_MAX_LISTINGS` and the table are unknown.

- [ ] **Step 3: Implement.**
  - **Migration 0022.** Create the table and the column, `IF NOT EXISTS` like 0021, with the check added inside a `DO $$ … EXCEPTION WHEN duplicate_object THEN NULL; END $$` block. Add the journal entry with idx 22 and `when` 1793200000000.
  - **Environment.** In `env.ts`, use `STOCKS_MAX_LISTINGS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().default(15))`. Add it to `WorkersBindings`, `parseWorkersBindings`, `node.ts` and `worker.ts`. On Workers, take the parsed value rather than `positiveInt`, so a bad value refuses to start.
  - **Pipelines.** In the stocks-key step of each deploy workflow, add `STOCKS_MAX_LISTINGS: ${{ vars.STOCKS_MAX_LISTINGS }}` to the step's `env`, and `flyctl secrets set … STOCKS_MAX_LISTINGS="$STOCKS_MAX_LISTINGS"` only when it is non-empty.
  - **Config files.** Compose gets `STOCKS_MAX_LISTINGS: 4`, so e2e can reach the cap with the mock catalogue. `.env.example` lists the variable under the stocks block.
  - **`add` order.** Validate each id with `isListingId` and drop the ones already on the list. If the count plus what's new is above `maxListings`, throw `list_full` (409, `details: { cap }`). Call `stocks.ensureListings(new)`. Then, in one transaction, insert positions `max(position)+1…` in request order with `ON CONFLICT DO NOTHING`, and return `board`.
  - **`remove`** deletes only the caller's row, and answers 404 if no row was deleted.
  - **`board`** is `stockListOf`, then `listingFigures` and `stocksCause`.
  - **Routes.** Mount them in `routes/stocks.ts`, under the existing `/stocks/*` flag gate. `misc.ts` gets a `stocksConfigured: boolean` parameter, and `GET /flags` sets `flags['widgets.stocks'] = false` when that parameter is false.
  - **OpenAPI.** Add the four rows to the OpenAPI route table and regenerate.

  `// ponytail:` two concurrent adds can take the same position, and order then falls back to `added_at`; add a unique `(user_id, position)` constraint if order ever matters more.

- [ ] **Step 4: Run the tests and confirm they pass.**
  Run: the Step 2 command, then `pnpm --filter @desk/core exec vitest run src/widgets/settings.test.ts`, then `pnpm worker:build`.
  Expected: PASS, and the worker builds.

- [ ] **Step 5: Commit** with the message `feat(spec-008): per-person stock list API with STOCKS_MAX_LISTINGS cap`.

### Task T050: Move the lists and switch every reader

**Files:**
- Create: `packages/db/migrations/0023_stock_list_move.sql`, `apps/api/test/stock-list-migration.test.ts`
- Modify:
  - `packages/db/migrations/meta/_journal.json`
  - `apps/api/src/services/stocks.ts` (`dueListings`), `apps/api/src/jobs/widgets-stocks-refresh.ts`, `apps/api/src/jobs/widgets-purge.ts`
  - `apps/api/src/services/widget-figures.ts` (the stocks builder), `apps/api/src/services/widgets.ts`, `apps/api/src/routes/me.ts`
  - `packages/core/src/widgets/settings.ts`, `packages/contracts/src/errors.ts`
- Test: `apps/api/test/stock-list-migration.test.ts`, plus updates to `widgets-stocks.test.ts`, `widgets-stocks-figures.test.ts`, `widgets-stocks-refresh.test.ts`, `stocks-service.test.ts`, `ownership.test.ts`, `me.test.ts` and `packages/core/src/widgets/settings.test.ts`

**Interfaces:**
- Consumes: `stockListEntries`, `stockListOf` and `listingFigures` from T049.
- Produces:
  - Error code `kind_taken` (409).
  - Stocks widget settings are `{}`.
  - The `GET /widgets` stocks figures keep the `StocksFigures` shape for now, with `period` = `users.stocks_period` and each listing's `closes` = its last two at most. T052 drops `period`.
  - The export document gains `stocks: { period, listings: string[] }`.

- [ ] **Step 1: Write the failing tests.**
  - **`stock-list-migration.test.ts`** copies `packages/db/migrations` to a temp folder with the journal cut at idx 21 and runs `runMigrations(url, tempFolder)`. It then seeds:
    - user A, with Stocks widgets at positions 0 and 1. The settings are `{listings:['AAPL.US','GONE.US'], period:'6M'}` and `{listings:['VOD.LSE','AAPL.US'], period:'1Y'}`, where `GONE.US` has no `stock_listings` row.
    - user B, whose widgets hold 17 distinct existing listings.

    After `runMigrations(url)` on the full folder, the assertions are:
    - A's list is `['AAPL.US','VOD.LSE']` at positions 0 and 1, and A's period is `'6M'`.
    - B's list has the first 15 in widget-then-list order.
    - Every Stocks widget's settings are `{}`.
  - **`widgets-stocks-refresh.test.ts`:**
    - The SC-003 users add their three listings through `POST /stocks/list`.
    - A listing that is on someone's list and has `last_used_at` 40 days old survives `widgets.purge`, and its `last_used_at` is bumped by the refresh job.
    - A listing on no list, with the same age, is purged.
    - `dueListings` returns list entries and ignores widget settings.
  - **`widgets-stocks-figures.test.ts`:**
    - The figures follow the person's list order.
    - Each listing carries at most two closes.
    - An empty list reads `empty`.
    - Zero source calls across `GET /widgets`.
  - **`widgets-stocks.test.ts`:**
    - `POST /widgets {kind:'stocks'}` creates `settings: {}` with zero source calls.
    - `{kind:'stocks', settings:{listings:[…]}}` answers 422.
    - A second widget of any kind but weather answers `409 kind_taken`, and a second weather widget succeeds.
    - `duplicateOf` a spend_pace widget answers `kind_taken`, and `duplicateOf` a weather widget succeeds.
    - `duplicateOf` another user's widget answers `404` before `kind_taken`.
    - Existing duplicates inserted directly still list and patch.
  - **`ownership.test.ts`:** the `PATCH /widgets/:id` row's body is `{ settings: {} }`, and `createStocksWidget` adds `AAPL.US` to B's list through the database and creates `{ kind: 'stocks' }`.
  - **`me.test.ts`:** the export holds `stocks.listings` and `stocks.period` for the caller only.

- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `pnpm --filter @desk/api exec vitest run test/stock-list-migration.test.ts test/widgets-stocks.test.ts test/widgets-stocks-figures.test.ts test/widgets-stocks-refresh.test.ts test/ownership.test.ts test/me.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement.** Write `0023_stock_list_move.sql` (journal idx 23, `when` 1793300000000) as follows. The algorithm is fixed here because the tests alone leave its order rules open:

```sql
WITH items AS (
  SELECT w.user_id, e.id AS listing_id, w.position AS wpos, e.ord
  FROM widgets w
  CROSS JOIN LATERAL jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(w.settings->'listings') = 'array' THEN w.settings->'listings' ELSE '[]'::jsonb END
  ) WITH ORDINALITY AS e(id, ord)
  JOIN stock_listings l ON l.id = e.id          -- skips purged ids (Review Focus 1)
  WHERE w.kind = 'stocks'
), firsts AS (
  SELECT DISTINCT ON (user_id, listing_id) user_id, listing_id, wpos, ord
  FROM items ORDER BY user_id, listing_id, wpos, ord
), ranked AS (
  SELECT user_id, listing_id, row_number() OVER (PARTITION BY user_id ORDER BY wpos, ord) AS rn
  FROM firsts
)
INSERT INTO stock_list_entries (user_id, listing_id, position)
SELECT user_id, listing_id, (rn - 1)::int FROM ranked WHERE rn <= 15   -- the default cap; SQL cannot read the variable
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE users u SET stocks_period = w.settings->>'period'
FROM (SELECT DISTINCT ON (user_id) user_id, settings FROM widgets
      WHERE kind = 'stocks' ORDER BY user_id, position) w
WHERE u.id = w.user_id AND w.settings->>'period' IN ('1W','1M','6M','1Y');
--> statement-breakpoint
UPDATE widgets SET settings = settings - 'listings' - 'period' WHERE kind = 'stocks';
```

  Then the code changes:
  - **The three readers.** Replace each `EXISTS (SELECT 1 FROM widgets w WHERE w.kind = 'stocks' AND w.settings->'listings' ? l.id)` with `EXISTS (SELECT 1 FROM stock_list_entries s WHERE s.listing_id = l.id)` in `dueListings`, in the refresh job's `last_used_at` update and in the purge job.
  - **The stocks figures builder** uses `stockListOf(db, user.id)` and then `listingFigures`, with closes sliced to the last two.
  - **`widgets.ts`:**
    - Drop `ensureListings` and the stocks branch of `patch`, and remove `listingsOf`.
    - `create` loads `duplicateOf` first (foreign → 404), then refuses with `kind_taken` if `body.kind !== 'weather'` and the user already has one of that kind. This check runs inside the transaction, next to the 8-widget limit.
    - The stocks `TYPE_INFO` description becomes "Last close and daily change for the companies on your Stocks tab."
  - **Core.** `validateSettings` allows no keys for stocks. `STOCKS_CAP` stays exported until T052.
  - **Export.** `me.ts` adds `stocks: await stockListOf(db, user.id)` to the export.

- [ ] **Step 4: Run the tests and confirm they pass.**
  Run: the Step 2 command, then the whole API suite, `pnpm test:api`.
  Expected: PASS, with coverage at or above 85 % lines.

- [ ] **Step 5: Commit** with the message `feat(spec-008): move stock lists out of widget settings; one widget per kind but weather`.

### Task T051: The Stocks tab (web, UI work)

**Files:**
- Create: `apps/web/src/views/StocksView.vue`, `apps/web/src/views/StocksView.test.ts`, `apps/web/src/components/widgets/cause-copy.ts`
- Modify:
  - `apps/web/src/api/stocks.ts`
  - `apps/web/src/components/shell/navItems.ts`, plus its test
  - `apps/web/src/router.ts`, `apps/web/src/router.test.ts`, `apps/web/src/env.d.ts` (route meta)
  - `apps/web/src/components/widgets/StockRow.vue`, plus its test
  - `apps/web/src/components/widgets/ListingPicker.vue`, plus its test
  - `apps/web/src/components/widgets/WidgetFrame.vue` (`CAUSE_COPY` moves to `cause-copy.ts`)

**Interfaces:**
- Consumes: the T049 routes and contracts.
- Produces:
  - API helpers: `getStockList(): Promise<StocksBoardT>`, `addToStockList(ids: string[]): Promise<StocksBoardT>`, `removeFromStockList(id: string): Promise<void>` and `setStocksPeriod(period: StocksPeriodT): Promise<void>`.
  - `CAUSE_COPY: Record<WidgetCauseT, string>`, exported from `cause-copy.ts`.
  - On `StockRow`, an optional `panel?: boolean` prop (glass tile) and an `actions` slot in its top row.
  - `ListingPicker` gains `cap?: number`, used in the copy. It defaults to `STOCKS_CAP` until T052 removes its last other consumers (`AddWidgetSheet`, `StocksSettings`) and makes `cap` and `max` required, so this commit still typechecks. Its at-cap copy becomes "Your list holds up to {cap} companies."
  - Route meta `requiresFlag?: string`.

- [ ] **Step 1: Run the design audit** (`Skill: redesign-existing-projects`) on the stock widget components and DESIGN.md's navigation and panels sections. Note what the tab must match.
- [ ] **Step 2: Write the failing tests.**
  - `navItems.test.ts`:
    - the items are Month, Year, Today, Stocks and Settings, in that order;
    - Stocks has `flag: 'widgets.stocks'` and `to: '/stocks'`;
    - `isCurrent('stocks', '/stocks')` is true;
    - `titleFor('/stocks')` is `'Stocks'`.
  - `router.test.ts`: `/stocks` redirects to the month view when `widgets.stocks` is off, and resolves when it is on.
  - `StocksView.test.ts`, with the API helpers mocked:
    - **Loading:** a skeleton is shown while loading.
    - **Empty:** a list with no companies shows the empty state, with the "Add company" control.
    - **Panels:** two listings render two `StockRow` panels in board order, inside a list with `data-columns` styling at most four per row.
    - **Period:** choosing `6M` redraws every panel at once, then calls `setStocksPeriod('6M')`. A failed save keeps the choice and shows the error by code.
    - **Add:** the picker's `add` calls `addToStockList` with the picked ids and replaces the board with the response.
    - **Remove:** remove calls `removeFromStockList` and drops the panel.
    - **At the cap:** at `listings.length === cap`, Add is disabled, with the visible reason "Your list is full: {cap} companies. Remove one to add another."
    - **Add errors:** `list_full`, `limit_reached` with `stocks_capacity`, `source_paused`, `source_unreachable`, `feature_unavailable` and `not_found` each show their own copy (reusing `stocksWriteError`, plus `list_full`).
    - **Cause:** `cause: 'source_unreachable'` shows `CAUSE_COPY.source_unreachable` as a status line.
  - `StockRow.test.ts`: with `panel`, the root has the glass class, and slot content renders in the top row.
  - `ListingPicker.test.ts`: with `cap: 4` and `max: 0`, the picker shows "Your list holds up to 4 companies." and refuses a pick.
- [ ] **Step 3: Run the tests and confirm they fail.**
  Run: `pnpm --filter @desk/web exec vitest run src/views/StocksView.test.ts src/components/shell src/router.test.ts src/components/widgets/StockRow.test.ts src/components/widgets/ListingPicker.test.ts`
  Expected: FAIL.
- [ ] **Step 4: Implement** with `Skill: impeccable` and `Skill: design-taste-frontend`.
  - **Nav item.** Insert Stocks between Today and Settings, with the icon path `M3 3v18h18M7 15l4-4 3 3 5-6` on the 24 px grid.
  - **Route.** The route `/stocks` is lazy (`() => import('./views/StocksView.vue')`), with meta `{ requiresAuth: true, requiresFlag: 'widgets.stocks' }`. The guard redirects to `{ name: 'home' }` when the flag is off, as it does for `panelsTodayRequired`.
  - **View.**
    - The header holds `PeriodPicker` and a "Add company" `Button`, which opens a `Dialog` holding `ListingPicker`, with `:exclude` set to the held ids, `:cap` and `:max="cap - held"`.
    - Panels sit in a `<ul>` grid, using the existing breakpoint tokens: four columns from 1024 px, two from 640 px, one below.
    - Each panel is a `<StockRow panel>` with a remove `Button` in the `actions` slot, labelled "Remove {name}".
    - Under the grid: the line "End-of-day closes, for information only." and the "Data by EODHD" credit.
- [ ] **Step 5: Run the tests and confirm they pass.**
  Run: the Step 3 command. Then run `npx -y impeccable@4.1.0 detect` on the changed files and on `/stocks` at 360 and 1280, with zero non-advisory findings or each one justified. Then run the `impeccable-finish-reviewer` agent and apply its material fixes.
  Expected: PASS.
- [ ] **Step 6: Commit** with the message `feat(spec-008): Stocks tab with one panel per company`. The body carries the "Design tools" section.

### Task T052: The compact widget, and one widget per kind in the UI (web, UI work)

**Files:**
- Create: `apps/web/src/components/widgets/StockTile.vue`, `apps/web/src/components/widgets/StockTile.test.ts`
- Modify:
  - `packages/contracts/src/stocks.ts`, `packages/contracts/src/widgets.ts`, `packages/contracts/openapi.json`
  - `apps/api/src/services/widget-figures.ts`, which no longer sends `period`
  - `apps/web/src/components/widgets/StocksWidget.vue`, plus its test
  - `WidgetStrip.vue`, `WidgetFrame.vue`, `WidgetSettingsSheet.vue`, `AddWidgetSheet.vue`, plus the tests for each
  - `widget-summary.test.ts`
  - `packages/core/src/widgets/settings.ts` (removes `STOCKS_CAP`), `ListingPicker.vue` (drops the import, and makes `cap` and `max` required)
  - `apps/api/test/widgets-stocks-figures.test.ts`
- Delete: `apps/web/src/components/widgets/StocksSettings.vue`, `StocksSettings.test.ts`

**Interfaces:**
- Produces:
  - The contract `StocksWidgetFigures` = `{ attribution: 'EODHD', listings: StocksListingFigures[] }`, where each listing's `closes` holds its last two at most. The `stocks` member of the `Widget` union uses it, and `StocksFigures` is deleted.
  - `AddWidgetSheet` gets the prop `ownedKinds: WidgetKindT[]`.

- [ ] **Step 1: Write the failing tests.**
  - `StockTile.test.ts`, which covers:
    - the ticker, name, last close (`formatPrice`, mono) and the change since the previous close, shown with the arrow icon, sign and direction word;
    - a `gone` status reads "no longer available", and `stale` reads "may be out of date";
    - with one close, no change is shown.
  - `StocksWidget.test.ts`:
    - three listings render three tiles inside a grid capped at four columns;
    - an empty list shows a "No companies yet" empty state, with a link "Add companies on the Stocks tab" to `/stocks`;
    - the information line stays.
  - `WidgetFrame.test.ts`:
    - the Duplicate menu item exists only on a weather widget;
    - the stocks frame has the class `desk-widget-frame--stocks`, with auto height and the full grid row from 1024 px.
  - `WidgetSettingsSheet.test.ts`: the stocks branch shows the link "Manage companies on the Stocks tab", pointing to `/stocks`, and no picker.
  - `AddWidgetSheet.test.ts`:
    - choosing Stocks calls `add({ kind: 'stocks' })` with no configure step;
    - with `ownedKinds: ['currency','weather']`, Currency is shown as unavailable, with the reason "Already on your dashboard" and no button action, while Weather stays offered;
    - a `kind_taken` error shows "You already have this widget."
  - `widget-summary.test.ts`: the stocks summary works from two closes.
  - The API figures test asserts that there is no `period` key.
- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `pnpm --filter @desk/web exec vitest run src/components/widgets` and `pnpm --filter @desk/api exec vitest run test/widgets-stocks-figures.test.ts`
  Expected: FAIL.
- [ ] **Step 3: Implement** with `Skill: impeccable` and `Skill: design-taste-frontend`.
  - **Tiles.** Lay them out with `grid-template-columns: repeat(auto-fill, minmax(max(7rem, calc((100% - 3 * var(--space-2)) / 4)), 1fr))`, which allows at most four per row.
  - **Frame.** Delete `stocksRows` and the `--stocks-*` sizing. The stocks frame keeps the class `desk-widget-frame--stocks` and takes `height: auto` and `grid-column: 1 / -1` from 1024 px. Its figures arrive in the same `GET /widgets` response, so the frame never grows after its first paint.
  - **Strip.** `WidgetStrip` stops passing `patch` to `StocksWidget`, and passes `ownedKinds` (the kinds of `store.widgets`) to `AddWidgetSheet`.
  - **Contracts.** Regenerate `openapi.json`.
- [ ] **Step 4: Run the tests and confirm they pass.**
  Run: the Step 2 commands and `pnpm typecheck`. Then run `npx -y impeccable@4.1.0 detect` on the changed files and on `/` at 360 and 1280. Then run the `impeccable-finish-reviewer` agent.
  Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat(spec-008): compact Stocks widget tiles; one widget per kind in the add sheet`. The body carries the "Design tools" section.

### Task T053: e2e, Lighthouse and visual coverage

**Files:**
- Modify:
  - `tests/e2e/tests/widgets-stocks.spec.ts`, `widgets-stocks-periods.spec.ts`, `widgets-stocks-failures.spec.ts`
  - `tests/e2e/tests/visual.spec.ts` (a `stocks` SCREENS entry)
  - `tests/e2e/lighthouserc.session.json`
- Create: `tests/e2e/tests/widgets-one-per-kind.spec.ts`

**Interfaces:**
- Consumes: the UI from T051 and T052, and the compose `STOCKS_MAX_LISTINGS: 4` from T049.

- [ ] **Step 1: Rewrite the specs against the tab.**
  - **`widgets-stocks.spec.ts`:**
    - Stocks is in the nav at 360 and 1280.
    - The tab is empty, then four listings found by company name are added through "Add company". Four labelled panels appear within 2 s of saving, at 360 and 1280.
    - At four, Add is disabled with "Your list is full: 4 companies."
    - A held listing can't be picked again.
    - Adding a Stocks widget on the month view shows four tiles, and an empty list shows the link to the tab.
    - Axe finds zero serious or critical issues in both themes, on `/stocks` and on `/`.
  - **`widgets-stocks-periods.spec.ts`:**
    - The setup adds the two fixture listings through `POST /stocks/list` and opens `/stocks`.
    - The existing to-the-cent assertions run per panel.
    - 1M → 6M waits on `PATCH /stocks/list` and survives a reload.
    - The keyboard-only test runs on the tab.
  - **`widgets-stocks-failures.spec.ts`:**
    - `withWidget` becomes `withList`: a search for each id, then `POST /stocks/list`, then the test opens `/stocks`, and the month view where it needs the widget.
    - It still changes only `VWRL.LSE`, and the stale, unreachable, paused and gone assertions read the panels.
  - **`widgets-one-per-kind.spec.ts`:**
    - With a spend pace widget added, the add sheet shows Spend pace as "Already on your dashboard".
    - The widget menu has Duplicate only on a weather widget.
- [ ] **Step 2: Coverage entries.**
  - In `lighthouserc.session.json`, add `http://localhost:4173/stocks`, with performance as `["warn", { "minScore": 0.86 }]` and accessibility as `["error", { "minScore": 0.95 }]`.
  - In `visual.spec.ts`, add the `stocks` screen: route `/stocks`, signed in. Its `mock` routes `**/flags` to add `widgets.stocks: true`, and `**/stocks/list` to a fixed two-listing board built from the fixture closes. It has the states `loading`, `empty` and `error`, and is included in the `targets` check at 360.
- [ ] **Step 3: Run them.**
  Run: `pnpm test:e2e --project=ci --workers=2 widgets-stocks widgets-one-per-kind`, then `pnpm test:e2e --project=ci-stocks-failures`. Never add a bare `--`, because the `manual` project would overwrite `docs/design/before/`.
  Expected: PASS. The visual screen gets its baselines in T056.
- [ ] **Step 4: Commit** with the message `test(spec-008): e2e, Lighthouse and visual coverage for the Stocks tab`.

### Task T054: Docs

**Files:** `DESIGN.md`, `docs/runbooks/widgets-stocks.md`, `docs/adr/ADR-0012-stock-data-source.md`, `specs/008-stock-charts/spec.md` (FR-002), `specs/008-stock-charts/data-model.md`, `CHANGELOG.md`, `CLAUDE.md` (spec 008 current state), `specs/008-stock-charts/tasks.md` (ticks)

- [ ] **Step 1: Write the docs.**
  - **DESIGN.md** gets:
    - a Stocks tab section: the header, the four/two/one-column grid, the panel anatomy, and the skeleton, empty, error and at-cap states;
    - the compact widget's tile anatomy;
    - the one-widget-per-kind rule.
  - **The runbook** covers `STOCKS_MAX_LISTINGS`, with `gh variable set STOCKS_MAX_LISTINGS --body 15`, and notes that it must stay within one request's recommended 15–20.
  - **ADR-0012** gets the cap and why it is 15, plus a note that lowering the cap keeps existing lists.
  - **spec.md and data-model.md:**
    - FR-002 and the data model say one list per person, up to the cap, managed on the tab.
    - The data model describes `stock_list_entries` and `users.stocks_period`.
  - **CHANGELOG** gets an `[Unreleased]` line.
  - **CLAUDE.md** gets its spec 008 state line, naming migrations 0022 and 0023.
- [ ] **Step 2: Run the checks.**
  Run: `pnpm lint`.
  Expected: PASS, including prettier on the markdown.
- [ ] **Step 3: Commit** with the message `docs(spec-008): Stocks tab, list cap and one widget per kind`.

### Task T055: Validate locally

- [x] **Step 1: Run the full suite.**
  - Run: `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, `pnpm test:api` (coverage at or above 85 % on core and api), `pnpm worker:build`, the OpenAPI staleness check, `pnpm test:e2e --project=ci --workers=2`, `pnpm test:e2e --project=ci-stocks-failures`, and the session Lighthouse run on `/`, `/settings` and `/stocks`.
  - Expected: all pass. On `/`, CLS stays 0 with and without a four-listing widget (T048), and accessibility is at least 95.
  - Record the numbers under "Results" below.

### Task T056: Rebase, push and get baselines (Rostom's instruction, 2026-12-19)

- [ ] **Step 1: Rebase.** Run `git fetch origin && git rebase origin/main`.
  - Expect the same conflicts as the merge in `694b125`:
    - the migration journal: main's idx 20 `0020_year_lines_flag`, then 21, 22 and 23;
    - `CHANGELOG.md`, `DESIGN.md` and `packages/ui/src/tokens.test.ts`: keep both sides;
    - catalogue PNGs: keep 008's.
  - Also expect `aa07644`'s vite override in `pnpm-workspace.yaml` and `pnpm-lock.yaml` to collide with main's `e783015`: keep main's.
  - After the rebase, run `pnpm install --frozen-lockfile && pnpm typecheck && pnpm test:api`.
- [ ] **Step 2: Push and watch CI.** Run `git push --force-with-lease`, then watch PR #61 with `Skill: push-and-monitor`.
- [ ] **Step 3: Visual baselines.**
  - Run the `update-snapshots.yml` workflow on the branch. Its landing `screenshots` job fails for a reason that predates this work, and the visual project inside it passes.
  - Commit the new `stocks` screen baselines, plus any the nav item moved, with the message `test(visual): Stocks tab baselines`.
  - Push, and watch until every check is green.

## Results

### Task T055 results (2026-12-19, HEAD 26b3e00, local)

- `pnpm lint`: 0 errors, 42 warnings (all pre-existing `vue/*` warnings).
- `pnpm typecheck`: clean in all 9 packages.
- `pnpm test:unit`: exit 0. contracts 29, core 191, connectors 269, ui 2410, landing 3, web 913 tests, all passing; the e2e unit step also passed.
- `pnpm test:api` with coverage: 73 files, 776 tests pass; lines 92.75 %, statements 90.94 %, branches 82.13 %, functions 90.75 %. Core: 191 tests, lines 96.32 %. Both at or above the 85 % floor. The first run at default workers failed 7 tests in 9 files with Testcontainers `CONNECT_TIMEOUT` under load; all 9 files pass (244 tests) at `--maxWorkers=2`, and the full suite passed at 2 workers.
- `pnpm worker:build`: dry run succeeds.
- OpenAPI staleness: `generate:openapi` leaves `openapi.json` unchanged.
- `pnpm test:e2e --project=ci --workers=2` (stack rebuilt to HEAD): 253 passed, 2 skipped, 2 failed, both `today.spec.ts` (reconnect notice at :381, T058 idle purge at :415; 75 s polling timeouts under load). Rerun at `--workers=1`: all 9 `today.spec.ts` tests pass.
- `pnpm test:e2e --project=ci-stocks-failures`: 6 passed.
- Lighthouse, session run (3 runs per URL, production build on 4173, particles preset), performance / accessibility / CLS:
  - `/`: 0.71, 0.74, 0.74 (median 0.74) / 0.99 / 0 (no Stocks widget, two seeded listings). Passes the 0.69 error assertion.
  - `/` with a Stocks widget over four listings (AAPL.US, VOD.LSE, MSFT.US, VWRL.LSE): 0.73, 0.75, 0.74 (median 0.74) / 0.99 / CLS 0. T048 holds: CLS 0 with and without.
  - `/settings`: 0.82, 0.80, 0.80 (median 0.80) / 1.00 / 0. Fails the pre-existing 0.86 error assertion, as in two earlier runs; threshold not changed.
  - `/stocks`: 0.82, 0.83, 0.83 (median 0.83) / 1.00 / 0. Below its 0.86 warn assertion (warning only).

### Task T056 results (2026-12-19, PR #61)

- No rebase: `origin/main` was 0 commits ahead (main already merged in 694b125), so the build went up as a plain fast-forward, `972e0b9..45e8a6b`, with no force.
- First CI run on 45e8a6b: `lint` failed on Prettier in `apps/api/src/env.ts` (from T049; the local hook passed it). Fixed in 40c7189.
- CI on 40c7189: everything green except `visual`, 46 failures: the new `screen-stocks*` and the changed `screen-widgets-add-sheet*` shots, plus the catalogue blocks Button, ErrorState, PanelFrame, ThemeToggle and YearLines with their usage shots. `e2e-ci`, which carries the session Lighthouse assertions, passed, so the local `/settings` 0.80 was machine load.
- `update-snapshots.yml` run 50471170416 on 45e8a6b: visual 814 passed with `--update-snapshots` (the landing `screenshots` job failed, as it does on main). Its 54 baseline files (20 new, 34 changed, the same set CI flagged) committed as 59ada4a `test(visual): Stocks tab baselines`. Cause of the 26 catalogue changes, checked after the commit: they are a subset of the 30 shots spec 009 recorded on main (c598ae9) with main's harness, which predates this branch's `showOnly` (ce6c74e, each catalogue block screenshotted alone); the merge 694b125 brought them in. Old against new for Button-dark-mobile: the components are identical, only the header area now shows the warm ground and the shot is 1 px taller. The commit message's "as merged from main with spec 009" is right about the source but doesn't name the harness difference.
- CI on 59ada4a: `visual` passed. `e2e-ci` passed every test but failed the signed-out Lighthouse run (login 0.72, landing 0.77 against 0.9) on identical code to 40c7189's green run; one `gh run rerun --failed` passed.
- Final: all 12 checks pass (`destroy` skipped by design): lint, typecheck, unit, api, worker-build, e2e-ci, visual, CodeQL, analyze, deploy, detect-changes, label.

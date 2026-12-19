# Tasks: Stock Charts Widget (spec 008)

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [research.md](./research.md), [data-model.md](./data-model.md), [ADR-0012](../../docs/adr/ADR-0012-stock-data-source.md)

> **Scale note**: 38 tasks across about 35 files in six areas (core, contracts, connectors, db, api with a job, ui and web). Watch two shared paths. `source-usage.ts` generalises the weather-only pause, so the existing weather tests must stay green unchanged. The web store must never send stocks to `POST /widgets/refresh`.

Every task is test-first (Principle I): the implementer writes the named test, watches it fail, then writes the code. Tests run through the public surface: the API through the Hono test client, the UI through rendered components or Playwright.

## Phase 1: Setup

**Wave 1 — independent (different files):**

- [x] **T001** [P] Add optional `STOCKS_API_KEY`, `STOCKS_API_BASE` (URL, default `https://eodhd.com/api`) and `STOCKS_DAILY_CALLS` (int, default 20) to `envObjectSchema`, `WorkersBindings` and `parseWorkersBindings`, with a test that the app boots with none of them set · `apps/api/src/env.ts`, `.env.example`, `apps/api/test/env.test.ts`
- [x] **T002** [P] Migration `0021_stocks.sql` (hand-written; 0020 until spec 009 merged first on 2026-12-19, journal `when` 1793100000000 so it runs after 009's) and the Drizzle tables `stockListings`, `stockCloses` and `stockSearchCache` per data-model.md, with checks on exchange, unit and `close_units > 0`; a test applies migrations from scratch · `packages/db/migrations/0021_stocks.sql`, `packages/db/src/schema.ts`, `packages/db/test/migrations.test.ts`
- [x] **T003** [P] Seed the `widgets.stocks` flag row (follows `ENABLE_PANELS_FLAGS`, off in production) and the `widgets.stocks_paused_until` value row, and add the flag to `ALL_FLAGS` · `packages/db/src/seed.ts`, `apps/api/test/seed.test.ts`

## Phase 2: Foundational (blocks every story)

**Wave 1 — independent (different files):**

- [x] **T004** [P] Pure price module: `toUnits`, `change`, `slicePeriod`, `periodStats`, `formatPrice`, `formatPercent`. Unit and fast-check tests: exact `toUnits` for every decimal with up to four places below 10^11, percentages rounded half away from zero, flat series, single close, short history, `GBX` as `123.45p`, `GBP` as `£1.23`, `USD` as `$1.23 USD`, four decimals below one unit (FR-008, FR-009, SC-002) · `packages/core/src/stocks/price.ts`, `packages/core/src/stocks/price.test.ts`, `packages/core/src/index.ts`
- [x] **T005** [P] Add the `stocks` kind to `WIDGET_KINDS`, `STOCKS_CAP = 4`, and settings validation: listings 0..4, unique, id pattern, period one of `1W|1M|6M|1Y` defaulting to `1M`, no other keys (FR-002, FR-005) · `packages/core/src/widgets/settings.ts`, `packages/core/src/widgets/settings.test.ts`
- [x] **T006** [P] Add `stocks` to the contracts `WidgetKind` and `Widget` union with `StocksFigures` (per-listing `status`, `asOf`, `fetchedAt`, `closes`, `attribution`), plus `ListingResult` and the search query and response schemas · `packages/contracts/src/widgets.ts`, `packages/contracts/src/stocks.ts`, `packages/contracts/src/index.ts`
- [x] **T007** [P] Connector: the `StockSource` interface, `ListingGone`, `EodhdClient` (`search`, `history`; 402 → `SourcePaused` until 00:00 UTC; 429 → `SourcePaused` per `Retry-After`; 404 → `ListingGone`; anything else → `SourceError`; 5 s timeout; the URL is never logged), `StocksFake` (substring name or ticker match, `calls`, `failAll`, `pauseSource`, `delist`), and fixtures. Record `AAPL.US` with the `demo` key; hand-write `VOD.LSE` (GBX), a GBP ETF, a sub-dollar share, a weekend, a 402, a 429 and a 404. `describe.each` contract test over the client (stubbed fetch) and the fake · `packages/connectors/src/stocks/*`, `packages/connectors/package.json`
- [x] **T008** [P] Generalise the source pause to one key per source (`pausedUntil(db, source)` and `pauseUntil(db, source, at)`, keeping the weather wrappers) and tag a summary cause per source. Existing weather tests pass unchanged, and a new test proves a stocks pause leaves weather `ok` and the reverse · `apps/api/src/services/source-usage.ts`, `apps/api/test/source-usage-stocks.test.ts`
- [x] **T009** [P] `PriceLine.vue`: min to max scale, a flat series across the middle, no line for a single close, accent stroke, `role="img"` with an `aria-label` prop, plus a story. Test: the path for known points, flat, single and empty cases, and that no status token is used (FR-007) · `packages/ui/src/charts/PriceLine.vue`, `packages/ui/src/charts/PriceLine.test.ts`, `packages/ui/src/charts/PriceLine.story.ts`, `packages/ui/src/index.ts`

**⟶ Wait for Wave 1 to finish, then:**

**Wave 2 — independent (different files):**

- [x] **T010** [P] Stocks service. `search` uses the shared 7-day cache and the budget. `ensureListings` fetches untracked ids before the insert and applies the capacity `floor(budget * 0.7)` → `409 limit_reached` with `stocks_capacity`. `refreshListing` upserts a year and marks gone or back. `withinBudget` reads today's `eodhd` usage. `dueListings(now)` computes the refresh instant (16:00 New York or 16:30 London, plus 3 h, via `Intl`). API tests on Testcontainers with the fake: budget never exceeded, the 21st call is refused, capacity is enforced but an already-tracked id is still allowed, a 402 pauses and writes `stocks.quota_pause` to the audit log, and due instants across BST, EDT and weekends (FR-010, FR-011, FR-014, FR-015, FR-016) · `apps/api/src/services/stocks.ts`, `apps/api/test/stocks-service.test.ts`
- [x] **T011** [P] `StockRow.vue`: name, ticker, exchange, latest close with its unit and date, change since the previous close with arrow, sign and word, a `PriceLine` for the period, the period's high and low, a "no longer available" or stale marker, and a native `<details>` table of the plotted closes with the caption "adjusted for splits and dividends" (changed by T047 to "published closes, not adjusted for splits or dividends"). The aria-label text alternative names the period, first and last close, change and direction, high and low. Component tests (FR-004, FR-006, FR-007, FR-008) · `apps/web/src/components/widgets/StockRow.vue`, `apps/web/src/components/widgets/StockRow.test.ts`
- [x] **T012** [P] `PeriodPicker.vue`: a native radio group of `1W`, `1M`, `6M` and `1Y` styled as pills, with `v-model` and arrow-key movement. Component test (FR-005) · `apps/web/src/components/widgets/PeriodPicker.vue`, `apps/web/src/components/widgets/PeriodPicker.test.ts`
- [x] **T013** [P] Mock source at `/stocks` backed by `StocksFake`, with `/__control/stocks/{fail,pause,delist,reset}`; compose sets `STOCKS_API_BASE` and a dummy key. Mock test · `infra/mocks/src/stocks.ts`, `infra/mocks/src/stocks.test.ts`, `infra/mocks/src/server.ts`, `infra/docker-compose.yml`

**⟶ Wait for Wave 2 to finish, then:**

**Wave 3 — independent (different files):**

- [x] **T014** [P] Widgets service. `TYPE_INFO` gets a stocks entry. Add a credentials gate in `typesFor` and `create`: no `deps.stocks` means not enabled, absent from the add list, and refused on create (FR-017). Call `ensureListings` before the insert transaction on create and on a patch that adds ids. `patch()` writes a `widget.updated` audit row with the id and changed keys for every kind (FR-020). Export lists settings only. API tests including the ownership matrix (user B never sees or patches user A's stocks widget), duplicate copying listings and period, and the 8-cap (FR-001, FR-002, FR-015, FR-016, FR-017, FR-020) · `apps/api/src/services/widgets.ts`, `apps/api/test/widgets-stocks.test.ts`
- [x] **T015** [P] Stocks figures builder: it reads `stock_listings` and `stock_closes` only, gives each listing `ok`, `stale` (more than 30 h since `last_ok_at`) or `gone`, sets the widget `stale` if any listing is, takes its cause from the stocks pause or the `eodhd` streak (never the weather pause), and shows `unavailable` when the flag is off or no key is set. The test counts zero source calls across `GET /widgets` (FR-010, FR-013, FR-014) · `apps/api/src/services/widget-figures.ts`, `apps/api/test/widgets-stocks-figures.test.ts`
- [x] **T016** [P] `GET /stocks/search`: query 1..40 chars, a limit of 10 per 60 s per user (`stocks.search:<userId>`), `503 feature_unavailable` without a key, and errors mapped by code. API tests including an unauthenticated 401 (FR-003, FR-017) · `apps/api/src/routes/stocks.ts`, `apps/api/test/stocks-search.test.ts`

**⟶ Wait for Wave 3 to finish, then:**

- [x] **T017** Wire `deps.stocks` (an `EodhdClient` only when `STOCKS_API_KEY` is set) into the Hono app on Node and Workers, mount `/stocks`, and regenerate `openapi.json`. `worker:build` passes · `apps/api/src/app.ts`, `apps/api/src/node.ts`, `apps/api/src/worker.ts`, `packages/contracts/openapi.json`

**Checkpoint**: the API serves stocks widgets and search against the fake and the mock; every story can start.

## Phase 3: User Story 1 — Follow the stocks I care about (P1, MVP)

**Goal**: search US and London listings, add up to four, and see each one's latest close, change and chart.
**Independent Test**: on the compose stack with the mock, add a Stocks widget with `AAPL.US` and confirm the close, date, change and a one-month chart match the fixture.

Files: `apps/web/src/api/stocks.ts`, `apps/web/src/components/widgets/ListingPicker.vue`, `StocksWidget.vue`, `StocksSettings.vue`, `AddWidgetSheet.vue`, `WidgetSettingsSheet.vue`, `WidgetStrip.vue`, `WidgetFrame.vue`, `widget-summary.ts`; tests `ListingPicker.test.ts`, `StocksWidget.test.ts`, `StocksSettings.test.ts`, `tests/e2e/tests/widgets-stocks.spec.ts`

### Tests

- [x] **T018** [P] [US1] e2e `ci`: Stocks appears in the add list; typing "app" (from one character) lists US and London results with name, ticker, exchange and currency; adding four shows four charts within 2 s of saving at 360 px and desktop; a fifth is refused with the limit shown; a duplicate is refused; axe reports zero serious or critical issues in light and dark (FR-001, FR-002, FR-003, FR-004, SC-001, SC-004) · `tests/e2e/tests/widgets-stocks.spec.ts`
- [x] **T019** [P] [US1] Component tests: `ListingPicker` debounces at 400 ms, drops stale responses, copy branches on `rate_limited`, `source_paused`, `source_unreachable` and `feature_unavailable`, and toggles up to four then adds; `StocksWidget` shows the empty state with zero listings, the attribution and the "end-of-day closes, for information only" line (FR-003, FR-018) · `apps/web/src/components/widgets/ListingPicker.test.ts`, `apps/web/src/components/widgets/StocksWidget.test.ts`
- [x] **T020** [P] [US1] Component test: `StocksSettings` reorders listings with buttons announced in a live region and removes down to zero without refusing the last (FR-002) · `apps/web/src/components/widgets/StocksSettings.test.ts`

### Implementation

**Wave 1 — independent (different files):**

- [x] **T021** [P] [US1] Search client · `apps/web/src/api/stocks.ts`
- [x] **T022** [P] [US1] `ListingPicker.vue`: 1-char debounced search, multi-pick up to four, and an Add button disabled while the request is in flight · `apps/web/src/components/widgets/ListingPicker.vue`
- [x] **T023** [P] [US1] `StocksWidget.vue`: rows of `StockRow`, a `PeriodPicker` with the change applied locally at once and then patched, the empty state, the attribution and the information line · `apps/web/src/components/widgets/StocksWidget.vue`
- [x] **T024** [P] [US1] `StocksSettings.vue`: reorder and remove listings, and add more through `ListingPicker` · `apps/web/src/components/widgets/StocksSettings.vue`

**⟶ Wait for Wave 1 to finish, then:**

**Wave 2 — independent (different files):**

- [x] **T025** [P] [US1] `AddWidgetSheet`: stocks in `ORDER` and `PREVIEW`, and a configure step with `ListingPicker` · `apps/web/src/components/widgets/AddWidgetSheet.vue`
- [x] **T026** [P] [US1] `WidgetSettingsSheet`: a stocks branch mounting `StocksSettings` · `apps/web/src/components/widgets/WidgetSettingsSheet.vue`
- [x] **T027** [P] [US1] `WidgetStrip`: a stocks branch and attribution credit; `WidgetFrame`: the `TITLES` entry · `apps/web/src/components/widgets/WidgetStrip.vue`, `apps/web/src/components/widgets/WidgetFrame.vue`
- [x] **T028** [P] [US1] Phone summary for the first listing plus "+N more" · `apps/web/src/components/widgets/widget-summary.ts`, `apps/web/src/components/widgets/widget-summary.test.ts`

**Checkpoint**: US1 works end to end on the compose stack and is the MVP.

## Phase 4: User Story 2 — Change the period and read the numbers (P2)

**Goal**: switch periods, read each period's change, high and low, and open the table.
**Independent Test**: switch through the four periods on one listing and compare against the fixture's closes.

Files: `tests/e2e/tests/widgets-stocks-periods.spec.ts`. The behaviour is built by T004, T011, T012 and T023; this phase proves it through the screen and owns no source file.

### Tests

- [x] **T029** [US2] e2e `ci`: switch 1M → 6M and confirm every chart redraws; the choice survives a reload; each period's first and last close, change, high and low match the fixture to the cent; `<details>` lists exactly the plotted closes in date order; keyboard only: Tab to the period, arrows to change it, Enter to open the table; the text alternative names the period, change with direction in words, high and low (FR-005, FR-006, FR-007, SC-002, SC-006) · `tests/e2e/tests/widgets-stocks-periods.spec.ts`

**Checkpoint**: US2 is proven through the screen.

## Phase 5: User Story 3 — Trust what I see when markets are shut or data is late (P2)

**Goal**: one refresh a day per listing, honest stale and gone states, and figures kept through outages.
**Independent Test**: replay a weekend, an outage, a source limit and a delisting through the mock and confirm the state, date and cause.

Files: `apps/api/src/jobs/widgets-stocks-refresh.ts`, `apps/api/src/jobs/widgets-weather-refresh.ts`, `apps/api/src/jobs/register.ts`, `apps/api/src/jobs/widgets-purge.ts`, `apps/web/src/stores/widgets.ts`; tests `apps/api/test/widgets-stocks-refresh.test.ts`, `apps/web/src/stores/widgets.test.ts`, `tests/e2e/tests/widgets-stocks-failures.spec.ts`

### Tests

- [x] **T030** [P] [US3] API: with 50 users on three listings each opening the page 20 times, the source sees at most three history calls that day; a refresh runs once per listing per refresh instant, weekends included; a 404 marks gone and keeps the closes; purge drops listings unused for 30 days and closes older than 400 days; nothing registers without a key (FR-011, FR-012, FR-013, FR-015, SC-003) · `apps/api/test/widgets-stocks-refresh.test.ts`
- [x] **T031** [P] [US3] Store test: `refreshIfStale` never posts for a stocks widget, even when its `asOf` is days old (FR-010) · `apps/web/src/stores/widgets.test.ts`
- [x] **T032** [P] [US3] e2e `ci` with frozen clocks: Saturday shows Friday's close with no stale banner; 31 h with no refresh shows stale with its date; control `fail` keeps figures with "source unreachable"; control `pause` keeps figures with "source limit reached"; control `delist` marks one row "no longer available" and leaves the others untouched (FR-013, FR-014, FR-015, SC-005) · `tests/e2e/tests/widgets-stocks-failures.spec.ts`

### Implementation

**Wave 1 — independent (different files):**

- [x] **T033** [P] [US3] `widgets.stocks_refresh` job: re-enqueues itself hourly, refreshes `dueListings`, bumps `last_used_at` for referenced listings, and is added to `ensureWidgetJobs` · `apps/api/src/jobs/widgets-stocks-refresh.ts`, `apps/api/src/jobs/widgets-weather-refresh.ts`
- [x] **T034** [P] [US3] Purge unused listings and old closes · `apps/api/src/jobs/widgets-purge.ts`
- [x] **T035** [P] [US3] Skip stocks in `refreshIfStale` · `apps/web/src/stores/widgets.ts`

**⟶ Wait for Wave 1 to finish, then:**

- [x] **T036** [US3] Register `widgets.stocks_refresh` only when `deps.stocks` is set, on both runtimes · `apps/api/src/jobs/register.ts`

**Checkpoint**: US3 holds: one call per listing per day and honest states.

## Phase 6: Polish

- [x] **T037** Docs: runbook (getting a free EODHD key, setting `STOCKS_API_KEY` on Fly, enabling `widgets.stocks` for one user, clearing `widgets.stocks_paused_until`, raising `STOCKS_DAILY_CALLS` after a plan change), a CHANGELOG `[Unreleased]` line, the CLAUDE.md ADR list and current state, and a DESIGN.md note on `PriceLine` and stock direction · `docs/runbooks/widgets-stocks.md`, `CHANGELOG.md`, `CLAUDE.md`, `DESIGN.md`
- [x] **T038** Validate against the Success Criteria: lint, typecheck, unit, contract and API suites (coverage at or above 85 % on core and api), `worker:build`, the OpenAPI staleness check, and e2e `ci` (`--workers=2`), including Lighthouse on Today with and without a four-listing widget (SC-004, a drop of at most 2 points). Run the design tools per CLAUDE.md (`impeccable detect` at 360 and 1280, and the finish reviewer) on the widget files · (no file)

## Dependencies & Execution Order

Setup (T001–T003) runs first, then Foundational. In Foundational, Wave 1 (T004–T009) runs before Wave 2 (T010–T013), Wave 2 before Wave 3 (T014–T016), and Wave 3 before T017. Then US1 (Phase 3): tests T018–T020 are written first, Wave 1 (T021–T024) runs before Wave 2 (T025–T028). US2 (T029) needs US1 done. US3 (Phase 5) needs only Foundational, so it can run beside US1: tests T030–T032 first, then Wave 1 (T033–T035), then T036. Polish (T037–T038) runs last.

## Phase 7: Convergence

- [x] T039 Add a hand-written pound-quoted (`GBP`) London history fixture (an ETF, spanning a UK bank holiday), serve it from `StocksFake` and the mock, and prove its latest close, change since the previous close and each period's change against hand-worked values; name the holiday gap (already present as US Thanksgiving 2026-11-26 in `history-aapl.json`) in a test · `packages/connectors/src/stocks/fixtures/`, `packages/connectors/src/stocks/fake.ts`, `packages/core/src/stocks/price.test.ts` per SC-002 (partial)
- [x] T040 When a listing's history starts after the selected period's start, label the period with its real start date in `StockRow` (visible text and the text alternative), with a component test · `apps/web/src/components/widgets/StockRow.vue`, `apps/web/src/components/widgets/StockRow.test.ts` per Edge Cases: short history (missing)

## Phase 8: Convergence

- [x] T041 Name "source unreachable" instead of "source limit reached" while the `eodhd` failure streak is failing, even when the daily budget is spent, and stop hourly retries from spending the budget during an outage (retry a failed listing no sooner than 6 hours after its last attempt), with API tests for a day-long outage: the cause stays unreachable and calls stay well under the budget · `apps/api/src/services/widget-figures.ts`, `apps/api/src/services/stocks.ts`, `apps/api/test/widgets-stocks-refresh.test.ts` per US3/AC3, FR-014 (partial)
- [x] T042 Grow the mock search catalogue to at least five searchable US and London listings with history (leaving the `AAPL.US`, `VOD.LSE` and `VWRL.LSE` rows as they are), and make the fifth-listing e2e assert the result count instead of calling `test.skip` · `packages/connectors/src/stocks/fixtures/`, `packages/connectors/src/stocks/fake.ts`, `tests/e2e/tests/widgets-stocks.spec.ts` per US1/AC4 (partial)
- [x] T043 Extend the add e2e to four listings found by company name and assert four charts within 2 seconds of saving at 360 px and 1280 px (after T042) · `tests/e2e/tests/widgets-stocks.spec.ts` per SC-001 (partial)
- [x] T044 Measure Lighthouse on Today with and without a four-listing widget (three runs each, medians) and record both scores in the spec context (after T042) · (no file) per SC-004 (partial)
- [x] T045 Count the first-add fetches in the SC-003 test by having the users add the three listings through `POST /widgets`, so the day's total covers adds and refreshes · `apps/api/test/widgets-stocks-refresh.test.ts` per SC-003 (partial)
- [x] T046 Purge `stock_search_cache` rows older than a bound (for example 30 days) in `widgets.purge`, with an API test · `apps/api/src/jobs/widgets-purge.ts`, `apps/api/test/widgets-stocks-refresh.test.ts` per plan: shared store hygiene (partial)
- [x] T047 Settle with Rostom whether figures use EODHD's adjusted or published closes (`client.ts` stores `adjusted_close`); record the choice in ADR-0012 and, if adjusted, name it beside the headline close as well as in the table caption (`needs-rostom`) · `packages/connectors/src/stocks/client.ts`, `docs/adr/ADR-0012-stock-data-source.md` per FR-009 (partial) · Done 2026-12-18: Rostom chose published closes; `mapHistory` and the mock read `close`, caption "published closes, not adjusted for splits or dividends", ADR-0012 and research R4 updated

## Phase 9: Convergence

- [x] T048 Reserve the widget area's space on `/` and Today before its widgets and figures arrive (for example a min-height or per-widget skeletons sized from the last known layout), so the grid no longer pushes the month bento down after first paint; then re-measure Lighthouse on `/` and Today with and without a four-listing widget (median of 5) and record both in the spec context: performance drop at most 2 points, CLS under 0.1, accessibility at least 95 · `apps/web/src/components/widgets/WidgetStrip.vue`, `apps/web/src/views/MonthView.vue`, `apps/web/src/views/TodayView.vue` per SC-004 (partial) · Done 2026-12-18 (approach taken by default, Rostom did not answer in 10 min): on the first load the month bento waits for the widget list and strip chunk, at most 100 ms after the month data (spec 003 FR-001 budget), so both paint in one tick. Lighthouse on / (5 runs each, after): perf 72 without, 73 with, CLS 0 in all 10 runs (before: 76 / 70, CLS 0.177 in 3 of 5); a11y 99. Cost: the no-widget median fell 76 to 72 as simulated LCP rose about 0.4 s. Today keeps the strip below its panels and does not shift

## Phase 10: Stocks tab and compact widget

Design: [stocks-tab-design.md](./stocks-tab-design.md), approved by Rostom on 2026-12-19. Plan, with each task's interfaces, tests and steps: [stocks-tab-plan.md](./stocks-tab-plan.md). The tasks run in order. Every commit must typecheck the whole monorepo, and nothing is pushed until T056.

- [x] T049 The list API: migration `0022_stock_list` (table `stock_list_entries`, column `users.stocks_period`), `STOCKS_MAX_LISTINGS` (empty or unset means 15; anything else must be a positive integer, or the app refuses to start on both runtimes) through env, compose (4) and the three deploy workflows, `GET/POST/DELETE/PATCH /stocks/list` with the `list_full` code, `/flags` reporting `widgets.stocks` off without a key, and isolation tests for user A and user B · `packages/db/`, `packages/contracts/`, `apps/api/src/{env,node,worker,app}.ts`, `apps/api/src/services/stock-list.ts`, `apps/api/src/routes/{stocks,misc}.ts`, `.github/workflows/deploy-*.yml`
- [x] T050 Move the lists and switch every reader: migration `0023_stock_list_move` (skips purged ids, removes repeats, caps at 15, moves the period, strips widget settings), and `dueListings`, the refresh job, the purge job and the widget figures read the list. One widget per kind except weather (`kind_taken`), and the export carries the list · `packages/db/migrations/`, `apps/api/src/services/{stocks,widgets,widget-figures}.ts`, `apps/api/src/jobs/`, `apps/api/src/routes/me.ts`
- [x] T051 The Stocks tab: the nav item, the `/stocks` route behind `widgets.stocks`, `StocksView` (period picker, Add company, panels four/two/one per row, plus skeleton, empty, error and at-cap states), and `StockRow` as a glass panel, with the design tools · `apps/web/src/views/StocksView.vue`, `apps/web/src/components/shell/navItems.ts`, `apps/web/src/router.ts`
- [x] T052 The compact widget: `StockTile` tiles (last close, change since the previous close), no period in the widget figures, a settings sheet that links to the tab, an add sheet that shows kinds already on the dashboard as unavailable, Duplicate on weather widgets only, and `StocksSettings` and `STOCKS_CAP` removed, with the design tools · `apps/web/src/components/widgets/`, `packages/contracts/src/{stocks,widgets}.ts`
- [x] T053 e2e (the three stocks specs rewritten against the tab, plus `widgets-one-per-kind.spec.ts`), Lighthouse on `/stocks` (performance at `warn`), and a visual `stocks` screen including the 360 targets check · `tests/e2e/`
- [x] T054 Docs: DESIGN.md, the runbook (`STOCKS_MAX_LISTINGS`), ADR-0012 (the cap), spec.md FR-002, data-model.md, CHANGELOG and CLAUDE.md
- [x] T055 Validate locally: lint, typecheck, unit, API (coverage at or above 85 %), `worker:build`, the OpenAPI check, e2e `ci` and `ci-stocks-failures`, and Lighthouse on `/`, `/settings` and `/stocks` (CLS stays 0 on `/`)
- [x] T056 Rebase onto `origin/main`, push with `--force-with-lease`, watch PR #61, run `update-snapshots.yml` for the new baselines, commit them, push again (Rostom's instruction, 2026-12-19)

## Phase 11: Second round of owner answers

Design: [stocks-tab-design.md § Second round](./stocks-tab-design.md#second-round-2026-12-19-after-t056). Tests come first in every task. UI tasks run the design tools in CLAUDE.md. Nothing is pushed without Rostom's word; the visual baselines for the widget can only be re-recorded after a push.

- [x] T057 The tile's trading date (FR-013): `StockTile` shows the latest close's date under the close, and the stale note names it · `apps/web/src/components/widgets/StockTile.vue`
- [x] T058 The widget layout: from 1024 px the Stocks frame spans the widget row, and its tiles sit in one sideways-scrolling row with snapping (a focusable, labelled region). Below 1024 px, one company per line. Checked on the month view and Today at 360 and 1280. Lighthouse `/` with a four-listing widget is re-measured, with CLS staying 0 · `apps/web/src/components/widgets/{StocksWidget,StockTile,WidgetStrip}.vue`
- [x] T059 Undo on remove (D7): `useToast` gains a close callback that says whether Undo was pressed. The pending removals sit in a small module outside the view. Every board hides them, and they count toward the cap. The delete is sent when the toast closes without Undo. Fake-timer tests cover expiry, Undo, hovering past six seconds then Undo, an add during the window, and a reload during the window · `packages/ui/src/composables/useToast.ts`, `apps/web/src/views/StocksView.vue`, `apps/web/src/stores/` or `apps/web/src/utils/`
- [x] T060 The tab reloads by itself: a five-minute `GET /stocks/list` while visible, a reload on return, stopped on unmount, skipped while a write is in flight, with no source refresh call · `apps/web/src/views/StocksView.vue`
- [x] T061 e2e for the four changes (tile date, the layout at 360 and 1280 including axe on the scroller, undo, reload). The stocks mock rules hold · `tests/e2e/tests/widgets-stocks*.spec.ts` (2026-12-19: stocks files 20/20 at `--workers=1` against the rebuilt web image, after one rerun of a sign-up `page.goto` timeout; at `--workers=2` the host ran out of memory, 1 GB free)
- [x] T062 Docs: spec.md FR-013 note and new requirements for undo, layout and reload; DESIGN.md widget anatomy and tab undo; CHANGELOG; CLAUDE.md spec 008 line
- [x] T063 Validate locally: lint, typecheck, unit, e2e `ci` and `ci-stocks-failures` at `--workers=2`, Lighthouse `/` and `/stocks`. Then ask Rostom before any push; the visual job stays red until the widget baselines are re-recorded · Done 2026-12-19: lint 0 errors (40 old warnings), typecheck clean, unit web 946/946 and ui 2414/2414. E2e `ci` 263 = 259 passed, 2 flaky, 2 skipped, 0 failed, run at `--workers=1 --retries=1` in seven chunks because the host was short of memory. One flaky was the test browser killed mid-test when Edge was closed; the other, `notion.spec.ts:264`, passes 3/3 alone. `ci-stocks-failures` 6/6. Local Lighthouse (Edge, one seeded user): `/` with a four-listing widget 0.73 / 0.74 / 0.75, CLS 0, a11y 0.99 (T048 local: 73). Without the widget, `/` scores 0.71–0.74, `/settings` 0.80–0.81 (error floor 0.86) and `/stocks` 0.83 (warn floor 0.86). CI at `f1597ce` scored 0.89 / 0.95 / 0.96, and every page is about 0.15 lower locally, so the push's CI run is the real check. Screenshots of `/` and `/stocks` at 360 and 1280 look right, and the scroller's focus ring shows at 1280. `impeccable detect` cannot scan a signed-in route (no cookie option), so the file scans stand. The finish reviewer's one material fix is in: the toast's Undo button is now described by the toast text (WCAG 4.1.3). Its nits are left for Rostom

# Implementation Plan: Stock Charts Widget

**Branch**: `feature/008-stock-charts` | **Date**: 2026-12-04 | **Spec**: [spec.md](./spec.md) | **Research**: [research.md](./research.md)

> **Scale note**: about 32 files across six areas: a new connector, a migration, API services and a job, contracts, a `packages/ui` chart, and web widget wiring. Two spots need care. The first is `source-usage.ts`, which moves from a weather-only pause to a pause per source and must not change weather behaviour. The second is the web store's stale-refresh check, which must never send stocks to the source on page load.

## Summary

Users add a Stocks widget, search US and London listings, and see a year of end-of-day closes as a small line chart for each listing, with periods 1W, 1M, 6M and 1Y. The server fetches closes from EODHD once a day per listing and shares them across users in two new tables. The widget reads only those tables. Prices are exact integers in ten-thousandths of the quote unit (`USD`, `GBP` or `GBX`), computed by a new pure module in `packages/core`. The provider sits behind a `StockSource` interface, with a real client, a fake and fixtures, as the weather and rates sources do. ADR-0012 records the provider as Proposed. The kind ships behind `widgets.stocks`, switched on for Rostom's account only until the licence question is settled (research R1).

## Project Structure

```text
docs/adr/ADR-0012-stock-data-source.md          new: provider decision (Proposed)
docs/runbooks/widgets-stocks.md                 new: key, budget, pause, enabling per user
packages/core/src/stocks/price.ts (+ .test.ts)  new: exact price units, change, percent, format, period slice
packages/core/src/widgets/settings.ts           changed: 'stocks' kind, STOCKS_CAP=4, listings + period validation
packages/contracts/src/widgets.ts               changed: WidgetKind, Widget union, StocksFigures
packages/contracts/src/stocks.ts                new: search query + result schemas
packages/connectors/src/stocks/                 new: index.ts (StockSource, ListingGone), eodhd.ts, fake.ts, fixtures/, eodhd.test.ts
packages/db/migrations/0021_stocks.sql          new: stock_listings, stock_closes, stock_search_cache
packages/db/src/schema.ts, seed.ts              changed: three tables; widgets.stocks and widgets.stocks_paused_until rows
apps/api/src/env.ts, .env.example               changed: STOCKS_API_KEY, STOCKS_API_BASE, STOCKS_DAILY_CALLS
apps/api/src/services/stocks.ts                 new: search (cache, budget), ensureListings, refreshListing
apps/api/src/services/source-usage.ts           changed: pause key per source, cause tag per source
apps/api/src/services/widgets.ts                changed: TYPE_INFO, credentials gate in typesFor/create, ensureListings before insert, patch audit
apps/api/src/services/widget-figures.ts         changed: stocks builder, stocks pause separate from weather
apps/api/src/routes/stocks.ts                   new: GET /stocks/search (10/60 s per user)
apps/api/src/jobs/widgets-stocks-refresh.ts     new: hourly self-re-enqueue, refresh due listings
apps/api/src/jobs/register.ts, widgets-purge.ts changed: register when configured; purge unused listings and old closes
apps/api/src/app.ts, node.ts, worker.ts         changed: wire deps.stocks
packages/ui/src/charts/PriceLine.vue (+ test, story)  new: min-max line chart
apps/web/src/components/widgets/StocksWidget.vue      new: rows, period radios, details table
apps/web/src/components/widgets/ListingPicker.vue     new: 1-char debounced search, multi-pick
apps/web/src/components/widgets/StocksSettings.vue    new: reorder and remove listings
apps/web/src/components/widgets/{WidgetStrip,WidgetFrame,AddWidgetSheet,WidgetSettingsSheet}.vue, widget-summary.ts  changed
apps/web/src/stores/widgets.ts, api/stocks.ts   changed and new: skip stocks in refreshIfStale; search client
infra/mocks/src/stocks.ts, server.ts; infra/docker-compose.yml  new and changed: mock at /stocks
tests/e2e/tests/widgets-stocks.spec.ts          new: ci scenarios with control endpoints
apps/api/test/widgets-stocks*.test.ts           new: shared fetch, budget, capacity, pause, ownership matrix
```

**Structure Decision**: follow spec 003's per-kind touch points and the Open-Meteo connector shape exactly. The only new building blocks are `price.ts`, `PriceLine.vue` and the stocks service and job.

## Call paths

```calls Add a Stocks widget with a new listing
  POST /widgets @ apps/api/src/routes/widgets.ts
~   create() @ apps/api/src/services/widgets.ts
~     typesFor() credentials gate @ apps/api/src/services/widgets.ts
~     validateSettings() @ packages/core/src/widgets/settings.ts
+     ensureListings() **new** @ apps/api/src/services/stocks.ts
+       withinBudget() **new** @ apps/api/src/services/stocks.ts
+       EodhdClient.history() **new** @ packages/connectors/src/stocks/eodhd.ts
+       toUnits() **new** @ packages/core/src/stocks/price.ts
~     recordSourceCall() @ apps/api/src/services/source-usage.ts
```
note: the network fetch runs before the insert transaction; a refused listing aborts the add with its cause.

```calls Show the widget
  GET /widgets @ apps/api/src/routes/widgets.ts
~   figuresFor() @ apps/api/src/services/widget-figures.ts
+     stocks builder (reads stock_listings and stock_closes only) @ apps/api/src/services/widget-figures.ts
~     pausedUntil(source) @ apps/api/src/services/source-usage.ts
+   StocksWidget.vue renders the figures **new** @ apps/web/src/components/widgets/StocksWidget.vue
+     slicePeriod(), periodChange(), formatPrice() **new** @ packages/core/src/stocks/price.ts
+     PriceLine.vue **new** @ packages/ui/src/charts/PriceLine.vue
```

```calls Daily refresh
  runDueJobs() @ apps/api/src/jobs/runner.ts
+   widgets.stocks_refresh **new** @ apps/api/src/jobs/widgets-stocks-refresh.ts
+     dueListings(now) refresh instant per exchange zone **new** @ apps/api/src/services/stocks.ts
+     refreshListing() upsert year, mark gone on ListingGone **new** @ apps/api/src/services/stocks.ts
~   ensureWidgetJobs() @ apps/api/src/jobs/widgets-weather-refresh.ts
```

## States

```states A tracked listing
New: Picked by a user, never fetched. (start) (proposed)
Fresh: Last refresh under 30 hours ago. (proposed) shows widget
Stale: No successful refresh for 30 hours. (proposed) shows widget
Gone: The source no longer returns it. (proposed) shows widget
Purged: Unused for 30 days, removed. (final) (proposed)
New -> Fresh: first fetch on add (proposed)
Fresh -> Stale: refreshes fail for 30 hours (proposed)
Stale -> Fresh: a refresh succeeds (proposed)
Fresh -> Gone: source answers not found (proposed)
Gone -> Purged: no widget uses it for 30 days (proposed)
grid:
New | Fresh | Stale
.   | Gone  | Purged
```
note: Fresh and Stale also reach Purged when no widget uses the listing for 30 days; a failed first fetch refuses the add, so New never persists.

## Screens

```screen widget Stocks widget on the Today page
title: Stocks (new)
list: 1W | 1M | 6M | 1Y (new) (1)
row:
  text: AAPL Apple Inc (new)
  text: $189.43 USD, 3 Dec (new) (2)
  chip: up +0.52 % (new) (3)
text: line chart of daily closes (new) (4)
button: Table (new) (5)
row:
  text: VOD.LSE Vodafone, no longer available (new)
text: End-of-day closes, for information only. Data by EODHD. (new)
```
1: **Period applies to every row.** Chosen locally at once, saved to the widget, works offline.
2: **The unit is always named.** London rows read like "123.45p" or "£1.23".
3: **Direction is never colour alone.** Arrow, sign and the word "up", "down" or "unchanged".
4: **One line per listing, accent colour.** Scaled from the period's low to its high.
5: **Native disclosure.** Opens the dates and closes the chart draws, as published, not adjusted for splits or dividends (T047).

## Constitution Check

| Principle | Assessment |
|---|---|
| I. Test-First | PASS. Each task starts with its failing test: unit and fast-check for `price.ts`, contract tests over shared fixtures, API tests on Testcontainers including the ownership matrix for `/stocks/search` and stocks widgets, and e2e `ci` with the mock. |
| II. One Codebase, Two Runtimes | PASS. The client is plain `fetch`, time zones use `Intl`, and there is no new dependency. `WorkersBindings` gets the three keys. The job registers in both entries through `registerAllJobs`. |
| III. Money Is Exact | PASS. Prices are integers in ten-thousandths with one proven rounding at the trust boundary (R3). Chart geometry floats are display coordinates only. |
| IV. Every User Is an Island | PASS. The shared tables hold no user data. Widgets stay owner-scoped, export lists settings only, and settings changes are audited (R11). |
| V. Decide Once, Write It Down | PASS with a flag. The provider and the paid-or-free question are owner decisions. Both were asked, and defaults were taken after the agreed ten-minute wait. ADR-0012 is Proposed, and `widgets.stocks` stays off for everyone except Rostom until he accepts it. A CHANGELOG line ships. |
| VI. Simplicity and Finished Surfaces | PASS. The work is one interface required by Principle II's fake and contract rule, native `<details>` and radios, and one new chart. The kind is behind its own flag, and every state (skeleton, empty, stale, error by cause, unavailable, gone) is designed. |

Re-checked after Phase 1 design: no change.

# Research: Stock Charts Widget (spec 008)

Phase 0 for `plan.md`. Each entry is a decision, why, and what was rejected. Provider facts come from a web check of each provider's pricing and terms pages on 2026-12-04. Code facts come from four read-only passes over the widget, provider, web and chart code.

## R1. Data source: EODHD, free tier, owner-only until licensed (default, not an owner decision)

**Decision**: EODHD (`https://eodhd.com/api`) behind a `StockSource` interface. It runs on the free tier with an API key. `widgets.stocks` is switched on for Rostom's account only until he settles the licence, by EODHD's written confirmation or a paid plan. This is option A of the question asked on 2026-12-04. Nobody answered within ten minutes, so it was taken by default. ADR-0012 records it as **Proposed**.

**Rationale**: the deciding fact is licensing, not rate limits. Twelve Data, Alpha Vantage, Marketstack, Financial Modeling Prep, Finnhub and Tiingo all state that their free tiers are for personal, internal or non-display use. Showing prices to an app's users needs their business plans. EODHD is the only candidate that covers both US listings (`AAPL.US`) and London listings (`VOD.LSE`) on one API, and its terms do not plainly forbid this use. Its free tier allows 20 calls a day, which fits one person's widget, and the capacity rule (FR-016) enforces it.

**Alternatives considered**: a paid EODHD plan now (about $20 a month), which settles both licence and volume but spends money Rostom has not approved. Twelve Data Grow (about $29 a month), which is licensed for display and has a batch quote, but London coverage on that plan is unconfirmed. Stooq is keyless CSV, but no terms page could be found. Yahoo's unofficial endpoints break Yahoo's terms. Finnhub and Tiingo free tiers are US-only.

**Unverified, to confirm with a real key** (owner task): that London prices come back in pence with search `Currency` set to `GBX`, the exact body of a 404 for an unknown ticker, and the 402 body when the daily cap is hit. US fixtures can be recorded with EODHD's public `demo` key (it serves `AAPL.US` and a few others). London fixtures are hand-written from the documented shapes until a real key records them.

## R2. Endpoints and error mapping

**Decision**: two calls, auth by the `api_token` query parameter, always `fmt=json`:

- Search: `GET /search/{query}?type=stock&limit=15`. It returns `Code`, `Exchange`, `Name`, `Type`, `Country`, `Currency`. Keep only `Exchange` `US` or `LSE`, `Type` `Common Stock` or `ETF`, and `Currency` `USD`, `GBP` or `GBX`.
- History: `GET /eod/{CODE}.{EXCHANGE}?from=<today-370d>&to=<today>&period=d`. It returns `[{date, open, high, low, close, adjusted_close, volume}]`.

These HTTP statuses map to the existing error classes: 402 (daily quota) becomes `SourcePaused` until the next 00:00 UTC; 429 becomes `SourcePaused` until the time in `Retry-After`; 404 on `/eod` becomes a new `ListingGone`; 401 and other non-OK responses or network failures become `SourceError`. Timeout is 5 s, as for Open-Meteo.

**Rationale**: one history call returns a whole year, and EODHD charges a call per request, not per row. So the daily refresh re-fetches the year in one call (R6).

**Alternatives considered**: EODHD's bulk last-day endpoint. It returns a whole exchange at once, its call cost on the free tier is unverified, and it doesn't fit a 20-call day.

## R3. Prices are exact integers, not `Money`

**Decision**: a new pure module, `packages/core/src/stocks/price.ts`. A price is an integer count of ten-thousandths of its quote unit, and the unit is `USD`, `GBP` or `GBX`. Every change, percentage, high and low uses integer arithmetic. A percentage is rounded half away from zero to 0.01 %, from integer basis points. The source's JSON number is converted once, at the trust boundary, with `Math.round(n * 10_000)`. It is guarded to finite, positive and below 10^11, and a fast-check property proves it exact for every decimal with up to four places in range. Display shows two decimals, or up to four when the price is below one unit. `GBX` formats as `123.45p`, `GBP` as `£1.23`, and `USD` as `$1.23 USD`, so the unit is always named.

**Rationale**: `Money` rejects zero, which is an "unchanged" change. Its exponent type is `0 | 2 | 3`, so it cannot hold four decimals, and it has no pence unit. Bending `Money` would weaken the expense ledger's invariants. Prices are not ledger money, but Principle III's rule of exact integers still applies to them.

**Alternatives considered**: adding `GBX` and an exponent of 4 to `CURRENCIES`. That leaks a stock-only unit into the expense currency list and the currency picker. Asking for CSV (`fmt=csv`) to parse decimal text: it is exact as well, but JSON keeps fixtures and the contract test simpler, and the single rounding at the boundary is proven by a property test.

## R4. Published closes for the series

**Decision** (reversed 2026-12-18, T047): store and chart the published `close`, as FR-009 says. The table caption says "published closes, not adjusted for splits or dividends". The first decision, `adjusted_close`, was taken here during planning without Rostom; converge flagged it against FR-009, and Rostom chose published closes.

**Rationale**: the figures match what a broker or newspaper shows for each day, and FR-009 and SC-002 are written against published closes. The cost is that a split shows as a step (a 4-for-1 split looks like a 75 % fall), accepted by Rostom and recorded in ADR-0012.

**Alternatives considered**: `adjusted_close`, which hides splits but changes past closes after every dividend; storing both, which doubles the storage for no requirement.

## R5. Storage: two shared tables and one search cache

**Decision**: migration `0020_stocks.sql` (renamed `0021_stocks.sql` on 2026-12-19: spec 009 merged first with its own 0020, PRs merged in the order #59, #60, #61), hand-written like 0012 to 0019:

- `stock_listings` holds `id` (for example `VOD.LSE`), ticker, exchange, name, unit, `last_ok_at`, `last_attempt_at`, `gone_at` and `last_used_at`.
- `stock_closes` holds `listing_id`, `trade_date` and `close_units` (bigint), with primary key (`listing_id`, `trade_date`), on-delete cascade from `stock_listings`.
- `stock_search_cache` holds the normalised query, a jsonb result list and `fetched_at`, and is reused for 7 days.

None of them has a user column, so the shared data holds no user data (FR-010). Widget settings in the existing `widgets.settings` jsonb hold `{ listings: string[] (0..4), period: '1W'|'1M'|'6M'|'1Y' }`. The `widgets.kind` column is text, so `stocks` needs no schema change there.

**Rationale**: this mirrors `fx_rates`, `weather_readings` and `geocode_cache`. The search cache stretches a 20-call day.

**Alternatives considered**: a jsonb series per listing in one row. It's cheaper to write but can't be pruned by date or checked by a primary key.

## R6. Refresh: one call per listing per day, after the close

**Decision**: a job, `widgets.stocks_refresh`, re-enqueues itself hourly, as `rates.warm` does. A run refreshes each listing that some widget references, provided its `last_attempt_at` is earlier than today's refresh instant and the current time is past that instant. The refresh instant is the exchange close plus three hours in the exchange's zone: 16:00 `America/New_York` plus 3 h for `US`, 16:30 `Europe/London` plus 3 h for `LSE`, computed with `Intl` (no dependency). It runs every day, weekends included. A weekend call returns Friday's close and keeps the 30-hour stale rule true without a holiday calendar (FR-013). A refresh re-fetches the year and upserts it. A listing that has never been fetched is fetched inline when the widget is created or patched, before the transaction (FR-011, FR-015). Page loads and `POST /widgets/refresh` never call the source (FR-010). The web store's "refresh if older than an hour" check also skips stocks.

**Rationale**: this gives exactly one call per listing per day, so 50 users on three listings make three calls (SC-003). Seven calls a week instead of five buys the simple stale rule.

**Alternatives considered**: weekday-only refresh, which turns weekends stale under a 30-hour rule. A cron at a fixed UTC time, which drifts against BST and EDT.

## R7. Daily budget, capacity and pause

**Decision**: one optional variable, `STOCKS_DAILY_CALLS`, defaulting to 20 (the free tier). It changes only with a plan change. Today's calls are read from the existing `widget_source_usage` row for source `eodhd`. A call is made only while that count is under the budget; otherwise the client reports `SourcePaused` until 00:00 UTC. The capacity rule (FR-016) lets the number of tracked listings be at most `floor(budget * 0.7)`, which is 14 of 20. The other 30 % is left for searches and first fetches. The pause generalises `source-usage.ts` from one hard-wired weather key to a key per source: `widgets.weather_paused_until` stays, and `widgets.stocks_paused_until` is added. `emitSourceSummary` tags a cause per source instead of by `open_meteo` prefix. A pause is written to the operator log as `stocks.quota_pause` (FR-014).

**Rationale**: counting before calling is the only way a 20-call cap is never overrun. Reusing the usage table keeps one place to look.

**Alternatives considered**: a capacity constant with no override. Plan B or C would need a code change just to raise the number.

## R8. Credentials gate

**Decision**: `STOCKS_API_KEY` and `STOCKS_API_BASE` are optional single keys in `envObjectSchema`. They are copied in `WorkersBindings` and listed in `.env.example`. With no key, `deps.stocks` is undefined: `typesFor` reports `stocks` disabled, which hides it from the add list (FR-017). Figures report `unavailable`, `GET /stocks/search` answers `503 feature_unavailable`, and the refresh job is not registered. The key is sent only in the query string to the configured base, and the client never logs a URL.

**Rationale**: this follows the "register only if configured" pattern of Notion and the feedback digest.

## R9. Figures payload and per-listing state

**Decision**: `GET /widgets` returns stocks figures with `period` and `listings[]`. Each listing carries `id`, `ticker`, `exchange`, `name`, `unit`, `status` (`ok`, `stale` or `gone`), `asOf` (the latest trade date), `fetchedAt` and `closes` (a year of `[date, units]` pairs). The browser slices the period, so the period switch works offline. The widget-level state is `stale` if any listing is stale, and its cause comes from the source status. The per-row "no longer available" lives in `status`. About 250 closes for each of four listings is under 25 KB of JSON.

**Rationale**: the widget frame has one state and one `asOf`. Per-row truth has to sit in the figures (reader 1 and reader 2 findings).

## R10. Chart and controls

**Decision**: a new `packages/ui/src/charts/PriceLine.vue`. It scales from min to max, draws a flat series across the middle, and draws no line for a single close. It strokes with the accent, has `role="img"` with an `aria-label` from the caller, and has formatters injected from the caller, as `YearBars` has. Geometry uses floats; those are display coordinates, not prices. The table view is a native `<details>` per listing, which is keyboard and screen-reader ready. The period control is a native radio group styled as pills: arrow keys come free, and the choice applies locally at once, then saves through `patch`. Listing order and removal live in the settings sheet. Phones get a one-line summary for the first listing ("AAPL $189.43 USD ▲ +0.52 %, +3 more").

**Rationale**: `TrendSparkline` is anchored at zero and month-only, so a share moving between 120 and 125 would draw flat. Native elements are the first rung that works.

**Alternatives considered**: extending `TrendSparkline` with props, which changes a component used by the month view's visual baselines. `Tabs.vue` for the table toggle, which implies a tabpanel structure the widget does not have.

## R11. Audit on settings changes

**Decision**: `widgets.patch()` writes a `widget.updated` audit row with the widget id and changed keys only, for every kind (FR-020).

**Rationale**: it's one line in the shared path. Spec 003's audit list (add, remove, reorder) never covered settings changes, and that gap is harmless to close for every kind.

## R12. e2e mock

**Decision**: `infra/mocks/src/stocks.ts`, mounted at `/stocks` in `infra/mocks/src/server.ts` and backed by `StocksFake`. Its `/__control/stocks/*` endpoints fail, pause or delist listings. Compose sets `STOCKS_API_BASE: http://mocks:4000/stocks` and a dummy key, matching the Open-Meteo mock.

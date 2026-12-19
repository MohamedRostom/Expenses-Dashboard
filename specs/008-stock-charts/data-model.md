# Data Model: Stock Charts Widget (spec 008)

Every price is an integer count of ten-thousandths of its quote unit ("units"). For example, $189.43 is `1894300` with unit `USD`, and 123.45p is `1234500` with unit `GBX`. Dates are ISO `YYYY-MM-DD` trading dates in the exchange's own calendar. Instants are `timestamptz`.

## Shared store (migration `0021_stocks.sql`, numbered 0020 until spec 009 merged first, no user columns)

### `stock_listings`

| Column | Type | Rule |
|---|---|---|
| `id` | text PK | `{CODE}.{EXCHANGE}`, for example `AAPL.US` or `VOD.LSE`; the exchange is `US` or `LSE` |
| `ticker` | text not null | the source's `Code` |
| `exchange` | text not null | check in (`US`, `LSE`) |
| `name` | text not null | the source's `Name`, at most 200 chars |
| `unit` | text not null | check in (`USD`, `GBP`, `GBX`) |
| `last_attempt_at` | timestamptz null | set on every refresh attempt; at most one attempt per refresh instant |
| `last_ok_at` | timestamptz null | set when a refresh stores closes |
| `gone_at` | timestamptz null | set when the source answers not found; cleared if it returns again |
| `last_used_at` | timestamptz not null | bumped by the refresh job for each listing a widget references |

### `stock_closes`

| Column | Type | Rule |
|---|---|---|
| `listing_id` | text FK → `stock_listings.id` on delete cascade | |
| `trade_date` | date | PK with `listing_id` |
| `close_units` | bigint not null | the published `close` from the source (ADR-0012, T047), converted once with `toUnits`; check > 0 |

A refresh upserts the source's last 370 days. The purge deletes rows older than 400 days.

### `stock_search_cache`

| Column | Type | Rule |
|---|---|---|
| `query` | text PK | trimmed, lower-cased, at most 40 chars |
| `results` | jsonb not null | array of `ListingResult` (below), already filtered to US and LSE |
| `fetched_at` | timestamptz not null | reused for 7 days, then refetched |

### `flags` rows (seed)

`widgets.stocks` is the operator switch: on by default in dev and CI, off in production, on per user with `pnpm flags set widgets.stocks --user <email> on`. `widgets.stocks_paused_until` is a value row holding an ISO deadline or null, like `widgets.weather_paused_until`.

### `widget_source_usage` / `widget_source_state` *(existing)*

A new source key, `eodhd`, has its own daily call count, which drives the budget (`STOCKS_DAILY_CALLS`, default 20), and its own failure streak.

## Per-user data (existing `widgets` table)

### Stocks widget settings (`widgets.settings` jsonb, kind `stocks`)

```ts
{ listings: string[]   // 0..4 listing ids, unique, in display order
  period: '1W' | '1M' | '6M' | '1Y' }   // default '1M'
```

Validation, in `validateSettings`: every id matches `^[A-Z0-9.\-]{1,20}\.(US|LSE)$`, there are no duplicates, there are at most `STOCKS_CAP = 4`, the period is one of the four, and no other keys are allowed. A new id must exist in `stock_listings` or be fetchable at add time (FR-015). Capacity (FR-016): if the id is untracked and the tracked count is already at least `floor(STOCKS_DAILY_CALLS * 0.7)`, the request is refused with `409 limit_reached` and `details.reason = 'stocks_capacity'`.

## Wire shapes (`packages/contracts`)

### `ListingResult` (search)

```ts
{ id: 'VOD.LSE', ticker: 'VOD', exchange: 'US' | 'LSE', name: 'Vodafone Group PLC', unit: 'USD' | 'GBP' | 'GBX' }
```

`GET /stocks/search?q=<1..40 chars>` returns `{ results: ListingResult[] }` (at most 15). Its errors are `422 validation_failed` (empty or too long), `429 rate_limited` (more than 10 per 60 s per user), `503 feature_unavailable` (no key), `503 source_paused` and `502 source_unreachable`.

### `StocksFigures` (inside `GET /widgets`, kind `stocks`)

```ts
{ period: '1W' | '1M' | '6M' | '1Y',
  attribution: 'EODHD',
  listings: Array<{
    id: string, ticker: string, exchange: 'US' | 'LSE', name: string, unit: 'USD' | 'GBP' | 'GBX',
    status: 'ok' | 'stale' | 'gone',
    asOf: string | null,          // latest trade_date
    fetchedAt: string | null,     // last_ok_at
    closes: Array<[string, number]>   // [trade_date, close_units], oldest first, up to 1 year
  }> }
```

The widget-level `state` is `unavailable` when the flag is off or no key is set. It is `empty` with no listings, `stale` when any listing is stale, and `ready` otherwise. `cause` is `source_limit_reached` while the stocks pause is active, and `source_unreachable` when the `eodhd` failure streak has reached 3 or more. The widget-level `asOf` is the newest `asOf` across listings.

## Derived figures (`packages/core/src/stocks/price.ts`, pure)

- `toUnits(n: number): number` rounds `n` to the nearest ten-thousandth, once. It throws unless the result is finite and between 1 and 10^15 units.
- `slicePeriod(closes, period, today)` returns the closes on or after `today − {7, 30, 182, 365} days`. If history is shorter, it returns all of it, and `start` is the first date.
- `change(from, to)` returns `{ units: to − from, bp: round half away from zero ((to − from) × 10000 / from), direction: 'up' | 'down' | 'unchanged' }`.
- `periodStats(slice)` returns `{ first, last, high, low, change }`. A single close gives a null change.
- `formatPrice(units, unit)` shows two decimals, or up to four (trailing zeros trimmed to two) below 10 000 units. `GBX` renders as `123.45p`, `GBP` as `£1.23`, `USD` as `$1.23 USD`. `formatPercent(bp)` renders `+0.52 %`.

## Listing status transitions

`ok → stale` when `now − last_ok_at > 30 h`, and back to `ok` on the next stored refresh. `ok`/`stale → gone` when the source answers 404; `gone → ok` if a later refresh succeeds. Any status leads to deletion when no widget references the listing and `last_used_at` is older than 30 days (purge job), and its closes cascade away.

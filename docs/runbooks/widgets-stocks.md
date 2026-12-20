# Stocks widget source (spec 008)

The Stocks widget reads end-of-day closes from EODHD (ADR-0012). The server fetches each tracked listing at most once a day and shares the closes with every user who tracks it, so the call count grows with listings, not users. Since 2026-12-19 the widget is on for every user in every environment (ADR-0012 amendment), although EODHD has not yet confirmed the free tier may serve a multi-user app.

## Getting a key and turning it on

1. Sign up for a free account at eodhd.com and copy the API token from the account page. The free tier allows 20 calls a day per key. Each environment counts its own budget, so each environment gets its own key (Rostom, 2026-12-19): one for previews, one for staging, one for production. Sharing one key across them lets heavy use in one environment spend another's calls and pause it with a 429.
2. Store it as the repo secrets `STAGING_STOCKS_API_KEY` and `PRODUCTION_STOCKS_API_KEY`; `deploy-staging.yml` and `deploy-fly.yml` copy them onto the apps on each deploy (or set it directly: `fly secrets set STOCKS_API_KEY=<token> -a ros-desk-staging`). For PR previews, store it once as the repo secret `PREVIEW_STOCKS_API_KEY` (`gh secret set PREVIEW_STOCKS_API_KEY`); `deploy-preview.yml` copies it onto each preview app, where `FLAGS_ON=all` already switches `widgets.stocks` on. On Cloudflare, `wrangler secret put STOCKS_API_KEY`. Without the key the API never registers the stocks kind, the `/stocks/*` routes or the `widgets.stocks_refresh` job (FR-017), so a missing key switches the whole feature off.
3. Leave `STOCKS_API_BASE` unset (it defaults to `https://eodhd.com/api`) and `STOCKS_DAILY_CALLS` at its default of 20.
4. Nothing to switch on: migration 0021 sets `widgets.stocks` on for everyone. To switch it off for one account, `pnpm flags set widgets.stocks --user <email> off` with `DATABASE_URL` pointing at the target environment.

## How the budget works

Every call to EODHD (a search or a year of closes) is counted in `widget_source_usage` before it is made, and none is made once the day's count reaches `STOCKS_DAILY_CALLS`. Tracked listings may use at most 70 % of the budget, so adding a listing nobody tracks yet is refused with "can't be added right now" once that share is reached (FR-016); listings already tracked can always be added. Searches are cached for seven days.

The `widgets.stocks_refresh` job runs hourly. It refreshes each tracked listing once a day, three hours after its exchange closes (16:00 New York for US, 16:30 London for LSE), weekends included, and marks a listing "no longer available" when EODHD answers 404, keeping its last closes. The daily `widgets.purge` job removes listings no person's list has held for 30 days and closes older than 400 days.

## Per-person list and its cap

Each person keeps one list on the Stocks tab, with at most `STOCKS_MAX_LISTINGS` companies. Empty or unset means 15; any other value must be a positive whole number, or the app refuses to start. Set it with `gh variable set STOCKS_MAX_LISTINGS --body 15`. The deploy workflows copy it onto staging, production and previews only when it is non-empty, and it takes effect on the next deploy. Once the value is a Fly secret, clearing the repository variable does not bring 15 back: run `flyctl secrets unset STOCKS_MAX_LISTINGS -a <app>` as well. Keeping it within 15 to 20 is recommended: that figure is guidance from `specs/008-stock-charts/stocks-tab-design.md`, not from EODHD documentation checked in this repo. Lowering it never trims anyone's list: existing lists stay and only adding is refused with `list_full`. Cloudflare carries no `STOCKS_*` variables until the cut-over, so Workers use 15.

## When the source pauses

A 402 or 429 from EODHD writes a deadline into the `flags` row `widgets.stocks_paused_until` (the next 00:00 UTC, or the `Retry-After` value) and an audit row with action `stocks.quota_pause`. While it is in force no call is made, search says the source is paused, and widgets keep their last closes with "Data source limit reached. Showing the last reading." After three failed calls in a row widgets say "Data source unreachable. Showing the last reading." instead. The pause lifts itself at the deadline.

To lift it early, only after EODHD confirms the limit is reset, clear the value with SQL against the environment's database (`pnpm flags set` changes only booleans):

```sql
UPDATE flags SET value = NULL WHERE key = 'widgets.stocks_paused_until';
```

## After a plan change

When a paid plan raises the limit, set `STOCKS_DAILY_CALLS` to the plan's daily calls (`fly secrets set STOCKS_DAILY_CALLS=<n> -a <app>`; on Cloudflare a `[vars]` entry in `infra/cloudflare/wrangler.toml`) and redeploy. The 70 % share for tracked listings scales with it. Record the plan in ADR-0012.

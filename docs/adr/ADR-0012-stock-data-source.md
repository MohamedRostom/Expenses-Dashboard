# ADR-0012: EODHD as the stock price source, owner-only until licensed

**Status:** Accepted 2026-12-05. Amended 2026-12-19 (on for everyone).
**Date:** 2026-12-04
**Deciders:** Rostom (owner).
**Relates to:** ADR-0002 (providers), ADR-0005 (weather source, same shape), ADR-0010 (in-process cache), `specs/008-stock-charts/spec.md`, `specs/008-stock-charts/research.md` R1–R2

## Context

Spec 008 adds a Stocks widget: end-of-day closes for US and London listings, charted over 1W, 1M, 6M and 1Y. Principle V makes the choice of provider, and any spending, the owner's decision. Principle II requires plain `fetch` on both Fly.io and Cloudflare Workers. The server fetches each tracked listing once a day and shares the result across users, so the call count scales with listings, not users.

A check of current pricing and terms pages on 2026-12-04 found that licensing, not rate limits, decides this. Twelve Data, Alpha Vantage, Marketstack, Financial Modeling Prep, Finnhub and Tiingo all restrict their free tiers to personal, internal or non-display use. Showing prices to an app's users needs their business plans. Finnhub's and Tiingo's free tiers are also US-only. Stooq has no terms page that could be found, and Yahoo's unofficial endpoints break Yahoo's terms.

## Decision

Use EODHD (`https://eodhd.com/api`), with the key in the `api_token` query parameter: `GET /search/{q}` for symbol search and `GET /eod/{CODE}.{US|LSE}` for daily history. It is the only candidate that covers both US and London listings on one API, and its terms do not plainly forbid server-side caching and display for this use.

Run it on the **free tier** (20 calls a day). Switch `widgets.stocks` on **for Rostom's account only** (`pnpm flags set widgets.stocks --user <email> on`), which is personal use under any reading of the terms. The budget (`STOCKS_DAILY_CALLS`, default 20) is counted before every call. Tracked listings are capped at 70 % of it, and a 402 or 429 pauses the source as the weather source is paused.

Every figure is computed from EODHD's published `close`, not its `adjusted_close` (Rostom, 2026-12-18, T047). The table caption says the closes are not adjusted for splits or dividends.

This was option A of three put to Rostom on 2026-12-04. It was applied by default after ten unanswered minutes, and Rostom confirmed it on 2026-12-05 ("keep the free tier"), rejecting a paid EODHD plan (about $20 a month) and Twelve Data Grow (about $29 a month) for now.

## Before switching it on for everyone

One of these must be true, and recorded here, before `widgets.stocks` is switched on for anyone but Rostom:

1. EODHD confirms in writing that a free-tier key may serve a public multi-user app with server-side daily caching (support@eodhistoricaldata.com), or
2. a paid EODHD plan is bought (about $20 a month per the research), and `STOCKS_DAILY_CALLS` is raised to its limit, or
3. the source is swapped behind `StockSource` (Twelve Data Grow, about $29 a month, is the runner-up, but its London coverage is unconfirmed), with a new ADR.

## Amendment 2026-12-19: on for everyone

Rostom decided on 2026-12-19 to switch `widgets.stocks` on for every user in preview, staging and production, before any of the three conditions above held, accepting that EODHD has not confirmed a free-tier key may serve a multi-user app. Migration 0021 sets the flag's `default_on` to true; a per-user override can still switch it off. Condition 1, an email to EODHD support, costs nothing and would settle the licensing question.

The budget is unchanged: each environment counts its own 20 calls a day, shared by all its users, so together they track about 14 listings plus searches. Once that share is used, adding a listing nobody tracks yet is refused (FR-016). EODHD counts calls per key, so each environment has its own key (Rostom, 2026-12-19, chosen over splitting one key's 20 calls with `STOCKS_DAILY_CALLS`): `PREVIEW_STOCKS_API_KEY`, `STAGING_STOCKS_API_KEY` and `PRODUCTION_STOCKS_API_KEY` each hold a different key.

## Amendment 2026-12-19: one list per person, capped

Each person's listings live in one list (`stock_list_entries`, migration 0022), managed on the Stocks tab, not in widget settings. The list is capped by `STOCKS_MAX_LISTINGS`, default 15 (Rostom's choice, plan T049). 15 sits inside the 15 to 20 per request that the Stocks tab design note gives as guidance, not a hard limit (not checked against EODHD's documentation in this repo), and is close to the 14 listings the 70 % budget share can track at 20 calls a day. Lowering the cap keeps existing lists: only adding is refused, with `list_full`.

## Consequences

- No money is spent now. The widget works for one person within 20 calls a day (14 listings plus searches).
- London prices arrive in pence (`GBX`) for most shares. Pence is a quote unit separate from `Money`, so the expense currency list is untouched.
- Fixtures for London listings are hand-written from EODHD's documented shapes until a real key records them (an owner task). US fixtures come from EODHD's public `demo` key.
- The `StockSource` interface keeps a provider swap to one client file, its fake and fixtures.
- Revisit before any monetisation, as with ADR-0005.
- Published closes match what a broker or newspaper shows for each day, but a split appears as a step in the line (a 4-for-1 split looks like a 75 % fall) and a period that spans one reports that step as its change. Rostom accepted this on 2026-12-18. Switching to adjusted closes is one field in `mapHistory`; the refresh re-fetches the whole year, so stored rows follow the next day.

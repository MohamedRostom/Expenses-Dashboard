# ADR-0012: EODHD as the stock price source, owner-only until licensed

**Status:** Proposed. The provider was chosen **by default**, not by the owner (see Decision).
**Date:** 2026-12-04
**Deciders:** pending Rostom (owner). The default was taken by the agent after a 10-minute unanswered question.
**Relates to:** ADR-0002 (providers), ADR-0005 (weather source, same shape), ADR-0010 (in-process cache), `specs/008-stock-charts/spec.md`, `specs/008-stock-charts/research.md` R1–R2

## Context

Spec 008 adds a Stocks widget: end-of-day closes for US and London listings, charted over 1W, 1M, 6M and 1Y. Principle V makes the choice of provider, and any spending, the owner's decision. Principle II requires plain `fetch` on both Fly.io and Cloudflare Workers. The server fetches each tracked listing once a day and shares the result across users, so the call count scales with listings, not users.

A check of current pricing and terms pages on 2026-12-04 found that licensing, not rate limits, decides this. Twelve Data, Alpha Vantage, Marketstack, Financial Modeling Prep, Finnhub and Tiingo all restrict their free tiers to personal, internal or non-display use. Showing prices to an app's users needs their business plans. Finnhub's and Tiingo's free tiers are also US-only. Stooq has no terms page that could be found, and Yahoo's unofficial endpoints break Yahoo's terms.

## Decision

Use EODHD (`https://eodhd.com/api`), with the key in the `api_token` query parameter: `GET /search/{q}` for symbol search and `GET /eod/{CODE}.{US|LSE}` for daily history. It is the only candidate that covers both US and London listings on one API, and its terms do not plainly forbid server-side caching and display for this use.

Run it on the **free tier** (20 calls a day). Switch `widgets.stocks` on **for Rostom's account only** (`pnpm flags set widgets.stocks --user <email> on`), which is personal use under any reading of the terms. The budget (`STOCKS_DAILY_CALLS`, default 20) is counted before every call. Tracked listings are capped at 70 % of it, and a 402 or 429 pauses the source as the weather source is paused.

This was option A of three put to Rostom on 2026-12-04. He did not answer within ten minutes, so it was applied by default under his standing instruction. It is not his decision until he accepts this ADR.

## Before switching it on for everyone

One of these must be true, and recorded here when this ADR is accepted:

1. EODHD confirms in writing that a free-tier key may serve a public multi-user app with server-side daily caching (support@eodhistoricaldata.com), or
2. a paid EODHD plan is bought (about $20 a month per the research), and `STOCKS_DAILY_CALLS` is raised to its limit, or
3. the source is swapped behind `StockSource` (Twelve Data Grow, about $29 a month, is the runner-up, but its London coverage is unconfirmed), with a new ADR.

## Consequences

- No money is spent now. The widget works for one person within 20 calls a day (14 listings plus searches).
- London prices arrive in pence (`GBX`) for most shares. Pence is a quote unit separate from `Money`, so the expense currency list is untouched.
- Fixtures for London listings are hand-written from EODHD's documented shapes until a real key records them (an owner task). US fixtures come from EODHD's public `demo` key.
- The `StockSource` interface keeps a provider swap to one client file, its fake and fixtures.
- Revisit before any monetisation, as with ADR-0005.

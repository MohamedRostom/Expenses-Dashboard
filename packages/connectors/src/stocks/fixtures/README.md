# Stocks (EODHD) fixtures

Same `{request, response}` envelope as the open-meteo fixtures. No `api_token` is stored anywhere.

Recorded (2026-12-04, public `demo` key, last 40 trading days kept):

- `history-aapl.json`: `/eod/AAPL.US`, daily.

Hand-written from the documented shape (the demo key answers 403 on `/search`, and carries no London data):

- `search-apple.json`, `search-vod.json`, `search-many.json`, `search-empty.json`: search results, including non-US/LSE exchanges, a fund and a EUR listing that must be filtered out.
- `history-vod-lse.json`: VOD.LSE in GBX (pence), spanning a weekend (Fri 2026-11-27 to Mon 2026-11-30).
- `history-penny-us.json`: a sub-dollar US share (four-decimal prices).
- `history-vwrl-lse.json`: VWRL.LSE, an ETF quoted in pounds (GBP), spanning the UK summer bank holiday (Mon 2026-08-31).
- `history-402.json`, `history-429.json` (with `retry-after: 120`), `history-404.json`: error answers.

Owner task: the London (`LSE`) and GBP ETF shapes must be re-recorded with a real EODHD key, and `/search` re-recorded too, before the contract is called verified.

Also hand-written (spec 008 T042, so the e2e can reach the four-listing cap and add four listings by company name): `search-more.json` (Microsoft Corporation, Barclays PLC) with `history-msft-us.json` (MSFT.US, USD) and `history-barc-lse.json` (BARC.LSE, pence/GBX). Each holds weekday closes from 2025-12-04 to 2026-12-03 (the day AAPL's recording ends), from a seeded random walk, not real prices.

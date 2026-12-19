# Stocks tab and compact Stocks widget (spec 008 follow-up)

**Date:** 2026-12-19
**Owner decisions:** Rostom, 2026-12-19, in the 008 session.
**Ships on:** `feature/008-stock-charts` (PR #61), before it merges. After the work lands, rebase onto the latest `origin/main`, push with `--force-with-lease` and watch the pipeline (Rostom).

## Intent

The Stocks widget is doing two jobs on the month view: a glance at prices and a full chart reader. Rostom wants the glance to stay on the month view and the reading to move to its own place. The month view widget shows only each company's last price; a new **Stocks** tab in the nav holds one panel per company with the chart, the period picker and the figures. A person keeps one list of companies, managed on the tab, and every Stocks widget shows that list.

## Decisions (Rostom's)

1. **A Stocks tab** is a new nav item. DESIGN.md and ADR-0008 already allow a fifth item (d6ce4ba): Month, Year, Today, Stocks, Settings, with Stocks shown when the feature is on.
2. **The widget shows only the last price** for each company on the list.
3. **Panels sit side by side, at most four per row**; a fifth company starts a new row. New companies are added at the end.
4. **The cap on companies per person** is the most the free EODHD key takes in one request, and it is set by a pipeline variable. EODHD's live endpoint takes several tickers per request and recommends 15 to 20 (guidance, not a hard limit; each ticker still costs one of the 20 daily calls). Default **15**.
5. **Data approach: daily closes only** (option 1). The server keeps fetching each company's year of closes once a day; the widget's last price is the latest stored close; the browser gets everything it needs in one request. No live-price calls.
6. **One list per person, managed on the tab** (option 1). The list leaves the widget's settings.
7. **Only the weather widget can be duplicated** (different cities). Every other kind is limited to one per person.

## Goals

- The month view widget reads in a glance: name, last close, change since the previous close, for up to the cap.
- The tab shows every company on the list as a panel: last close, change over the chosen period, the price line, high and low, and the table of closes (the chart's table view stays available, as for every chart).
- Opening the month view or the tab costs no EODHD call, and each page loads its stock data in one API request.
- Adding a company is done on the tab, with the existing search.

## Non-goals

- Live or intraday prices, and any batching of EODHD requests (option 1 keeps one history call per company per day).
- Reordering companies (they stay in the order added; remove and re-add to move one).
- A period per panel (one period picker for the whole tab).
- Raising the 20-call budget or changing the 70 % share for tracked listings (FR-016 still refuses a listing nobody tracks yet once the share is used).

## Anti-goals

- Any request to EODHD triggered by a page view.
- A second list per person, or a widget that silently shows something other than the tab's list.
- Deleting anyone's existing widgets to enforce the new duplicate rule.

## Constraints

- **Budget.** 20 calls a day per environment and key; tracked listings may use 70 % (14). A per-person cap of 15 can still meet the FR-016 refusal first; that message stays as it is.
- **Cap plumbing.** A GitHub Actions repo variable `STOCKS_MAX_LISTINGS` (a variable, not a secret). `deploy-preview.yml`, `deploy-staging.yml` and both jobs of `deploy-fly.yml` pass it to the app as the env var `STOCKS_MAX_LISTINGS`. In `apps/api/src/env.ts` it is optional; empty or unset means 15, anything else must be a positive integer or the app refuses to start. The API enforces it and tells the web the number, so the UI never hard-codes it. `STOCKS_CAP = 4` in `packages/core/src/widgets/settings.ts` goes away (validation takes the cap as a parameter or moves to the API). `.env.example` lists the variable.
- **Feature switch.** No new flag: the tab, its nav item and the widget all sit behind `widgets.stocks` (on by default since migration 0021) and behind `STOCKS_API_KEY` being set (FR-017). With either off, the nav item is hidden and `/stocks` redirects to the month view.
- **Migrations.** Hand-written, like 0012 onward. A new migration (0022) after `0021_stocks`, with a journal `when` above 1793100000000 so drizzle applies it after 0021 everywhere (drizzle skips any `when` older than the last one applied). The shared preview database already has 0021 applied, so 0021 must not be edited.
- **Design.** Glassy V2 (DESIGN.md is normative): panels are glass tiles with 24 px corners, figures in system mono with `tabular-nums`, one accent hue for the line, status never by colour alone. Skeleton, empty and error states on the tab and in the widget; error copy branches on the error code. UI work runs the design tools in CLAUDE.md (audit before, `impeccable detect` at 360 and 1280 after, the finish reviewer before commit) and the commit carries a "Design tools" section.
- **Tests (non-negotiable per CLAUDE.md).** Unit, API (Testcontainers, migrations from scratch), the ownership matrix for every new route (user A / user B), an e2e-ci scenario, visual baselines, Lighthouse budget for the new route, CHANGELOG line. The e2e stocks files keep their mock rules: never change the `AAPL.US` or `VOD.LSE` rows; `widgets-stocks-failures.spec.ts` owns every mock control and runs alone as `ci-stocks-failures`.

## Approaches considered

**Data:** (1) daily closes only, chosen: one call per company per day, about 14 companies per environment on the free key. (2) Add a batched live price for the widget: fresher during market hours but every company costs a call in the batch and again in its history, roughly halving how many companies the free key can follow. Rejected because the call count, not the request count, is what limits the free key.

**Where the list lives:** (1) one list per person, managed on the tab, chosen: one place owns the list and every Stocks widget shows it. (2) One Stocks widget per person whose settings are the list: no new store, but the tab is empty until the widget exists. (3) The tab merges every Stocks widget's list: no store change, but no single owner of the list.

## The design

### Data

- New table (name the builder's): one row per person and listing, with a position for the add order, unique on (user, listing), cascading on user delete and on listing delete. Plus the person's tab period (1W, 1M, 6M or 1Y, default 1M), stored server-side as the widget's period is today.
- Migration 0022 creates it and moves today's data: for each person, the listings from their Stocks widgets' `settings.listings`, in widget order then list order, without repeats, capped at 15; the period from their first Stocks widget. It then strips `listings` and `period` from Stocks widget settings.
- Every query that finds "tracked" listings through `widgets.settings->'listings'` reads the new table instead: `apps/api/src/jobs/widgets-stocks-refresh.ts` (the `last_used_at` update), `apps/api/src/jobs/widgets-purge.ts` (listings unused for 30 days), `apps/api/src/services/stocks.ts` (around line 297) and `apps/api/src/services/widget-figures.ts` (stocks figures).

### API

- One read for the tab: the person's list with each listing's figures for the chosen period (the shape `StocksFiguresT` already computes per listing), the period, and the cap. One request, no EODHD call.
- Writes: add a listing (the existing FR-016 checks apply, plus the cap; over the cap answers a distinct error code), remove a listing, set the period. Route names and contracts are the builder's; add them to `packages/contracts` so `openapi.json` regenerates.
- `GET /widgets` keeps returning the Stocks widget's figures, now from the person's list, reduced to what the compact widget shows (last close, change since the previous close, unit, state per listing).
- The Stocks widget kind has no listing or period settings any more; its settings sheet only links to the tab.
- **One per kind:** `POST /widgets` refuses a second widget of any kind but weather (a distinct error code), and `duplicateOf` works only for weather. Existing duplicates stay and keep working.

### Web

- `apps/web/src/components/shell/navItems.ts` gains Stocks between Today and Settings, shown when the feature is on, with an inline-SVG icon on the 24 px grid like the others. New route `/stocks` (lazy-loaded view).
- **Stocks tab:** a header with the period picker and an "Add company" control that opens the existing search (`ListingPicker`), then a grid of panels in add order: as many per row as fit at 15rem or wider, at most four (the sidebar makes 1024 px a narrow width; ruling of 2026-12-19). Each panel: name and ticker, last close in its unit (pence for most LSE shares), change over the period, `PriceLine`, high and low, a remove control, and the table of closes. Empty state: a line explaining the tab and the Add control. At the cap, Add is disabled with the reason and the number.
- **Stocks widget (month view):** tiles in a grid, at most four per row, wrapping; each tile shows name or ticker, last close and the change since the previous close (sign and arrow, not colour alone). Narrow widget widths may show fewer per row. Empty state links to the tab ("Add companies on the Stocks tab"). The source cause banner ("Data source unreachable / limit reached. Showing the last reading.") stays.
- **Duplicate rule in the UI:** the Add widget sheet shows kinds already on the dashboard (all but weather) as unavailable, with the reason; the Duplicate item in a widget's menu appears only on weather widgets.

### Docs

- DESIGN.md: a Stocks tab section (layout, panel anatomy, states), the widget's new anatomy, the one-per-kind rule.
- Runbook `docs/runbooks/widgets-stocks.md`: the `STOCKS_MAX_LISTINGS` variable, `gh variable set STOCKS_MAX_LISTINGS --body 15`, and that it must stay within one request's recommended size.
- ADR-0012: the cap and why it is 15.
- Spec 008 `tasks.md`: new tasks for this work; CHANGELOG line.

## Settled after the builder check

Answered by the decisions or the code:

- **Adding a company fetches at once**, as today: the add path (`fetchOrDelete` → `storeYear` in `apps/api/src/services/stocks.ts`) fetches the year of closes inside the budget checks and drops the listing if the fetch fails. That is a call triggered by an add, not by a page view, so it stays. Panels and tiles reuse the per-listing states `StocksFiguresT` already has (stale after 30 hours, no longer available, source cause banner); no new state.
- **The tab works without any widget.** An empty list shows the empty state with the Add control. A Stocks widget can be added at any time and shows its empty state, linking to the tab, until the list has a company.
- **The period belongs to the tab only.** The widget never shows a period change, only the change since the previous close.
- **Gating** is the existing one: `widgets.stocks` (now on for everyone, ADR-0012 amendment) and `STOCKS_API_KEY`. The new routes check the flag like today's `/stocks/*`, and every new route joins the ownership matrix.
- **Existing duplicates** of any kind keep their settings and keep working; the one-per-kind rule applies on create and duplicate only.

The builder's calls (marked as such so Rostom can check them):

- **Cap changes grandfather lists.** The migration caps at 15, the default, because SQL cannot read the variable. Today's maximum is four per widget, so only someone with four or more Stocks widgets could lose a company. If `STOCKS_MAX_LISTINGS` is later set lower, existing lists above it stay and only adding is refused.
- **Lighthouse** on `/stocks` is treated like the other signed-in routes (performance asserted at `warn`, as on `/` and `/settings`). Charts below the fold may render lazily if the measured score needs it; the glass panels keep their solid fallback per DESIGN.md.

## Left to the builder

Table, route and contract names; how the core validation receives the cap; the narrow-width columns; the icon; exact copy for the new error codes (branching on code, per DESIGN.md); whether the tab's add control is a button opening a sheet or an inline search, within the existing `ListingPicker`.

## Second round (2026-12-19, after T056)

Rostom answered the five open questions from the T056 handoff. PR #61 stays open. Two of the answers needed a choice between readings. Rostom was asked with options, and the recommended ones were first built by default after ten minutes with no answer. He then picked those same options (A1 for the layout, B1 for the reload), so both are his decisions.

1. **Keep PR #61 open** (Rostom). Not merged.
2. **Each widget tile shows its trading date** (Rostom; FR-013). It sits under the close in system mono, in the same form as the panel's date. A stale tile names the date its figures are from.
3. **Widget layout** (Rostom: horizontal on desktop, vertical on mobile; option A1). From 1024 px, the Stocks widget's frame spans the whole widget row (`grid-column: 1 / -1`), and its companies sit in one row that scrolls sideways with scroll snapping when they don't all fit. The scroller is a focusable, labelled region so keyboard users can reach it. Below 1024 px, the widget shows one company per line at full width: ticker and name on the left, close, change and date on the right. The same applies on Today, which uses the same widget strip. The tab keeps three columns at 1280 (R12 stands, per Rostom).
4. **Undo on remove** (Rostom; closes D7). Remove on the tab hides the panel at once and shows the shared toast, "Removed <name>", with Undo. The delete is sent only when the toast closes without Undo: when its timer expires (it pauses while hovered or focused) or when it is clicked away. Undo puts the panel back in its place, with no request sent. The pending removals live outside the view, because the toast outlives a route change. Every board the server sends (load, add, re-read, auto-reload) hides them. Until the delete is sent, they still count toward the cap. A page closed during the window cancels the remove, and the company stays on the list. That is the safe failure, and it is accepted rather than flushed with a `keepalive` request. Leaving the tab within the window still sends the delete, and a failure then shows a critical toast. Builder's calls, recorded here so Rostom can check them:
   - **Focus.** When Remove is pressed from the keyboard (`event.detail === 0`), focus moves to the toast's Undo button. The toast is otherwise at the end of the tab order and closes after six seconds. While the button has focus, the toast's timer pauses, so the time limit can't shut a keyboard user out (WCAG 2.2.1). When the toast closes, focus returns to the next panel's Remove, as today, or to the restored panel's Remove after Undo. A mouse click leaves focus where it is today, so the toast closes on its own timer.
   - **Deleted ids.** Ids whose delete has already succeeded stay hidden until a board from the server no longer lists them. This stops an older read from bringing a panel back.
5. **The tab reloads by itself** (Rostom: "add an automatic daily refresh"; option B1). Like the widget strip, the tab re-reads `GET /stocks/list` every five minutes while it is visible, again when it becomes visible, and stops when left. That read uses stored closes and never asks EODHD for anything. A tick is skipped while a write is in flight. The panels keep one headline, the period change (R13 kept, per Rostom). A daily-change line under it was the other option offered, B2.

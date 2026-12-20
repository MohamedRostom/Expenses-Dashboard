# Feature Specification: Stock Charts Widget

**Feature Branch**: `feature/008-stock-charts`
**Created**: 2026-12-04
**Status**: Draft
**Input**: "need to add new feature to dashboard is to add graphs for selected stocks in the today page"

Three product choices in this spec were first taken **by default** on 2026-12-04, when Rostom did not answer within ten minutes: end-of-day prices only, a free data source that may need a key, and US plus London listings shown in their own currency. Rostom confirmed all three on 2026-12-18. They are listed under Assumptions.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Follow the stocks I care about (Priority: P1)

A user adds a Stocks widget to the Today page and types a company name or ticker, for example "Apple" or "VOD". They pick listings from the results (the list holds up to 15 since the Stocks tab; this story records the first design, which held four per widget). For each one the widget shows the company name and ticker, the latest closing price and the day it is from, how much it moved since the previous close, and a line chart of the last month of daily closes.

**Why this priority**: it is the request itself. Picking listings and seeing their charts is the smallest slice that delivers value.

**Independent Test**: with the test data source, add a Stocks widget, search "Apple", add the US listing, and confirm the widget shows Apple's latest close, its date, the change since the previous close and a one-month chart that match the source's published closes.

**Acceptance Scenarios**:

1. **Given** a user with the Stocks widget available, **When** they open the add list, **Then** "Stocks" is offered alongside the other widgets.
2. **Given** the symbol search, **When** the user types a ticker or part of a company name, **Then** they see matching US and London listings, each with company name, ticker, exchange and quote currency.
3. **Given** a widget with one listing, **When** it loads, **Then** it shows the latest close in the listing's own currency, the trading date of that close, the change since the previous close as an amount and a percentage with its direction, and a one-month line chart.
4. **Given** a person whose list already holds the cap (15 by default), **When** they try to add another on the Stocks tab, **Then** the add is refused with `list_full` and the limit is shown. *Amended 2026-12-19: the first design refused a fifth listing in a four-listing widget.* See [stocks-tab-design.md](./stocks-tab-design.md).
5. **Given** a widget holding a listing, **When** the user tries to add the same listing again, **Then** it is refused as already in the widget. *Amended 2026-12-19: the list belongs to the person; adding a company already on the list is a no-op that answers 200.* See [stocks-tab-design.md](./stocks-tab-design.md).

---

### User Story 2 - Change the period and read the numbers (Priority: P2)

A user wants to see how a share has done over six months. They switch the widget's period from 1M to 6M. Every chart in the widget redraws for six months, and each listing shows its change over the period, its highest and lowest close, and a table view of the same closes the chart draws.

**Why this priority**: a single fixed period answers "how is it today" but not "how has it done", which is the main reason to look at a chart.

**Independent Test**: on a widget with one listing, switch through 1W, 1M, 6M and 1Y, and confirm for each that the first and last close, the change, the high and the low match the source's closes for that period, and that the table view lists exactly the plotted closes.

**Acceptance Scenarios**:

1. **Given** a widget showing 1M, **When** the user picks 6M, **Then** every chart in that widget shows six months of daily closes and the choice is still 6M after a reload and on another device.
2. **Given** any period, **When** the widget shows it, **Then** each listing shows the change from the first to the last close in the period (amount and percentage), and the highest and lowest close.
3. **Given** a chart, **When** the user opens its table view, **Then** they see each trading date and close the chart draws, in date order.
4. **Given** a screen-reader user on a chart, **When** they reach it, **Then** they hear the period, the first and last close, the change with its direction in words, and the high and low.

---

### User Story 3 - Trust what I see when markets are shut or data is late (Priority: P2)

On a Saturday the widget shows Friday's close and says so, without a warning. If the data source has been unreachable since yesterday, the widget keeps the last figures, shows when they are from and why they are not newer. If a company is delisted, its row stays with its last known close, marked as no longer available, until the user removes it.

**Why this priority**: prices that look current but are not are worse than no prices. This story makes the widget honest without adding scope.

**Independent Test**: with the test data source, replay a weekend, a source outage, a source limit and a delisted listing, and confirm each shows the right date, state and cause while keeping the last figures.

**Acceptance Scenarios**:

1. **Given** a weekend or exchange holiday, **When** the widget loads, **Then** it shows the last close with its trading date and no stale or error state.
2. **Given** a listing whose last successful refresh is more than 30 hours old, **When** the widget loads, **Then** it shows the stale state with the date the figures are from.
3. **Given** the source is unreachable or has reached its limit, **When** the widget refreshes, **Then** it keeps its last figures and names the cause: "source unreachable" or "source limit reached".
4. **Given** a listing the source no longer returns, **When** the widget loads, **Then** that row shows its last known close and date marked "no longer available", and the other rows are unaffected.

---

### Edge Cases

- **No listings left**: a user removes every listing from a widget. The widget shows its empty state with a way to search, and is not deleted.
- **Same company, two exchanges**: a company listed in both New York and London appears as two results, told apart by exchange and currency. A user may add both to one widget. *Amended 2026-12-19: both go on the person's one list, as two panels.* See [stocks-tab-design.md](./stocks-tab-design.md).
- **Pence and pounds**: a London share quoted in pence shows as pence, for example "123.45p". One quoted in pounds shows as pounds. The unit is always named.
- **Very small prices**: a share below one dollar or one penny shows up to four decimals so its movement is visible.
- **Short history**: a listing with less history than the chosen period, such as a recent flotation, draws what exists and labels the period with its real start date.
- **A single close**: a listing with one close shows that close and no change, with no line drawn.
- **Flat period**: when every close in the period is equal, the line is drawn flat across the middle and the change reads "unchanged".
- **New listing during an outage**: if a user adds a listing nobody tracks while the source is down or paused, the add is refused with the cause named and the widget keeps its other listings.
- **Capacity reached**: when the service already tracks as many listings as the source allows per day, a listing nobody tracks yet is refused with a message. One already tracked for another user can still be added.
- **Source not configured**: if no source credentials are set on an environment, Stocks is absent from the add list and existing Stocks widgets show the unavailable state. Nothing else in the app changes.
- **Operator switches the widget off**: existing Stocks widgets show the unavailable state and keep their settings, as spec 003 FR-007 requires for every widget kind.
- **Duplicate widget**: Duplicate is not offered on a Stocks widget, and a second Stocks widget is refused with `409 kind_taken`, because each kind appears once on the dashboard except weather. *Amended 2026-12-19: the first design copied the listings and period into a duplicate.* See [stocks-tab-design.md](./stocks-tab-design.md).
- **Offline**: the widget keeps its last figures and says it is offline. Its period switch still works on the closes already loaded.

## Requirements *(mandatory)*

### Functional Requirements

Widget

- **FR-001**: Users MUST be able to add, remove, reorder and duplicate a Stocks widget in the widget area, and it MUST follow every widget-area rule of spec 003 (FR-001 to FR-007): placement, the eight-widget cap, the loading, ready, empty, stale, error and unavailable states, keyboard and screen-reader use, read-only behaviour, ownership, and the operator switch. *Amended 2026-12-19: there is one Stocks widget per person, so Duplicate is not offered; add, remove and reorder stand.* See [stocks-tab-design.md](./stocks-tab-design.md).
- **FR-002**: Each person MUST have one stock list, up to the cap (`STOCKS_MAX_LISTINGS`, default 15), managed on the Stocks tab. A listing appears once in a list. An addition beyond the cap is refused with the limit shown, and lowering the cap never trims an existing list. Users MUST be able to remove listings and change their order. The Stocks widget on the dashboard shows the list as tiles.
- **FR-003**: Users MUST be able to find a listing by ticker or by part of a company name, from one character typed. Each result shows the company name, ticker, exchange and quote currency. Only listings on US exchanges and the London Stock Exchange are offered. A user MAY run at most 10 searches a minute; beyond that the search says to wait.
- **FR-004**: For each listing the widget MUST show the company name and ticker, the latest close and its trading date, the change since the previous close as an amount and a percentage, and a line chart of daily closes over the selected period.
- **FR-005**: Each widget MUST offer the periods 1W, 1M, 6M and 1Y, defaulting to 1M. The choice is saved with the person's list and applies to every listing in it. For the selected period each listing MUST show the change from its first to its last close (amount and percentage) and its highest and lowest close.
- **FR-006**: Every chart MUST have a table view listing each trading date and close the chart draws, and a text alternative naming the period, the first and last close, the change with its direction, and the high and low.
- **FR-007**: The direction of a change MUST be shown by an arrow, a plus or minus sign, and a word for assistive technology ("up", "down", "unchanged"). Colour alone never carries direction. The line uses the accent colour, never a status colour.
- **FR-008**: Prices MUST be shown in the unit the exchange quotes them in: US dollars, or pounds or pence for London. The unit is always named, and prices are never converted to the user's default currency. Prices show two decimals, or up to four below one unit. Percentages show two decimals.
- **FR-009**: Every price, change, percentage, high and low MUST be computed exactly from the source's published closes. Floating-point rounding MUST NOT change a displayed digit.

Data and source

- **FR-010**: Daily closes MUST come from a single external source, fetched by the server and shared by every user who tracks the same listing. Nothing about a user is sent to the source except the search text and the listing identifier. Opening or reloading a page MUST NOT call the source.
- **FR-011**: The server MUST refresh each tracked listing at most once a day, after its exchange's close. A listing nobody tracks yet is fetched once, when the first user adds it.
- **FR-012**: The server MUST keep one year of daily closes for each tracked listing. Listings that no widget has used for 30 days are removed from the shared store. *Amended 2026-12-19: "used" now means held in a person's list (`stock_list_entries`); listings no person's list has held for 30 days are removed.* See [stocks-tab-design.md](./stocks-tab-design.md).
- **FR-013**: On weekends and exchange holidays the widget MUST show the last close with its trading date, without a stale or error state. A listing's figures are stale only when its last successful refresh is more than 30 hours old; the widget then shows the stale state with the date its figures are from. *Amended 2026-12-19 (second round, Rostom): each compact widget tile shows its own close's trading date, and a stale tile's note names it.* See [stocks-tab-design.md § Second round](./stocks-tab-design.md#second-round-2026-12-19-after-t056).
- **FR-014**: When the source is unreachable or its limit is reached, the widget MUST keep its last figures and name the cause: "source unreachable" or "source limit reached". When the limit is reached, the server MUST stop calling the source until the limit resets, and record that in the operator log, as it does for the weather source.
- **FR-015**: A listing the source no longer returns MUST stay in the widget with its last known close and date, marked "no longer available", until the user removes it. A listing whose history cannot be fetched when it is added MUST be refused with its name and the cause.
- **FR-016**: When the server already tracks as many listings as the source can refresh in a day, adding a listing nobody else tracks MUST be refused with a message saying the stock cannot be added right now. Listings already tracked can always be added.
- **FR-017**: When no source credentials are configured, the Stocks widget kind MUST be unavailable and absent from the add list, and the rest of the app MUST start and work as before.
- **FR-018**: The widget MUST show the source's attribution where the source's terms require it, and a short line saying prices are end-of-day closes, for information only.

Operation and privacy

- **FR-019**: The Stocks widget kind MUST ship behind its own operator switch, `widgets.stocks`, off in production until announced. *Amended 2026-12-19: Rostom switched it on for every user in every environment (migration 0021, ADR-0012 amendment); a per-user override can still switch it off.*
- **FR-020**: Changing a Stocks widget's listings or period MUST be recorded in the user's audit trail. The data export MUST list each Stocks widget with its listings and period, and never the shared prices. *Amended 2026-12-19: the export carries the person's list and its period, not per-widget settings.* See [stocks-tab-design.md](./stocks-tab-design.md).
- **FR-021** (added 2026-12-19, Rostom): Removing a company on the Stocks tab MUST be undoable for at least six seconds without sending a request. The removal MUST be sent only when the undo offer closes without Undo. Undo MUST restore the panel in its place. Pressed from the keyboard, Remove MUST move focus to Undo, and the offer MUST NOT expire while it has focus.
- **FR-022** (added 2026-12-19, Rostom, option A1): From 1024 px the Stocks widget MUST span the widget row and show its companies in one row that scrolls sideways, inside a focusable, labelled region. Below 1024 px it MUST show one company per line.
- **FR-023** (added 2026-12-19, Rostom, option B1): The Stocks tab MUST re-read the person's list every five minutes while visible and when it becomes visible again. It MUST use stored closes only, never a source call.

### Key Entities

- **Widget** *(existing)*: a user's widget in the widget area. A Stocks widget holds no settings; it shows the person's stock list (`stock_list_entries`, up to the cap), whose period is saved on the person (`users.stocks_period`). Since the Stocks tab (T049 to T054) there is one Stocks widget per person.
- **Listing**: a tradable share or fund on one exchange. It has a ticker, exchange, company name, and the currency and unit its price is quoted in. It is shared by all users and holds no user data.
- **Daily close**: the closing price of one listing on one trading date, kept for one year. It is shared by all users who track that listing.
- **Source status** *(existing)*: the health and pause state of an external data source, already kept for the weather source. It gains an entry for the stocks source.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With the test source, a user adds a Stocks widget with four listings found by company name, and all four charts appear within 2 seconds of saving, at 360 px and desktop widths. *Amended 2026-12-19: listings are added on the Stocks tab, where the charts appear; the dashboard widget shows tiles with no chart.* See [stocks-tab-design.md](./stocks-tab-design.md).
- **SC-002**: For 100% of the recorded source responses in the test set, the latest close, change since the previous close and change over each period equal values worked out by hand from the published closes, to the displayed precision. The set includes a sub-dollar US share, a pence-quoted and a pound-quoted London share, a weekend and a holiday.
- **SC-003**: With 50 users tracking the same three listings and each opening the Today page 20 times in a day, the source receives at most three history requests that day.
- **SC-004**: Adding a four-listing Stocks widget (the measured configuration, kept after the Stocks tab) lowers the Today page's Lighthouse performance score by no more than 2 points against the same page without it. Accessibility stays at 95 or above, and axe reports zero serious or critical issues at 360 px and desktop in light and dark themes.
- **SC-005**: In 100% of the source-failure scenarios in the test set (unreachable, limit reached, listing gone), every widget that had figures keeps them, shows their date and names the cause.
- **SC-006**: A keyboard-only user can add a listing, change the period and open the table view without a pointer, and a screen reader announces the period's change with its direction in words. This is checked automatically, and also by Rostom with NVDA and VoiceOver (`needs-rostom`).

## Non-goals

- Intraday, live or delayed quotes; prices are end-of-day closes only.
- Holdings, quantities, portfolio value, gains or losses.
- Price alerts or notifications.
- Converting prices to the user's default currency.
- Markets other than US exchanges and the London Stock Exchange.
- Market indices (such as the FTSE 100), cryptocurrencies and currency pairs. Currencies already have their own widget.
- Comparing two listings on one chart.
- Investment advice or recommendations.

## Change-level rules

- No chart library. The chart is a small hand-drawn SVG built on the existing chart style.
- The source sits behind one interface with a real client, a fake, and recorded fixtures checked against both, like the rates and weather sources.
- Every new dependency must pass the Cloudflare `worker-build` job.
- The source's API key is optional. Without it the app starts and the widget kind is unavailable.
- The choice of source is recorded in a new ADR-0012 before its client is built.
- Prices are never stored or computed as floating-point numbers.

## Verification plan

1. Unit tests prove every price calculation exactly against the recorded fixtures (SC-002).
2. API tests on a fresh database prove the shared fetch, the once-a-day refresh, the call count across many users (SC-003), the capacity limit, the pause on the source limit, and that user A never sees user B's Stocks widgets.
3. Contract tests replay the same fixtures through the real client and the fake.
4. The e2e `ci` run with the mocked source adds a widget, switches periods, opens the table view, replays an outage and a delisting, and runs axe and Lighthouse (SC-001, SC-004, SC-005, SC-006).
5. Rostom looks at the widget on a phone and a laptop before `widgets.stocks` is turned on in production.

## Assumptions

- **Confirmed by Rostom 2026-12-18** (applied by default 2026-12-04): prices are end-of-day closes only, refreshed once a day; no intraday data.
- **Confirmed by Rostom 2026-12-18**: a free tier of a data source is acceptable even if it needs an API key, stored as a repo secret like Resend's. No paid plan. Plan research picks the source and records it in ADR-0012, to be revisited before any monetisation, as ADR-0005 is for weather.
- **Confirmed by Rostom 2026-12-18**: only US and London Stock Exchange listings, each shown in its own trading currency.
- **Decided by Rostom 2026-12-18 (T047)**: every figure comes from the source's published close, not its split- and dividend-adjusted close. A split therefore shows as a step in the line; the table caption says the closes are not adjusted. See ADR-0012.
- **Confirmed by Rostom 2026-12-18**: the cause banner wording is shared with the weather widget ("Data source unreachable / limit reached. Showing the last reading."), and "limit reached" shows whenever the day's call budget is spent, even while the figures are still fresh, because it mirrors EODHD's own limit (FR-014).
- "Stocks" covers listed shares and exchange-traded funds, as the source returns them.
- Like every widget, the Stocks widget appears wherever the widget strip appears, the Today page and the month view, because the arrangement is shared (spec 003 FR-001).
- Four listings per widget keeps each chart readable at 360 px. A user wanting more adds a second widget, within the cap of eight. *Amended 2026-12-19: false now. There is one list per person, up to 15, shown as panels on the Stocks tab, and one Stocks widget.* See [stocks-tab-design.md](./stocks-tab-design.md).
- The default period is 1M. The 30-hour stale threshold covers a missed daily refresh without flagging weekends or holidays, so no exchange holiday calendar is needed.
- The search rate limit matches place search (10 a minute per user).
- Listings unused for 30 days are dropped from the shared store, matching how spec 003 purges unused places.

## Verbatim Constraints

- Widget kind: `stocks`
- Operator switch: `widgets.stocks`
- Period labels: `1W`, `1M`, `6M`, `1Y`
- Error causes reused from spec 003: `source_unreachable`, `source_limit_reached`

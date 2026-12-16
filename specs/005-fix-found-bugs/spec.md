# Feature Specification: Fix Found Bugs

**Feature Branch**: `005-fix-found-bugs`

**Created**: 2026-09-26

**Status**: Draft (living — grows after every phase deploy)

**Input**: User description: "Now we will address all the issues and fixes as specs to be done after finishing the current specs, will be called 005-fix-found-bugs, and everytime we finish a phase and deploy it will add the found bugs in this spec, add to it now the one related to notion"

## How this spec works

This is a living specification. It collects the bugs found after a phase is finished and deployed, and it is worked through after the specs currently in flight (001–004) are done. Nothing here is started before then unless Rostom promotes a bug as urgent.

Each time a phase ships and a deploy turns up a defect, the defect is added here as a new entry in the Bug Register below, with its own user stories, functional requirements and success criteria. Entries keep their numbers forever (BUG-001, BUG-002, …); a fixed bug is marked Fixed in the register rather than removed, so the spec doubles as a record of what went wrong and when. Requirement and criterion numbers are prefixed by their bug (FR-001.1, SC-001.1) so adding a bug never renumbers an existing one.

A bug belongs here when it was found on a deployed environment (preview, staging or production) or in a post-deploy check, and it is not already covered by an open task in another spec. A bug fixed on the spot during a deploy (as the promote-production and jobs safety-net failures of 2026-09-26 were) does not need an entry.

**Final stage.** The Stage 2 cut-over to Cloudflare (moved here from spec 001 T119 on 2026-09-26) is the last task of this spec, `tasks.md` T044. It runs after specs 002–004 and the registered fixes, so everything before it is built and deployed on Stage 1 (Fly.io).

## Bug Register

| ID | Title | Found | Where | Severity | Status |
|----|-------|-------|-------|----------|--------|
| BUG-001 | Notion connection fails with "Failed to load Notion connection" | 2026-09-26, after the v0.1.2 deploy | Staging and production | High — the feature is unusable | Open |
| BUG-002 | Linking Notion needs an expenses table the user built by hand | 2026-11-29, after the BUG-001 fix (PR #49) | Every environment with Notion configured | High — a new user can't start syncing | Open |
| BUG-003 | Connecting Google shows raw `{"error":{"code":"validation_failed","message":"Provider not configured"}}` | 2026-11-29, on staging | Staging and production (Google and Microsoft) | High — calendar and mail panels can't be connected | Open |
| BUG-004 | "Connect a mail account" leads to Google's calendar consent; Gmail can't be connected directly | 2026-11-29, on staging with `panels.google_mail` on | Every environment where Google mail is offered | Medium — Gmail only reachable through "Add mail" on a calendar account | Open |
| BUG-005 | Nightly e2e-local smoke fails: "changing the default currency" can't find the currency control | 2026-11-28, e2e-local run 46130970726 | Staging, through the `desk-local` runner | Medium — the nightly post-deploy check is red, which hides real regressions | Open |
| BUG-006 | Staging health check fails when the machine wakes from auto-stop | 2026-11-29, staging Fly logs | Staging (production shares `infra/fly/fly.toml`) | Low — a failed check and a slow first request after idle; in-process jobs pause while stopped | Open |
| BUG-007 | A failed Notion sync shows the raw database error, with its SQL and the user's id, under Connectors "Last error" | 2026-11-29, while testing the BUG-002 fix locally | Every environment with Notion configured | Medium — internal query text and ids reach the screen | Open |
| BUG-008 | The app takes about 12 s to show the month after an idle spell, and about 3.6 s when warm; widget weather can be hours old when the page opens | 2026-11-29, measured on the PR #52 preview | Every Fly environment (staging, production, previews) | Medium — slow first paint on every visit, stale widgets | Open |
| BUG-009 | Rows added in Notion after the first sync never reach Desk unless someone edits them later | 2026-12-16, on production | Every environment with Notion configured | High — expenses go missing from Desk's totals with no warning | Open (promoted urgent 2026-12-16) |
| BUG-010 | The month view lists entries in the order they were added, not by date, and the order can't be changed | 2026-12-16, on production | Every environment | Medium — the list reads as unordered: an expense dated 28 Dec sits below one dated 15 Dec | Open (promoted urgent 2026-12-16) |

### BUG-001 diagnosis (recorded 2026-09-26)

The Connectors page shows the generic toast "Failed to load Notion connection." on both staging and production. Neither deployed app has Notion credentials configured, so the server never enables the Notion feature. A request for the user's Notion connection then falls through to the web app's page fallback and comes back as an HTML page with a success status instead of a data response, which the page cannot read, so it shows its catch-all message. Probed on both apps: the connection request answers with a web page, while a comparable account request answers with a proper "not signed in" data response. No deploy workflow provides Notion credentials to any environment.

Two things are therefore wrong at once: the feature is not configured anywhere (an owner task), and an unconfigured feature fails in a way that looks like a crash instead of saying it is unavailable (a product defect). The connect journey also has gaps that were never exercised because the flow has never run for real: a user who cancels on Notion's consent screen, whose connect attempt expires, who shares no pages, or who later revokes access from inside Notion gets either raw error output or no guidance.

### BUG-002 diagnosis (recorded 2026-11-29)

With BUG-001 fixed, connecting to Notion works, but a user can only link a table that already exists in Notion with the expense columns. Spec 001's FR-014 promises more: pick *or create* a table with the known layout, and offer to fix a table that lacks a required column. Three gaps break that promise. Connectors offers a picker of every table shared with Desk and nothing else; the server has a create call, but no screen uses it and it needs the id of a parent page the user has no way to give. The picker's "compatible" test only looks for columns of the wrong type, so an unrelated table such as a reading list counts as compatible, and nothing tells the expense table apart from the rest. The column fix exists in the Notion connector but nothing calls it, so linking a table that lacks Currency or Expense ID (Rostom's own table lacks both) links it unfixed, and sync then fails writing to columns that aren't there. A user who shared no pages gets an empty picker and no way forward except building the table in Notion by hand.

### BUG-003 diagnosis (recorded 2026-11-29)

On staging, choosing Connect Google on the Connections page opens `/connections/google/start?capabilities=calendar`, and the browser shows the raw JSON `{"error":{"code":"validation_failed","message":"Provider not configured"}}`. This is the same pattern as BUG-001, on a different connector. The staging app has no Google panels credentials (its Fly secrets list has none), the repository holds them only for previews, and neither deploy workflow passes any Google or Microsoft credentials to staging or production. Microsoft is in the same state.

Two product defects turn that missing configuration into a dead end. The Connections page decides which providers to offer from feature flags alone, so it offers a Connect button the server cannot honour. The start step is a page the browser visits, yet every refusal there answers with JSON: provider not configured, no capability requested, the ten-account limit, and being signed out. The return step from the provider already sends the user back to Connections with a message, so start is the odd one out.

### BUG-004 diagnosis (recorded 2026-11-29)

With every panel flag on in staging, including `panels.google_mail`, the inbox panel's "Connect a mail account" link opens Connections. There, the Google card has a single button, Connect Calendar, hard-wired to ask Google for calendar access. Choosing it shows Google's calendar consent screen again. The server offers Google with both calendar and mail, but the page only builds a mail request through "Add mail" on an account already connected for calendar. That breaks spec 002 FR-001: a user can't connect a mailbox from a provider directly. When no provider offers mail, the same inbox link still leads to a page where nothing can connect mail.

### BUG-005 diagnosis (recorded 2026-11-29)

On 2026-11-25 (commit `11d0012`) Settings became tabbed, and Default currency moved to the Preferences tab. The `@local` smoke test still opens `/settings`, which lands on the Account tab, so its wait for the "Default currency" combobox runs out at 150 s on both the first try and the retry (page snapshot from the runner confirms the Account tab was showing). No ci-project test changes the default currency through Settings, so CI stayed green; only the nightly e2e-local run against real staging saw the drift. The other `@local` specs that open Settings already use hash links (`#st-sessions`) and still pass.

### BUG-006 diagnosis (recorded 2026-11-29)

Staging runs one machine with `auto_stop_machines = "stop"` and `min_machines_running = 0`. After idle, Fly's proxy stops it (2026-11-29 01:47:06, exit 130, requested stop), and the next request starts it again. The app took about four seconds to boot, run migrations and listen (01:49:25 to 01:49:29). The health check reported a failure at 01:49:26, inside that window and inside the configured 10 s grace period, with Fly's warning that requests may fail intermittently. While the machine is stopped, the in-process job runner is stopped too, so jobs such as the currency re-derive wait for the next wake or the hourly safety net. Fly's CLI keeps only the last ~100 log lines, so earlier occurrences can't be counted from it.

### BUG-007 diagnosis (recorded 2026-11-29)

`applySync` in `apps/api/src/services/notion.ts` catches any error from a sync pass and stores `err.message` as the connection's `lastError`. Connectors shows that text under "Last error" and in the "Sync failed: …" toast. When the pass fails on a database write, the message is Drizzle's "Failed query: insert into "expenses" … params: …", which lists the row's values, including the user's id. It was first seen when a Notion Kind label broke `expenses_kind_check` (fixed with BUG-002); a Notion row with Amount 0 still reaches the same path through `expenses_amount_original_nonzero`. The failure is also not logged, so the cause is only visible on screen.

### BUG-008 diagnosis (recorded 2026-11-29)

Measured on the PR #52 preview with Chrome's performance trace, `fly logs` and `fly ssh`. Waking a stopped machine takes 8.3 s: 0.7 s for the VM, about 4 s for Node to start and connect, about 3 s for migrations and 0.8 s for the first query. The database is Neon in us-east-2 and the app runs in Fly's lhr, so each query costs about 85 ms (`/healthz`, one `SELECT 1`, takes 88 ms), and requests that run 6 to 12 queries in series take 0.5 to 1.1 s. Every signed-in request spends three of them in the session middleware (read the session, update it, read the user). The web app loads in four rounds, each waiting for the last: `/me`, then `/flags`, then the month view's chunk and data, then the widget strip's chunk and data. Weather readings are refreshed by an hourly in-process job that stops with the machine, and the web app asks for a refresh only when a hidden tab returns, although spec 003 R7 says it should on open. Hashed assets are served with no `Cache-Control` and no compression.

### BUG-009 diagnosis (recorded 2026-12-16)

Rostom's production Desk is linked to the Notion table "💷 Expenses-updated". On 2026-12-16 at 21:07 UTC, 21 December rows worth £293.00 were copied into that table. After Sync now ("Synced (8 applied, 0 skipped)"), Desk's December showed 9 entries totalling £1,417.77. That is exactly what the table held before 21:07: 6 rows added in Notion on 6 Dec, the rent added in Desk on 15 Dec and 2 phone captures. None of the 21 came in, and none was counted as skipped. Changing a field on one of them ("Mosque") and syncing again brought it in.

Three things combine. After the first sync, `diff()` in `packages/core/src/sync/diff.ts` imports an unlinked Notion row only when its `last_edited_time` is later than the connection's cursor. `syncWith` in `apps/api/src/services/notion.ts` sets that cursor to the time the pass finishes. And Notion rounds `created_time` and `last_edited_time` down to the minute ([changelog](https://developers.notion.com/changelog/last-edited-time-is-now-rounded-to-the-nearest-minute)). So a row added in the minute a sync finishes, or added after a pass has read the table but before it finishes, carries an edit time at or before the new cursor. Every later pass treats it as old and leaves it out until someone edits it. The same window drops a Notion edit to a row Desk already has. Ruled out: paging (the client passes `start_cursor`), the row layout (all 117 rows in the table are readable) and the sync direction (rows added in Notion before the table was linked were imported).

### BUG-010 diagnosis (recorded 2026-12-16)

`GET /expenses` orders by `desc(expenses.id)` (`apps/api/src/services/expenses.ts`), and ids sort in roughly the order rows were added, so the month view's "Recent entries" shows the most recently added first. On production on 16 Dec, "Edinburgh flights" (28 Dec) sat below the rent (15 Dec), and rows imported from Notion appeared in import order. The month view sorts nothing itself: `shownExpenses` in `apps/web/src/views/MonthView.vue` filters and then slices `store.expenses`. The month arrives in one request of up to 500 rows and the view never follows the paging cursor, so ordering in the view covers the whole month. The board's `DataTable` (`packages/ui/src/components/DataTable.vue`) already has sortable headers, buttons carrying `aria-sort`, but only in its category mode, not for the `columns` the entries table passes. Below 480 px wide the board hides the Date column.

## Clarifications

### Session 2026-09-26

Answers chosen by the agent at Rostom's request ("answer with reasonable answer based on your experience"), checked against Notion's current OAuth documentation.

- Q: Do Notion's access tokens expire, and should the dashboard renew them? → A: Yes — Notion's token response now includes a refresh token; store it encrypted and renew access automatically, treating a connection as "Reconnect needed" only when renewal itself is refused.
- Q: Should Disconnect also revoke the dashboard's access on Notion's side, not just forget it locally? → A: Yes — revoke at Notion (best effort), then forget locally regardless of whether Notion answered.
- Q: How long should a connect attempt stay valid, and can its return link be used more than once? → A: 10 minutes, single use.
- Q: How is a user told their Notion access was lost? → A: In-app only — a "Reconnect needed" status on Connectors and a small indicator on the dashboard; no email.
- Q: What should be recorded when connecting or syncing fails, for diagnosing bugs like this one? → A: A log entry per failed exchange, renewal or refused access, with user id, outcome code and Notion's error code — never a token or its fragment.
- Q: Should a temporary sync failure (Notion slow or rate-limiting) have its own connection status, separate from "Reconnect needed"? → A: Yes — "sync error" is retried automatically on the next cycle; only "Reconnect needed" requires the user.
- Q: What do per-pull-request preview environments show for Notion, given Notion can't send users back to an unregistered preview address? → A: The unavailable state (previews get no Notion credentials); automated tests use the mocked Notion instead.
- Q: When a user approves but shares no pages, is the connection kept or discarded? → A: Kept — the user reconnects to add pages without losing the link.
- Q: When a user deletes their dashboard account, is their Notion access revoked at Notion too? → A: Yes — same best-effort revoke as Disconnect, then local deletion regardless.
- Q: How quickly must a revoked connection show "Reconnect needed"? → A: Within 10 minutes (one 5-minute sync cycle plus scheduling delay).

### Session 2026-11-29 (BUG-002)

Answers chosen by the agent while planning BUG-002, open to Rostom's veto, checked against Notion's API reference of the same day.

- Q: Which shared tables count as a match? → A: A table with every expense column of the right type is ready. A table whose title column is named Expense, with Amount as a number and Date as a date, and no expense column of the wrong type, is fixable: Desk adds what is missing. Anything else is not offered.
- Q: Where does a table Desk creates go? → A: At the top level of the user's Notion workspace, private to them, named "Expenses". The user can move or rename it in Notion afterwards without breaking sync.
- Q: Does creating a table also link it? → A: Yes, in one action, with the sync direction the user chose.
- Q: Will Desk ever rename, retype or remove a column in the user's table? → A: No. Fixing a table only adds the missing columns.

### Session 2026-12-16 (BUG-009)

Decided with Rostom while diagnosing BUG-009 on production, except where marked as the agent's call.

- Q: Which fix: import every unlinked Notion row on each sync, move the sync marker back, or both? → A: Both (Rostom). The first brings in the rows already lost without anyone editing them; the second closes the same gap for edits.
- Q: Does BUG-009 wait for specs 001–004? → A: No. Rostom promoted it as urgent, because expenses go missing without warning.
- Q: How far back does the marker go? → A: Two minutes before the pass started (agent's call). Notion's minute rounding needs one; the second covers clock drift between Fly and Notion. A wider window costs only a re-comparison, because a pair whose content already matches is left alone (FR-009.4).
- Q: Which Desk expense can a Notion row's Expense ID claim? → A: Only one that isn't deleted and has no Notion link (agent's call). Deleted expenses keep today's behaviour, and a row duplicated in Notion, which copies the Expense ID, is a new expense rather than a second link to the first.
- Q: What about the rows copied into Notion twice on 16 Dec? → A: Rostom deletes the duplicates in Notion before the fix reaches production; otherwise the first sync imports them too. Desk does not look for duplicates by content.

### Session 2026-12-16 (BUG-010)

Defaults proposed by the agent and accepted by Rostom ("okay"), except where marked as the agent's call.

- Q: What order does the list open in? → A: Expense date, newest first; entries on the same date show the one added last first.
- Q: How does the user change it? → A: The Date and Amount headers are buttons. Activating a column that isn't the current sort sorts it descending (newest or largest first); activating the current one flips it. The sorted header announces its direction.
- Q: Where is the choice kept? → A: On the device, not the account.
- Q: Does it need a feature flag? → A: No; it changes an existing screen (constitution 1.1.1).
- Q: Below 480 px the Date column is hidden. How does the user sort there? → A: A native Sort select (Newest first, Oldest first, Largest first, Smallest first) appears beside the Category filter at that width and drives the same choice (agent's call).
- Q: Does the API's order change? → A: No (agent's call). The view sorts the month it already holds; the API's id order and paging stay as they are.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Honest state when Notion is unavailable (BUG-001, Priority: P1)

A signed-in user opens Settings → Connectors on a server where Notion sync has not been set up. Instead of an error toast, they see a calm explanation that Notion sync isn't available on this server yet, and the Connect action is unavailable, so they are never sent into a flow that cannot work.

**Why this priority**: It is the defect the user sees today on every environment, and it is fixable without any outside setup. It also stops a missing configuration from ever again looking like a crash.

**Independent Test**: On an environment with no Notion credentials, sign in, open Connectors, and confirm the unavailable message appears, Connect is disabled, and no error toast is shown.

**Acceptance Scenarios**:

1. **Given** a server with Notion sync not set up, **When** a signed-in user opens Connectors, **Then** they see "Notion sync isn't available on this server yet" (or equivalent copy), the Connect action is disabled, and no error toast appears.
2. **Given** a server with Notion sync not set up, **When** any Notion data request is made, **Then** the server answers with a structured "unavailable" response, never a web page; **and when** the user visits a connect-flow step directly, **Then** they land on Connectors in the unavailable state.
3. **Given** a server with Notion sync set up and a user who has never connected, **When** they open Connectors, **Then** they see the not-connected state with Connect enabled.

---

### User Story 2 - Connect a Notion workspace end to end (BUG-001, Priority: P1)

A signed-in user clicks Connect Notion, is taken to Notion's own consent screen, signs in to Notion there (the dashboard never sees their Notion password), chooses a workspace and the pages to share, and returns to Connectors showing "Connected to <workspace>". They then pick an existing expenses database or have one created, and sync begins.

**Why this priority**: This is the feature itself; until it works on staging and production, Notion sync does not exist for any user.

**Independent Test**: On staging, with a real Notion account, complete the connect flow from Connectors and confirm the workspace name is shown and a database can be chosen or created.

**Acceptance Scenarios**:

1. **Given** a configured server and a signed-in user, **When** they choose Connect and approve on Notion's consent screen, **Then** they return to Connectors showing the connected workspace's name.
2. **Given** a connected user, **When** they choose Disconnect, **Then** the dashboard forgets their Notion access and shows the not-connected state.
3. **Given** a user who is not signed in to the dashboard, **When** they try to start the connect flow, **Then** they are asked to sign in first and no Notion consent screen is shown.

---

### User Story 3 - Clear outcomes when connecting doesn't finish (BUG-001, Priority: P2)

A user who cancels on Notion's consent screen, whose connect attempt took too long, or whose connect attempt failed lands back on Connectors with a message specific to what happened and a way to try again — never a page of raw error output.

**Why this priority**: Cancelling is a normal choice, and the other failures are rare but currently strand the user on an unreadable page.

**Independent Test**: With a mocked Notion, trigger each of cancel, expired attempt and failed exchange, and confirm each returns to Connectors with its own message and a working "Try again".

**Acceptance Scenarios**:

1. **Given** a user on Notion's consent screen, **When** they cancel, **Then** they return to Connectors with a neutral "Notion wasn't connected" message and no error styling.
2. **Given** a connect attempt older than its allowed window or tampered with, **When** the user returns from Notion, **Then** they see "That connection attempt expired — try again" and nothing is stored.
3. **Given** Notion rejects the connection on the way back, **When** the user returns, **Then** they see "Couldn't connect to Notion — try again" and nothing is stored.
4. **Given** a user who approved but shared no pages, **When** they return, **Then** Connectors explains that no pages were shared and offers to reconnect to choose pages.

---

### User Story 4 - Notice when access is taken away (BUG-001, Priority: P3)

A user who removes the dashboard's access from inside Notion sees, on their next visit to Connectors, that the connection needs reconnecting, and background sync stops retrying against a connection that can no longer work.

**Why this priority**: Less common than the first-connect path, but without it sync fails silently and forever.

**Independent Test**: With a mocked Notion that starts refusing a connected user's access, run a sync and confirm the connection is marked as needing reconnection and no further retries are scheduled.

**Acceptance Scenarios**:

1. **Given** a connected user whose access has merely expired, **When** the next sync runs, **Then** access is renewed silently and sync continues with no change visible to the user.
2. **Given** a connected user whose access Notion now refuses and cannot be renewed, **When** the next sync runs, **Then** the connection is marked "Reconnect needed", sync stops retrying, and the dashboard shows a small reconnect indicator.
3. **Given** a connection marked "Reconnect needed", **When** the user reconnects successfully, **Then** the mark and the indicator clear and sync resumes.

---

### User Story 5 - Link an existing expenses table (BUG-002, Priority: P1)

Right after connecting, Connectors checks the tables shared with Desk and offers only those with the expense layout. A table that is ready is marked so, and preselected when it is the only one. A table that lacks some expense columns is offered with the columns Desk will add, and linking adds them.

**Why this priority**: Rostom's own table lacks two columns today, so linking it leaves sync failing. Every user with an existing table hits the same thing.

**Independent Test**: With a mocked Notion sharing one ready table, one table lacking Currency and Expense ID, and one unrelated table, open Connectors and confirm only the first two are offered, each with the right label; link the second and confirm the two columns were added before sync began.

**Acceptance Scenarios**:

1. **Given** a connected user who shared one table with the full layout, **When** Connectors loads, **Then** that table is offered as ready and preselected, and choosing Link starts sync.
2. **Given** a shared table with Expense, Amount and Date but no Currency or Expense ID, **When** the user picks it, **Then** Connectors says Desk will add Currency and Expense ID, and Link adds them in Notion and links the table.
3. **Given** shared tables without the expense layout, **When** Connectors loads, **Then** they are not offered, and Connectors says how many shared tables it skipped and why.
4. **Given** a table Desk isn't allowed to edit, **When** the user links it, **Then** nothing is linked and the message says Desk needs edit access to that table.

---

### User Story 6 - Create the expenses table from Desk (BUG-002, Priority: P1)

When no shared table matches, including when no pages were shared at all, Connectors offers to create the table. One action creates a private "Expenses" table with the full layout at the top level of the user's Notion workspace, links it and starts sync. The user never has to open Notion.

**Why this priority**: This is the path every new user without a table takes. Today it ends at an empty picker.

**Independent Test**: With a mocked Notion sharing nothing, connect, choose "Create Expenses table in Notion", and confirm a table with the full layout was created at the workspace top level, Connectors shows it linked, and a sync was scheduled.

**Acceptance Scenarios**:

1. **Given** a connected user with no matching table, **When** Connectors loads, **Then** it explains that no shared table matches and offers "Create Expenses table in Notion" as the main action.
2. **Given** that offer, **When** the user takes it, **Then** a private table named Expenses with every expense column appears at the top level of their workspace, Connectors shows it linked, and sync begins.
3. **Given** a user with matching tables who wants a fresh one, **When** they look at the Sync panel, **Then** "Create a new table" is available as a secondary action, and switching to the new table starts fresh as FR-014 of spec 001 describes.
4. **Given** creating fails because Notion refuses, is unreachable or doesn't let Desk create content, **When** the user tries, **Then** nothing is linked, the message names the cause, and they can try again.
5. **Given** a user who approved without sharing any pages, **When** they return from Notion, **Then** the message says they can create the table here or reconnect to share an existing one.

---

### User Story 7 - Calendar and mail connect never dead-ends (BUG-003, Priority: P1)

A signed-in user opens Settings → Connections. Only the providers the server can actually connect are offered. If they still reach a connect step that can't go ahead (an old link, a bookmark, the account limit), they land back on Connections with a message saying why, never on a page of raw JSON.

**Why this priority**: It is what the user sees today on staging, and it blocks every Google and Microsoft calendar and mail connection.

**Independent Test**: On a server with no Google or Microsoft credentials and the panel flags on, open Connections and confirm neither provider is offered; then visit `/connections/google/start?capabilities=calendar` directly and confirm it lands on Connections with the "not available on this server" message.

**Acceptance Scenarios**:

1. **Given** a server without Google credentials and the Google panel flags on, **When** a user opens Connections, **Then** Google is not offered.
2. **Given** the same server, **When** the user visits Google's connect step directly, **Then** they land on Connections with "Connecting Google isn't available on this server yet" and no JSON is shown.
3. **Given** a user at the ten-account limit, a connect step with no capability, or an unknown provider, **When** the connect step is visited, **Then** the user lands on Connections with a message for that cause.
4. **Given** a signed-out visitor, **When** they visit a connect step, **Then** they are sent to sign in and returned to Connections afterwards.
5. **Given** staging or production with Google or Microsoft credentials set as repository secrets, **When** the app deploys, **Then** that provider is offered and its connect step reaches the provider's consent screen.

---

### User Story 8 - Connect a mailbox from the inbox (BUG-004, Priority: P2)

A user whose inbox panel is empty follows "Connect a mail account" and finds a way to connect mail directly. For Google, that's a Connect Gmail button beside Connect Calendar. When the server offers no mail provider, the inbox panel says so instead of sending the user to a page that can't help.

**Why this priority**: Gmail is reachable today through "Add mail" on a calendar account, so it isn't blocked, just hard to find, and it misleads every user who starts from the inbox.

**Independent Test**: With Google offering calendar and mail, open Connections from the inbox panel, choose Connect Gmail, and confirm the request to Google asks for mail only.

**Acceptance Scenarios**:

1. **Given** Google offers mail, **When** the user opens Connections, **Then** the Google card offers Connect Gmail beside Connect Calendar, and Connect Gmail asks Google for mail access only.
2. **Given** Google doesn't offer mail, **When** the user opens Connections, **Then** only Connect Calendar shows, with the note about the security assessment.
3. **Given** no provider offers mail and no mail account is connected, **When** the inbox panel shows, **Then** it says mail can't be connected on this server yet and shows no link.
4. **Given** a Google account connected for calendar while mail is offered, **When** the user looks at that account, **Then** "Add mail" still adds mail to the same account.

---

### User Story 9 - The nightly smoke run stays green while staging is healthy (BUG-005, Priority: P2)

Rostom trusts a red nightly e2e-local run to mean staging broke, not that a test lost its way after a layout change.

**Independent Test**: Run the smoke spec's currency test on `desk-local` against staging and see it pass; then confirm a ci-project test covers the same Settings control.

**Acceptance Scenarios**:

1. **Given** Settings with tabs, **When** the smoke test changes the default currency, **Then** it opens the Preferences tab through `/settings#st-currency` and passes.
2. **Given** a future change that moves the currency control, **When** CI runs, **Then** a ci-project test fails on the pull request, before any nightly run.

---

### User Story 10 - Waking staging doesn't report a failure (BUG-006, Priority: P3)

The first request after staging has been idle is served without a failed health check, and Rostom decides, knowing the cost, whether staging stays awake.

**Independent Test**: Stop the staging machine, send one request, and read the logs from the wake.

**Acceptance Scenarios**:

1. **Given** a stopped staging machine, **When** a request wakes it, **Then** no health check failure is logged before the app listens.
2. **Given** a machine that was stopped while jobs were due, **When** it wakes, **Then** those jobs run within one runner cycle.

---

### User Story 11 - A failed sync explains itself without internal details (BUG-007, Priority: P2)

A user presses Sync now and the pass fails. Connectors says the sync failed in plain words. It never shows query text, parameter lists or ids; the details go to the server log instead, with the user's id hashed.

**Why this priority**: The text is shown only to the account it belongs to, but it exposes internal structure and reads as a crash.

**Independent Test**: Share a Notion row with Amount 0 through the mock, run a sync and read Connectors.

**Acceptance Scenarios**:

1. **Given** a sync that fails on a database write, **When** Connectors shows the connection, **Then** Last error reads "An unexpected error stopped the sync." and contains no SQL or id.
2. **Given** a sync that fails because Notion answered 503, **When** Connectors shows the connection, **Then** Last error reads "Notion answered with an error (HTTP 503)."

---

### User Story 12 - The month view opens quickly and its widgets are current (BUG-008, Priority: P2)

A signed-in user opens Desk. The month's figures appear without waiting on one request after another, and any widget reading older than an hour is fetched again as the page opens.

**Why this priority**: Every visit pays the delay; stale weather reads as broken.

**Independent Test**: Open the month view with a weather reading two hours old, then read the network panel and the widget's as-of time.

**Acceptance Scenarios**:

1. **Given** a signed-in user opening the month view, **When** the page loads, **Then** `/me`, `/flags` and the month view's chunk are requested together, and the widget data is requested with the month data.
2. **Given** a weather reading older than an hour, **When** the month view opens, **Then** the app asks for a refresh and the widget shows a reading fetched after the page opened.

---

### User Story 13 - Every row added in Notion reaches Desk (BUG-009, Priority: P1)

A user adds expenses in Notion, one at a time or many at once, while Desk syncs in the background. Every readable row appears in Desk after the next sync, whenever it was added, and edits made in Notion come through the same way.

**Why this priority**: Missing rows make Desk's totals, budgets and forecast wrong, and nothing on screen says anything is missing.

**Independent Test**: In the API suite with the mocked Notion, run a sync, add a page whose edit time is a minute before that sync finished, sync again and list the month's expenses.

**Acceptance Scenarios**:

1. **Given** a linked table and a finished sync, **When** a row appears in Notion with an edit time at or before that sync's finish, **Then** the next sync imports it.
2. **Given** a finished sync and an expense Desk hasn't changed since, **When** its Notion row is edited in the minute that sync finished, **Then** the next sync applies the edit.
3. **Given** an expense Desk created whose Notion link was never saved, **When** the next sync finds the Notion row carrying its Expense ID, **Then** Desk links the two and neither side gets a copy.
4. **Given** two syncs in a row with no change on either side, **When** the second runs, **Then** it writes nothing to Notion or Desk and records no conflict.
5. **Given** rows lost before the fix, **When** the first sync on the fixed release runs, **Then** they appear in Desk without anyone editing them.

---

### User Story 14 - Entries read in date order, and the user can change it (BUG-010, Priority: P2)

A user opens the month view and reads the entries newest date first, however they were added. They can sort by date or amount either way, and the list keeps that order the next time they come back.

**Why this priority**: The list is the main way to check a month; out of order, a missing or doubled expense is hard to spot. Nothing is lost, so it ranks below BUG-009.

**Independent Test**: Seed a month with expenses added out of date order, open the month view and read the rows; activate the headers and reload.

**Acceptance Scenarios**:

1. **Given** entries dated 28, 15 and 3 Dec added in another order, **When** the month view opens, **Then** they read 28, 15, 3 Dec.
2. **Given** two entries on the same date, **When** the list shows them, **Then** the one added later comes first.
3. **Given** the default order, **When** the user activates the Date header, **Then** the list reads oldest first and the header announces ascending; activating it again restores newest first.
4. **Given** any order, **When** the user activates the Amount header, **Then** the list reads largest first by default-currency amount; activating it again reads smallest first.
5. **Given** a chosen order, **When** the user reloads or moves to another month, **Then** the same order applies.
6. **Given** a search, a category filter and the shown-rows limit, **When** the list shows, **Then** it is the first rows of the filtered list in the chosen order.
7. **Given** a screen narrower than 480 px, **When** the user picks from the Sort select, **Then** the list takes that order and the select and headers agree.

---

### Edge Cases

- A connect attempt returns to the dashboard after the user signed out, or signed in as a different account, in between: nothing is stored and the user sees the expired-attempt message.
- The same connect-return link is replayed: the second use is rejected and nothing changes.
- The user reconnects to a different workspace than before: the new workspace replaces the old connection, and the previously chosen database is cleared so they pick again.
- Notion is down during the connect return: treated as a failed connection (Story 3, scenario 3), not as an expired one.
- A preview environment (one per pull request) cannot receive Notion's return because its address isn't registered with Notion: previews get no Notion credentials and show the unavailable state (Story 1); automated tests use the mocked Notion, and the real round trip is verified on staging only.
- A table whose title column is called something other than Expense (Notion's default is "Name") is not a match. Desk never renames a user's column, so it offers to create a table instead.
- A table with an expense column of the wrong type (Amount as text, say) is not a match, and that column is never changed.
- A table removed or unshared between listing and linking: the link is refused with "That table isn't shared with Desk any more" and the list reloads.
- A workspace sharing more than 1,000 tables: only the first 1,000 Notion returns are checked.
- Tables in Notion's trash are never offered.
- Choosing Create twice: the action is disabled while it runs, so a second table is made only if the user asks again after the first finishes.
- An account already connected through a provider whose credentials were later removed: the account stays listed, and its Reconnect answers with a readable "not available on this server" error instead of starting a flow that can't finish.
- A row duplicated in Notion copies its Expense ID. The copy is imported as a new expense, and the original stays linked to its Desk expense (BUG-009).
- A Notion edit made within a minute after a sync pulled an earlier edit of the same row can still lose the tie-break to Desk's copy, because Notion's rounded edit time sorts before Desk's. The overwritten version is kept as a sync conflict in the expense's history. The conflict rules come from spec 001 and are unchanged here (BUG-009).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001.1**: When Notion sync is not set up on a server, every Notion data request MUST receive a structured "unavailable" response, and the two page-visit steps of the connect flow MUST send the user back to Connectors in the unavailable state; no Notion request may receive a web page in place of data.
- **FR-001.2**: The Connectors page MUST show a distinct "not available on this server" state, with Connect disabled, when the server reports Notion as unavailable; it MUST NOT show the generic error toast in that case.
- **FR-001.3**: Any response the web app cannot read as data MUST surface as a specific, readable error rather than an unexplained failure, so no other feature can repeat this bug's symptom.
- **FR-001.4**: Staging and production MUST each have Notion sync set up whenever their credentials exist, applied by the normal deploy, and MUST start without Notion (in the unavailable state) when they don't.
- **FR-001.5**: Users MUST be able to connect a Notion workspace through Notion's own consent screen, without the dashboard ever receiving their Notion password, and see the connected workspace's name on return.
- **FR-001.6**: A connect attempt MUST be valid for 10 minutes and usable once; the connect flow MUST reject a return that doesn't match an unused attempt started by the same signed-in user within that window, and MUST store nothing in that case.
- **FR-001.7**: Cancelled, expired and failed connect attempts MUST each return the user to Connectors with their own message and a way to try again.
- **FR-001.8**: A connection with no shared pages MUST be kept, and MUST be explained to the user with an offer to reconnect and choose pages.
- **FR-001.9**: The system MUST keep Notion access renewed automatically; only when renewal is refused MUST it mark the connection "Reconnect needed", stop retrying sync for it, and tell the user in-app only (Connectors status and a dashboard indicator — no email).
- **FR-001.10**: Users MUST be able to disconnect; disconnecting MUST ask Notion to revoke the dashboard's access (best effort) and MUST then remove the stored access locally whether or not Notion answered, after which the dashboard holds no usable Notion access for them. Deleting the dashboard account MUST do the same revoke-then-remove before the account's data is wiped.
- **FR-001.11**: Each scenario above MUST be covered by an automated test, and the unavailable-server case MUST have a test that fails against today's behaviour before the fix is written.
- **FR-001.12**: Every failed code exchange, failed renewal and refused access MUST be logged with the user's id, an outcome code and Notion's error code; logs MUST NOT contain any access or renewal credential, whole or partial.
- **FR-002.1**: After connecting, Connectors MUST list the tables shared with Desk that are ready (every expense column present with the right type) or fixable (title column named Expense, Amount a number, Date a date, no expense column of the wrong type), ready ones first. It MUST NOT offer any other table, and MUST say how many shared tables it skipped.
- **FR-002.2**: When exactly one table is ready and no table is linked yet, Connectors MUST preselect it. Linking still waits for the user's confirmation.
- **FR-002.3**: For a fixable table, Connectors MUST name the columns Desk will add before the user links it. Linking MUST add only those columns and MUST NOT rename, retype or remove any existing column.
- **FR-002.4**: The server MUST re-check the chosen table's layout when linking and refuse a table that is neither ready nor fixable. Nothing is stored when the check or the column fix fails.
- **FR-002.5**: Connectors MUST offer to create the table: as the main action when no shared table matches, and as a secondary action otherwise. Creating MUST make one private table named "Expenses", with every expense column, at the top level of the user's Notion workspace, then link it with the chosen sync direction and start sync, all from one user action.
- **FR-002.6**: A failed list, link or create MUST show a message for its cause and store nothing. Lost access shows the reconnect state, missing edit or create permission says Desk needs it, a table that is gone reloads the list, and Notion being unreachable invites a retry.
- **FR-002.7**: Each scenario in Stories 5 and 6 MUST be covered by an automated test against the mocked Notion. Creating at the workspace top level MUST also be checked once against real Notion on staging before the fix is released.
- **FR-002.8**: Failed list, link and create calls MUST be logged as FR-001.12 describes.
- **FR-003.1**: The list of connectable providers MUST include Google or Microsoft only when its flag is on **and** the server has that provider's credentials.
- **FR-003.2**: The connect step (`/connections/:provider/start`) MUST never answer with JSON. Every refusal MUST send the user to Connections with an error code the page has copy for: provider unavailable, no capability requested, unknown provider, or account limit reached. A signed-out visitor MUST be sent to sign in, returning to Connections.
- **FR-003.3**: Reconnecting an account whose provider has no credentials MUST answer with a `feature_unavailable` error the page shows as "not available on this server", not `validation_failed`.
- **FR-003.4**: Staging and production MUST receive Google sign-in, Google panels and Microsoft credentials from repository secrets on every deploy when both halves of a pair are set, refuse to deploy when only one half is set, and start without that provider when neither is.
- **FR-003.5**: Each scenario in Story 7 MUST be covered by an automated test, and the unconfigured-provider case MUST have a test that fails against today's behaviour before the fix is written.
- **FR-004.1**: When a provider offers mail, Connections MUST let the user connect it for mail directly, without connecting calendar first. For Google this is a Connect Gmail button beside Connect Calendar that requests the mail capability only.
- **FR-004.2**: When no provider offers mail, the inbox panel's empty state MUST say mail accounts can't be connected on this server yet and MUST NOT link to Connections. If the provider list can't be loaded, the link stays.
- **FR-004.3**: Each scenario in Story 8 MUST be covered by an automated test, and the missing Connect Gmail MUST have a test that fails against today's behaviour before the fix is written.
- **FR-005.1**: The `@local` smoke test MUST reach Default currency through `/settings#st-currency`.
- **FR-005.2**: A ci-project test MUST change the default currency through the Settings screen by the same route, so a Settings layout change fails CI before the nightly run.
- **FR-006.1**: A wake from auto-stop MUST NOT log a failed health check before the app listens. The grace period is raised to cover boot plus migrations, in the one `fly.toml` staging and production share.
- **FR-006.2**: Whether staging keeps one machine running (`min_machines_running = 1`) is Rostom's decision because it costs money. Until he decides, cold starts stay and the hourly jobs safety net remains the backstop.
- **FR-007.1**: A failed sync MUST store and show one of two fixed messages, chosen by cause: "Notion answered with an error (HTTP n)." for a Notion error, and "An unexpected error stopped the sync." for anything else. The error's own text is never stored or shown.
- **FR-007.2**: Each failed sync MUST log one `notion.sync` line with the hashed user id and Notion's error code, or `sync_failed` when the cause is not Notion's, never the error's text.
- **FR-008.1**: A signed-in request MUST validate and extend its session in one database statement, and MUST NOT wait for that statement before loading a user it has already seen on that session.
- **FR-008.2**: The web app MUST start `/me`, `/flags` and the target view's code together on first load, and the month view MUST request the widget data alongside its own data; the strip still mounts after the month data (spec 003 R7).
- **FR-008.3**: Opening the month view MUST ask for a widget refresh when any reading is older than an hour, and `POST /widgets/refresh` MUST fetch the caller's due readings before it answers.
- **FR-008.4**: Hashed assets MUST be served compressed with a one-year immutable cache; every other file MUST be `no-cache`.
- **FR-008.5**: Putting the app and the database in one region, and suspending instead of stopping idle machines, are Rostom's decisions (region move, cost); see T099 and T100.
- **FR-009.1**: When the sync direction includes Notion to Desk, every sync MUST import each readable Notion row that isn't linked to a Desk expense, whatever its edit time.
- **FR-009.2**: A Notion row whose Expense ID names a Desk expense that isn't deleted and has no Notion link MUST be linked to that expense instead of imported, and that expense MUST NOT be created again in Notion.
- **FR-009.3**: A successful pass MUST set the connection's sync marker to two minutes before the pass started, not to the time it finished.
- **FR-009.4**: A linked pair whose expense content already matches MUST produce no write on either side and no conflict, whatever their timestamps.
- **FR-010.1**: The month view's entries MUST be ordered by expense date, newest first, by default, and entries on the same date MUST show the one added last first.
- **FR-010.2**: The entries table's Date and Amount headers MUST be buttons. Activating a column that isn't the current sort sorts it descending; activating the current one flips it. The sorted header carries `aria-sort` with its direction and the other sortable header carries `none`. Amount sorts by the default-currency amount, with ties by date and then order added.
- **FR-010.3**: Below 480 px, a native Sort select with the four orders MUST appear beside the Category filter and share the headers' state.
- **FR-010.4**: The chosen order MUST persist on the device across reloads and month changes; a missing or unreadable stored value falls back to the default.
- **FR-010.5**: Sorting MUST apply after the search and category filters and before the shown-rows limit.
- **FR-010.6**: Each scenario in Story 14 MUST be covered by an automated test, and FR-010.1 MUST have a test that fails against today's code before the fix is written. The change follows the project's design-tool steps for UI work.
- **FR-009.5**: Each scenario in Story 13 MUST be covered by an automated test. FR-009.1 and FR-009.3 MUST each have a test that fails against today's code before the fix is written, and an e2e `ci` scenario MUST cover scenario 1 through the month view.

### Key Entities

- **Bug entry**: one row in the Bug Register — ID, title, when and where found, severity, status (Open, In progress, Fixed in <version>) — plus its diagnosis, stories, requirements and criteria in this spec.
- **Notion connection**: a user's link to one Notion workspace — workspace name, chosen expenses database, sync direction, status (connected; sync error — retried automatically on the next cycle; reconnect needed — only the user can clear it; disconnected), last sync time and last error, plus its access and renewal credentials, both stored encrypted. At most one per user.
- **Connect attempt**: a single-use record, valid for 10 minutes, tying an outgoing trip to Notion to the signed-in user who started it.
- **Layout match** (BUG-002): how a shared Notion table compares with the expense layout. It is ready, fixable (with the list of columns Desk would add) or not a match. It is worked out each time tables are listed or linked, and never stored.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001.1**: On an environment without Notion set up, 0 of 10 visits to Connectors show an error toast; all 10 show the unavailable state.
- **SC-001.2**: On staging, a user with a Notion account goes from clicking Connect to seeing their workspace name in under 1 minute, excluding time spent choosing pages on Notion's screen.
- **SC-001.3**: Every way a connect attempt can end (success, cancel, expired, failed, no pages shared) lands the user on Connectors with a message specific to that outcome — 5 of 5 outcomes, none showing raw error output.
- **SC-001.4**: After access is revoked in Notion, the connection shows "Reconnect needed" within 10 minutes (one 5-minute sync cycle plus scheduling delay), and no further sync attempts are made for it.
- **SC-001.5**: No request made by the web app returns a web page where data was expected, verified across all routes by an automated check.
- **SC-002.1**: A user with no expenses table in Notion goes from "Connected to <workspace>" to a linked, syncing table with one action, in under 30 seconds, without opening Notion.
- **SC-002.2**: Rostom's existing table, which lacks Currency and Expense ID, is offered as fixable. After linking, the first sync writes every expense with no missing-column errors.
- **SC-002.3**: In a workspace sharing an unrelated table alongside the expense table, the picker offers 0 unrelated tables.
- **SC-002.4**: Comparing a linked table's columns before and after linking shows additions only, never a renamed, retyped or removed column.
- **SC-003.1**: Every way the connect step can refuse (5 of 5: unconfigured, no capability, unknown provider, limit reached, signed out) lands on a page a person can read; 0 show JSON.
- **SC-003.2**: On a server without a provider's credentials, 0 of 10 visits to Connections offer that provider.
- **SC-003.3**: After the owner adds the Google panels secrets, a staging user goes from Connect Google to Google's consent screen in one click.
- **SC-004.1**: With Gmail offered, a user goes from the inbox panel's empty state to Google's consent screen asking for mail in two clicks, without connecting calendar first.
- **SC-004.2**: With no mail provider offered, 0 inbox empty states link to a page that can't connect mail.
- **SC-005.1**: Three consecutive nightly e2e-local runs pass after the fix.
- **SC-006.1**: Five forced wakes of staging log 0 failed health checks.
- **SC-007.1**: After a sync fails on a database write, Connectors' Last error and the API's `lastError` contain no SQL text and no user id.
- **SC-008.1**: On the preview with a warm machine, every request the month view needs has started within one round trip of `/me` returning (two rounds instead of four).
- **SC-008.2**: A weather reading two hours old is replaced within a few seconds of opening the month view.
- **SC-009.1**: In the API suite, 10 of 10 Notion rows given an edit time at or before the last sync's finish appear in Desk after the next sync.
- **SC-009.2**: Of two syncs in a row with no change, the second writes 0 Notion pages, 0 expense updates and 0 versions.
- **SC-009.3**: On production, after the 16 Dec duplicates are removed, the first sync on the fixed release brings Desk's total for every month level with the Notion table's, with no row edited by hand.
- **SC-010.1**: With a month seeded out of date order, 0 entries appear above an entry with a later date under the default order.
- **SC-010.2**: Each of the four orders is reachable from the keyboard in at most two activations at 1280 px and one selection at 360 px, and axe reports no violations on the sorted table.
- **SC-010.3**: After choosing an order, 10 of 10 reloads show that order.

## Assumptions

- Rostom creates the Notion public integration (an owner task, since it involves an external account): its name follows the working name "Desk" until ADR-0002 settles the product name, and it needs a logo, a privacy policy and a terms page, which the landing site can host.
- The integration registers exactly two return addresses, staging and production. Preview environments rely on the mocked Notion, as the e2e-ci suite already does.
- Submitting the integration for Notion's public review is out of scope; it only affects a listing in Notion's integration gallery, not whether users can connect.
- Notion's OAuth flow (checked 2026-09-26) returns a refresh token alongside the access token, offers a token-revocation endpoint, and reports a cancelled consent as `error=access_denied` on the return. Connections made before this fix stored no refresh token; they keep working until access is refused, then follow Story 4's reconnect path.
- The Notion sync behaviour itself (two-way sync, database schema, conflict handling from spec 001) is unchanged; only connecting, disconnecting, availability and failure reporting are in scope for BUG-001.
- BUG-002 changes only how a table is found, fixed, created and linked. The expense layout, sync and conflict handling are unchanged. The Notion integration already has the insert-content capability that creating a table needs (`docs/runbooks/notion-integration.md`).
- BUG-003 needs an owner step outside code: create the Google panels OAuth client (Calendar API enabled, `calendar.readonly` on the consent screen, redirect URIs `https://ros-desk-staging.fly.dev/connections/google/callback` and the production equivalent), and likewise the Microsoft app registration, then add `STAGING_`/`PRODUCTION_` repository secrets for each pair. Google keeps an unverified app in testing mode with up to 100 named test users until its verification is done; Gmail stays behind `panels.google_mail` and the CASA assessment (ADR-0004).
- Work on this spec starts after specs 001–004 are finished, per Rostom's instruction of 2026-09-26.
- BUG-009 changes only which rows a sync reads and where its marker goes. How a row maps to an expense, the conflict rules and when syncs run (every 5 minutes, and 10 seconds after a write) are unchanged. Notion rounds edit and creation times down to the minute, per its changelog as checked on 2026-12-16.
- BUG-010 changes only the month view's entries panel and the board table's column mode. The API's list order and paging, and every other list, are unchanged.

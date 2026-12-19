# Implementation Plan: Fix Found Bugs — BUG-001 (Notion connection)

**Branch**: to be named when work starts (`phase-N/005-bug-001-notion`, per CLAUDE.md conventions) | **Date**: 2026-09-26 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/005-fix-found-bugs/spec.md`

This spec is a living bug register; this plan covers **BUG-001** only. Each later bug gets its own section appended here (and its own research/data-model/contracts entries), never a rewrite of this one.

## Summary

The Notion connection fails everywhere because no environment has Notion credentials, and an unconfigured feature answers with the SPA's `index.html` (200) instead of an error, which the web client can't parse. The fix has four parts, in delivery order:

1. **Honest failure** (Story 1, FR-001.1–.3): an unconfigured server mounts a small stub that answers `/notion/*` with a JSON `503 feature_unavailable` (and redirects the two browser-navigation routes to Connectors); the SPA fallback serves HTML only to requests that ask for HTML; `apiFetch` turns an unreadable 2xx body into an `ApiError`; Connectors gets a distinct "not available on this server" state.
2. **Configuration** (Story 2, FR-001.4): deploy workflows set `NOTION_CLIENT_ID`/`NOTION_CLIENT_SECRET` on Fly apps when the matching repo secrets exist; `worker.ts` wires Notion from its env like `node.ts` does.
3. **Callback outcomes** (Story 3, FR-001.6–.8, .12): the callback never shows raw JSON — it redirects to `/settings/connectors?notion=<outcome>`; the OAuth state cookie is bound to the user and single use; after a successful exchange the server checks whether any pages were shared.
4. **Renewal and revocation** (Story 4, FR-001.9–.10): store Notion's refresh token encrypted, renew once on a 401 before giving up, add a `reconnect_needed` status that sync skips, revoke at Notion on disconnect.

No new dependency, no new table, one migration (a nullable column plus a status value).

## Technical Context

**Language/Version**: TypeScript, Node 22 LTS (Stage 1) and Cloudflare Workers (Stage 2)

**Primary Dependencies**: existing only — Hono, Drizzle, zod, Vue 3/Pinia; Notion calls use `fetch` through `packages/connectors/src/notion/client.ts`

**Storage**: Postgres 16 (Neon); `notion_connections` gains `refresh_token_enc bytea NULL`; `status` gains the value `reconnect_needed`

**Testing**: Vitest (unit + API with Hono test client and Testcontainers Postgres), recorded Notion fixtures + `FakeNotion`, Playwright e2e-ci against `infra/mocks` Notion routes, e2e-local on staging for the real OAuth round trip

**Target Platform**: Fly.io (`node.ts`) now; Cloudflare Workers (`worker.ts`) must stay green in `worker-build`

**Project Type**: web application (pnpm monorepo: `apps/api`, `apps/web`, `packages/*`)

**Performance Goals**: SC-001.2 — Connect to "Connected to <workspace>" under 1 minute excluding Notion's own screen; the added no-pages check is one Notion search call (page size 1)

**Constraints**: no token or token fragment in any log (FR-001.12); revoke at Notion is best effort with a 5 s timeout and never blocks local disconnect; previews cannot receive Notion's redirect (unregistered URI) and stay in the unavailable state

**Scale/Scope**: one connection per user (existing unique constraint); ~15 files touched across api, web, contracts, db, connectors, mocks, workflows

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design (below).*

| Principle | Check | Result |
|---|---|---|
| I. Test-First | Every change starts from a failing test; FR-001.11 names the first one (unconfigured server returns JSON, not HTML). Quickstart lists the test per story. Coverage on `api` must not drop. | Pass |
| II. One Codebase, Two Runtimes | Stub, error envelope and `notFound` live in `app.ts` (shared); `worker.ts` gets the same Notion wiring as `node.ts`; no new dependency — refresh and revoke are plain `fetch`. `worker-build` must stay green. | Pass |
| III. Money Is Exact | Not touched. | N/A |
| IV. Every User Is an Island | `/notion/*` routes already sit in the ownership matrix; the OAuth state cookie is newly bound to the user id so a callback can't attach one user's Notion to another's session. Matrix rows added for the stub (503 for both users, no leakage). | Pass |
| V. Decide Once, Write It Down | Decisions recorded in spec Clarifications and `research.md`; the new error code is a contracts change regenerated into `openapi.json`. No ADR reopened. | Pass |
| VI. Simplicity and Finished Surfaces | No table for connect attempts (a user-bound cookie does it); one status value instead of a state machine; Connectors gets skeleton/empty/error/unavailable states with copy per error code. No feature flag: this fixes an existing screen's behaviour. | Pass |
| Security baseline | Tokens encrypted with the existing secret box; refresh token rotated on use; secrets only via env/repo secrets; `.env.example` unchanged (vars already listed). | Pass |

## Project Structure

### Documentation (this feature)

```text
specs/005-fix-found-bugs/
├── spec.md              # living bug register
├── plan.md              # this file
├── research.md          # Phase 0 — BUG-001 decisions R1–R10
├── data-model.md        # Phase 1 — notion_connections changes, connect-attempt cookie
├── quickstart.md        # Phase 1 — validation per story
├── contracts/
│   └── notion-api.md    # Phase 1 — /notion/* behaviour, redirect outcomes, error code
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
packages/contracts/src/
├── errors.ts                  # + 'feature_unavailable'
└── notion.ts                  # status enum + 'reconnect_needed'; outcome enum
packages/db/
├── src/schema.ts              # notion_connections.refresh_token_enc
└── migrations/0009_*.sql      # generated
packages/connectors/src/notion/
├── client.ts                  # refreshToken(), revokeToken(), hasSharedContent()
├── fake.ts                    # same, plus scripted refresh/revoke outcomes
└── fixtures/                  # recorded token-refresh, revoke, empty-search responses
apps/api/src/
├── app.ts                     # stub when Notion unconfigured; JSON notFound
├── node.ts                    # SPA fallback only for Accept: text/html
├── worker.ts                  # wire Notion from env
├── routes/notion.ts           # start/callback redirect outcomes; user-bound state
└── services/notion.ts         # store refresh token; renew-once; reconnect_needed; revoke; logging
apps/api/test/
├── notion.test.ts             # extended
├── notion-unavailable.test.ts # new — FR-001.1 first failing test
└── routes-json.test.ts        # new — SC-001.5 every route answers JSON
apps/web/src/
├── api/client.ts              # unreadable 2xx → ApiError
├── views/ConnectorsView.vue   # unavailable / outcome / reconnect states
└── views/MonthView.vue        # small reconnect indicator
infra/mocks/src/notion-fake-routes.ts  # refresh, revoke, denied, empty search
tests/e2e/tests/notion.spec.ts         # ci scenarios per outcome; @local real round trip
.github/workflows/deploy-{staging,fly}.yml  # optional Notion secrets step
```

**Structure Decision**: existing monorepo layout; no new package or app. Changes are confined to the Notion slice plus two cross-cutting fixes (SPA fallback, `apiFetch`) that close the bug class, not just this instance.

## Complexity Tracking

No constitution violations to justify.

## Post-design Constitution Re-check

Re-checked after writing `data-model.md` and `contracts/notion-api.md`: still passing. The one design choice that touched a principle — keeping connect attempts in a cookie rather than a table — is covered under IV (user-bound value) and VI (no new table). The cross-cutting `notFound`/SPA-fallback change affects every route; `routes-json.test.ts` guards it for both runtimes via `createApp`.

---

# BUG-002: Linking Notion needs a hand-built table

**Branch**: `fix/005-bug-002-notion-database` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md), Stories 5 and 6, FR-002.1–.8

## Summary

After connecting, Connectors should find the user's expense table among the tables shared with Desk, add any missing columns when the user links it, and create the table itself when none matches. Most of the code exists but isn't wired up. The server gets one pure classifier (`classifyLayout`: ready, fixable or none) that replaces `isCompatible`, a layout check and fix inside `setConnection`, a paginated search, and a create route that makes a private "Expenses" table at the top level of the workspace and links it in one call. On the web side, the Sync panel in `ConnectorsView.vue` offers only matching tables, names the columns it will add, and puts "Create Expenses table in Notion" first when nothing matches.

There is no new dependency, table, migration or error code. One assumption needs real Notion to confirm: that a public connection may create a database with a workspace parent (research R13). A staging check gates the release, and the fallback is already written down.

## Call paths

```calls list shared tables with their match
  GET /notion/databases @ apps/api/src/routes/notion.ts:133
~   listDatabases() @ apps/api/src/services/notion.ts:392
~     searchDatabases() @ packages/connectors/src/notion/client.ts:198
+     classifyLayout() @ packages/connectors/src/notion/known-layout.ts:22
-   isCompatible() @ apps/api/src/services/notion.ts:77
```
note: search follows next_cursor for up to 10 pages and skips tables in the trash.

```calls link a chosen table
  PUT /notion/connection @ apps/api/src/routes/notion.ts:118
~   setConnection() @ apps/api/src/services/notion.ts:409
~     databaseCall() @ apps/api/src/services/notion.ts:381
~       ensureLayout() @ packages/connectors/src/notion/client.ts:251
+         classifyLayout() @ packages/connectors/src/notion/known-layout.ts:22
```
note: the row is updated only after ensureLayout succeeds; databaseCall maps Notion 403/404/5xx to existing codes.

```calls create and link in one action
  POST /notion/databases @ apps/api/src/routes/notion.ts:139
~   createDatabase() @ apps/api/src/services/notion.ts:402
~     createDatabase() @ packages/connectors/src/notion/client.ts:231
~     setConnection() @ apps/api/src/services/notion.ts:409
```
note: the parent becomes the workspace; the body carries only the sync direction, and the response is { connection }.

## Screens

```screen create Connectors, no matching table
title: Sync
text: None of the tables shared with Desk has the expense layout. 3 skipped. (new) (1)
row:
  field: Sync direction
  button: Create Expenses table in Notion (new) (2)
row:
  button: Sync now
  button: Disconnect
```
1: **Honest count.** The skipped number tells a user with a hand-made table why it isn't offered (wrong title name or column type).
2: **One action.** Creates, links and starts sync; the button shows a spinner and stays disabled while the call runs.

```screen pick Connectors, matching tables found
title: Sync
field: Notion table, "💷 Expenses · ready" (changed) (3)
text: Desk will add Currency and Expense ID to this table. (new) (4)
row:
  field: Sync direction
  button: Link table (changed) (5)
  button: Create a new table (new)
row:
  button: Sync now
  button: Disconnect
```
3: **Matches only.** Ready tables first, then fixable; preselected when exactly one is ready and nothing is linked yet. Options are keyed by data source id, not database id.
4: **Shown for fixable tables only.** It names the exact columns `ensureLayout` will add, so linking holds no surprise.
5: **Renamed from "Save table".** Errors branch on code: 403 says Desk needs edit access, 404 reloads the list, 409 shows the reconnect state, 503 invites a retry.

## Constitution Check (BUG-002)

*Gate before research, re-checked after design below.*

| Principle | Check | Result |
|---|---|---|
| I. Test-First | Each change starts from a failing test. `classifyLayout` gets a table-driven unit test (ready, fixable with missing list, title named Name, Amount as text, empty). Client tests cover pagination, the trash skip, the workspace parent and the `ensureLayout` refusal. API tests cover list order and `match`, PUT refusing `none` and adding columns, POST creating and linking, and each error mapping. `ConnectorsView.test.ts` covers the three panel states. e2e-ci covers no match → create and fixable → link. | Pass |
| II. One Codebase, Two Runtimes | Plain `fetch` through the existing client; no dependency. `worker-build` stays green. | Pass |
| III. Money Is Exact | Not touched. | Pass |
| IV. Every User Is an Island | Both routes already sit in `ownership.test.ts` (lines 316–317); the POST row's body changes to `{ direction }`. The server re-reads every chosen table with the user's own token before linking, so a foreign data source id can't be linked. | Pass |
| V. Decide Once, Write It Down | R12–R17 in `research.md`; the spec's 2026-11-29 clarifications are marked agent-chosen for Rostom's veto. The contract change is regenerated into `openapi.json`. This meets spec 001 FR-014; no ADR is reopened. | Pass |
| VI. Simplicity and Finished Surfaces | One pure function replaces one; no table, column or error code. The Sync panel keeps skeleton, empty, error and per-code copy. No flag: it completes a shipped screen (constitution 1.1.1), as BUG-001 did. The screen change runs the CLAUDE.md design tools (audit, impeccable, `impeccable detect` at 360 and 1280, finish review) and refreshes the Connectors visual baselines. | Pass |
| Security baseline | A created table is private to the connecting user. Bodies are parsed with zod at the route. Failures log only Notion's error code (FR-001.12). | Pass |

## Project Structure (BUG-002)

```text
packages/connectors/src/notion/
├── known-layout.ts      # + classifyLayout(properties) → { match, missing }
├── client.ts            # searchDatabases paginates and skips trash; createDatabase(title) with workspace parent; ensureLayout refuses 'none' (NotionLayoutError)
├── client.test.ts       # pagination, trash, workspace parent, refusal
└── fake.ts              # typed properties; scriptable tables (ready / fixable / none); create adds its own table
packages/contracts/src/notion.ts   # NotionDatabaseOption: compatible → match + missing; CreateNotionDatabaseRequest → { direction }
packages/contracts/openapi.json    # regenerated
apps/api/src/services/notion.ts    # listDatabases sorts by match; setConnection runs ensureLayout first; createDatabase creates then links; databaseCall maps 403/404/5xx; isCompatible removed
apps/api/src/routes/notion.ts      # POST /notion/databases → 201 { connection }
apps/api/test/notion.test.ts       # extended
apps/api/test/ownership.test.ts    # POST body updated
apps/web/src/views/ConnectorsView.vue (+ .test.ts)   # match-only picker, columns-to-add line, create action, per-code errors, no_pages copy
infra/mocks/src/notion-fake-routes.ts   # typed search results; GET /data_sources/:id returns the table's real columns
tests/e2e/tests/notion.spec.ts     # no match → create; fixable → link; Connectors visual baselines refreshed
CHANGELOG.md                       # Fixed: BUG-002
```

**Structure Decision**: everything stays inside the existing Notion slice. No new file outside tests.

## Post-design Constitution Re-check (BUG-002)

Re-checked after writing the BUG-002 section of `data-model.md` (the wire shapes it and research R14 and R16 pin are the contract; `packages/contracts/src/notion.ts` stays the source of truth): still passing. The one point near a principle is the workspace-parent assumption (V, decide and write it down). It is recorded as a risk with its fallback in R13 and gated by the staging check FR-002.7 requires, not left implicit.

---

# BUG-003: Google connect shows raw JSON

**Branch**: `fix/005-bug-002-notion-database`, shared with BUG-002 (Rostom, 2026-11-29: all bugs stay on this branch) | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md), Story 7, FR-003.1–.5

## Summary

Staging has no Google panels or Microsoft credentials, yet the Connections page offers both, and the connect step answers its refusal as raw JSON in the browser. The fix has three small parts. `/connections/providers` offers a provider only when it is configured and flagged. `/:provider/start` turns every refusal into a redirect back to Connections with an error code the page already knows how to word. The deploy workflows pass the Google sign-in, Google panels and Microsoft credential pairs from repository secrets, mirroring the Notion step. Then the owner adds the secrets. No dependency, migration or new error code is needed: `feature_unavailable` already exists.

## Call paths

```calls connect step lands every refusal on a page
  navigateToOAuth() @ apps/web/src/views/ConnectionsView.vue:138
~   GET /connections/:provider/start @ apps/api/src/routes/connections.ts:219
+     refuse() @ apps/api/src/routes/connections.ts:146
~     beginOAuthFlow() @ apps/api/src/routes/connections.ts:78
~   connectErrorCopy() @ apps/web/src/utils/errors.ts:72
```
note: refuse() 302s to /settings/connections?error=<code>; GET /connections/providers (line 150) also checks deps.google and deps.microsoft before offering either.

## Constitution Check (BUG-003)

| Principle | Check | Result |
|---|---|---|
| I. Test-First | The first test fails today: with `google: undefined`, `GET /connections/google/start?capabilities=calendar` must answer 302 to `/settings/connections?error=provider_unavailable`. Then the providers list, the other refusals, signed-out start, reconnect's 503 and the new copy. | Pass |
| II. One Codebase, Two Runtimes | Shared route code only; `worker.ts` already passes `google: undefined`, which the fix now handles honestly. | Pass |
| III. Money Is Exact | Not touched. | Pass |
| IV. Every User Is an Island | No data access changes; the ownership matrix rows for `/connections/*` keep passing with the new redirect statuses. | Pass |
| V. Decide Once, Write It Down | R18–R20; spec 002's `contracts/api.md` start row is updated to say refusals redirect. | Pass |
| VI. Simplicity and Finished Surfaces | One condition per provider, one local redirect helper, two copy lines, one deploy step per job. Every refusal has its own copy. No flag: it fixes a shipped screen. | Pass |
| Security baseline | Secrets only through repository secrets and `flyctl secrets set --stage`; the both-or-neither rule stops a half-configured provider. | Pass |

## Project Structure (BUG-003)

```text
apps/api/src/routes/connections.ts       # providers gated on config; start refusals redirect; beginOAuthFlow → feature_unavailable
apps/api/test/connections*.test.ts       # unconfigured provider, refusals, signed-out start, reconnect 503
apps/web/src/utils/errors.ts (+ test)    # copy for provider_unavailable, invalid_request
.github/workflows/deploy-staging.yml     # Google panels + Microsoft secrets step
.github/workflows/deploy-fly.yml         # same, staging and production jobs
specs/002-mail-calendar-panels/contracts/api.md   # start row: refusals redirect
docs/runbooks/                           # owner steps for the Google client and Microsoft app (new runbook, like notion-integration.md)
CHANGELOG.md                             # Fixed: BUG-003
```

**Structure Decision**: confined to the connections route, its copy and the two deploy workflows.

---

# BUG-004: Connect a mail account leads to calendar consent

**Branch**: `fix/005-bug-002-notion-database` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md), Story 8, FR-004.1–.3

## Summary

The server already offers Google with calendar and mail when `panels.google_mail` is on, but the Google card in `ConnectionsView.vue` renders one button that always calls `navigateToOAuth(provider.id, 'calendar')` (line 278). The fix adds a Connect Gmail button there, shown when `provider.capabilities` includes `mail`, which calls `navigateToOAuth('google', 'mail')`. `InboxPanel.vue` reads the provider list through the existing fetch in `apps/web/src/api/connections.ts`; when no provider offers mail, its empty state says so instead of linking. No server change, dependency or contract change is needed. Research R21 holds the reasoning.

## Constitution Check (BUG-004)

| Principle | Check | Result |
|---|---|---|
| I. Test-First | A view test for Connect Gmail fails today (FR-004.3); the inbox panel test covers both empty states. | Pass |
| II. One Codebase, Two Runtimes | Web only. | Pass |
| III. Money Is Exact | Not touched. | Pass |
| IV. Every User Is an Island | No data access changes; the providers list is per-user already. | Pass |
| V. Decide Once, Write It Down | R21. Per-capability grants follow spec 002 and ADR-0004. | Pass |
| VI. Simplicity and Finished Surfaces | One button and one conditional empty state. A failed provider fetch keeps today's link. The CLAUDE.md design tools run on both components. | Pass |
| Security baseline | Gmail stays behind `panels.google_mail`; nothing is offered that the flag doesn't allow. | Pass |

## Project Structure (BUG-004)

```text
apps/web/src/views/ConnectionsView.vue (+ .test.ts)          # Connect Gmail when mail is offered
apps/web/src/components/today/InboxPanel.vue (+ .test.ts)    # empty state branches on whether any provider offers mail
```

**Structure Decision**: two web components and their tests; no file shared with BUG-002 or BUG-003.

---

# BUG-005 and BUG-006: nightly smoke drift, staging cold-start health check

**Branch**: `fix/005-bug-002-notion-database` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md), Stories 9 and 10, FR-005.1–.2, FR-006.1–.2

## Summary

BUG-005 is a test that lost its way: Settings gained tabs on 2026-11-25 and the `@local` smoke test still opens the Account tab. The fix opens `/settings#st-currency`, the hash link `SettingsView.vue` already resolves (line 152). A new ci-project test changes the default currency the same way, so the next layout change fails a pull request instead of the nightly run. BUG-006 is operational. Staging scales to zero, and a wake logged a failed health check while the app was still booting. The plan reproduces it on purpose, raises the check's grace period in `infra/fly/fly.toml`, and leaves the always-on choice to Rostom because it costs money. No app code changes. Research R22 and R23 hold the reasoning.

## Constitution Check (BUG-005, BUG-006)

| Principle | Check | Result |
|---|---|---|
| I. Test-First | BUG-005 is a test defect: the fixed smoke test is the proof, and the new ci test closes the gap that hid it. BUG-006 is proved by forced wakes (SC-006.1). | Pass |
| II. One Codebase, Two Runtimes | Fly config only; Workers has no machine to wake. | Pass |
| III. Money Is Exact; IV. Every User Is an Island | Not touched. | Pass |
| V. Decide Once, Write It Down | R22, R23; the always-on choice is recorded as Rostom's (FR-006.2). | Pass |
| VI. Simplicity and Finished Surfaces | One URL, one test file, one config value. | Pass |
| Security baseline | Nothing new. | Pass |

## Project Structure (BUG-005, BUG-006)

```text
tests/e2e/tests/smoke.spec.ts               # /settings#st-currency
tests/e2e/tests/settings-currency.spec.ts   # new ci-project test of the same control
infra/fly/fly.toml                          # health check grace_period
```

**Structure Decision**: tests and one config value; no file shared with BUG-002 to BUG-004.

## Summary (BUG-009, BUG-010)

BUG-009 is two small changes to code that already exists. In `packages/core/src/sync/diff.ts`, the last loop imports every readable remote row that matches no local row, whatever its edit time. A new first step links a remote row whose Expense ID names a live local row with no Notion link: it goes on a new `toLink` list, which the service stores as that row's `notion_page_id`, so neither side creates a copy. A matched pair whose content already agrees is skipped on every pass, not only on a full reconcile. In `apps/api/src/services/notion.ts`, `syncWith` reads the clock before it queries Notion and stores that time minus two minutes as the cursor. The skip is what keeps the earlier cursor from bouncing each pass's own writes back and forth. BUG-010 is in the web app only. A pure comparator orders the month's entries. `DataTable`'s column mode gains sortable columns, reusing the category mode's header buttons and `aria-sort`. The month view keeps the choice in `localStorage` and shows a native select below 480 px.

## Call paths (BUG-009)

```text
cron / Sync now / write trigger → applySync → syncWith
  t0 = clock.now()
  query every page (paged) → map → diff(local, remote, cursor, direction)
    → toLink (Expense ID) · toNotion · toLocal (every unmatched row) · conflicts (unequal pairs only)
  apply in that order
  cursor = t0 − 2 min
```

## Constitution Check (BUG-009, BUG-010)

| Principle | Check | Result |
|---|---|---|
| I. Test-First | Failing `diff` tests for the cursor gate, Expense ID linking and the equal-pair skip; API tests with the mocked Notion; a comparator unit test and a `DataTable` test; one e2e `ci` scenario per bug. | Pass |
| II. One Codebase, Two Runtimes | Pure core and web changes; `syncWith` runs the same on Workers. | Pass |
| III. Money Is Exact | Amount sorts on integer minor units in the default currency. | Pass |
| IV. Every User Is an Island | Linking by Expense ID only looks at the syncing user's rows; no new route, so the ownership matrix is unchanged. | Pass |
| V. Decide Once, Write It Down | Spec clarifications of 2026-12-16 (BUG-009, BUG-010). | Pass |
| VI. Simplicity and Finished Surfaces | No new dependency; no API or contract change for BUG-010; the sort headers keep the focus ring and work at 360 and 1280. | Pass |
| Security baseline | Nothing new; `localStorage` holds only a sort key. | Pass |

## Project Structure (BUG-009, BUG-010)

```text
packages/core/src/sync/diff.ts             # BUG-009: import unmatched rows always; toLink by Expense ID; skip equal pairs
packages/core/src/sync/diff.test.ts
apps/api/src/services/notion.ts            # BUG-009: cursor = pass start − 2 min; store toLink page ids
apps/api/test/notion.test.ts
infra/mocks/src/notion-fake-routes.ts      # BUG-009: a test can set a page's last_edited_time, if it can't already
tests/e2e/tests/notion.spec.ts             # BUG-009: a late row reaches the month view
apps/web/src/utils/sort-expenses.ts        # BUG-010: comparator and stored-choice parsing (new)
apps/web/src/utils/sort-expenses.test.ts
packages/ui/src/components/DataTable.vue   # BUG-010: sortable columns in column mode
packages/ui/src/components/DataTable.test.ts
apps/web/src/views/MonthView.vue           # BUG-010: order, header sort, select below 480 px, localStorage
tests/e2e/tests/month-sort.spec.ts         # BUG-010 (new)
CHANGELOG.md
```

**Structure Decision**: BUG-009 touches core, API and mocks; BUG-010 touches web and ui. No file is shared, so the two phases can run in parallel.

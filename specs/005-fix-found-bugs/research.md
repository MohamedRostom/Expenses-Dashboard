# Research: Fix Found Bugs — BUG-001 (Notion connection)

Phase 0 decisions for BUG-001. Each later bug appends its own section. Code facts below were read from the repository on 2026-09-26; Notion facts from its OAuth documentation the same day.

## Findings that shaped the design

- `apps/api/src/app.ts:171` mounts `/notion/*` only when `deps.notion` is set; `node.ts:117-121` then serves `index.html` (200) for every unmatched request, including API calls. Confirmed live: `GET /notion/connection` → `200 text/html` on both Fly apps.
- `apps/api/src/worker.ts:55-58` hard-codes `notion: undefined` ("Not wired until a later task adds Cloudflare secrets").
- `services/notion.ts:505-512` sets `status: 'error'` for **every** sync failure, including `NotionAuthError` (401), and `syncNow` (line 316) only skips `disconnected` — so a revoked token retries forever.
- `exchangeCode` returns only `access_token`, `workspace_*`, `bot_id`; Notion's response also carries a `refresh_token`, which is discarded.
- `routes/notion.ts:59-73` throws `ApiError` from the callback, which the browser renders as raw JSON because the callback is a full-page navigation. `requireAuth` on `/notion/start` likewise returns JSON to a navigation.
- The OAuth state cookie `desk_notion_oauth_state` (600 s, HTTP-only, deleted on callback) is not tied to the user who started the flow.
- `ErrorCode` (`packages/contracts/src/errors.ts`) has no code for "feature not configured".

## R1 — What an unconfigured server answers

**Decision**: When `deps.notion` is undefined, `createApp` mounts a stub on `/notion/*`: JSON routes return `503` with `{ error: { code: 'feature_unavailable', message: 'Notion sync is not available on this server' } }`; `/notion/start` and `/notion/callback` redirect (302) to `/settings/connectors?notion=unavailable`. New `ErrorCode` value `feature_unavailable`.

**Rationale**: 503 says "this server can't do it right now", which is true and distinct from `404 not_found` (which Connectors already reads as "no connection yet" and would wrongly enable Connect). A generic code, not `notion_unavailable`, so Google/Microsoft connectors in spec 002 reuse it.

**Alternatives**: 404 (collides with "not connected"); hiding the Notion card entirely (users on a misconfigured server would never learn why); a `GET /features` endpoint the UI checks first (an extra round trip and a second source of truth).

## R2 — Closing the HTML-instead-of-data bug class

**Decision**: `node.ts`'s SPA fallback serves `index.html` only to `GET`/`HEAD` requests whose `Accept` header includes `text/html`; anything else calls `c.notFound()`. `createApp` sets `app.notFound` to return the JSON envelope `404 not_found`, so both runtimes answer unknown API paths with JSON.

**Rationale**: browsers send `Accept: text/html` on navigations; `fetch` from `apiFetch` sends `*/*` or JSON. This fixes the whole class (SC-001.5), not just Notion.

**Alternatives**: prefixing every API route with `/api` (large, breaking change across web, mocks, docs and the Worker route); an allowlist of SPA paths (drifts from `router.ts`).

## R3 — Client-side guard

**Decision**: `apiFetch` catches a JSON parse failure on a 2xx body and throws `ApiError('internal', 'Unexpected response from the server', res.status)`.

**Rationale**: FR-001.3 — any future misroute surfaces as a coded, readable error, and views branch on `code` (project rule: error copy branches on error code).

## R4 — Callback and start never show raw JSON

**Decision**: `/notion/start` redirects an unauthenticated visitor to `/login?next=/settings/connectors`. `/notion/callback` always ends in a redirect to `/settings/connectors?notion=<outcome>` with outcome ∈ `connected | no_pages | denied | expired | failed | unavailable`. Mapping: `error=access_denied` → `denied`; missing/mismatched/foreign-user state → `expired`; token exchange error or Notion unreachable → `failed`; success with nothing shared → `no_pages`. Nothing is stored for `denied`, `expired`, `failed`.

**Rationale**: Story 3 and SC-001.3 (5 of 5 outcomes land on Connectors with specific copy). Query-param outcomes keep the callback stateless and testable with the Hono client.

## R5 — Connect attempt: single use, 10 minutes, bound to the user

**Decision**: keep the cookie, rename it `__Host-desk_notion_oauth` (forces `Secure`, `Path=/`, no `Domain` — can't be planted by a subdomain), value `<random state>.<user id>`, `maxAge` 600 s, deleted on every callback. The callback requires the cookie's user id to equal the current session's user id.

**Rationale**: FR-001.6 and the "signed out / other account in between" edge case, with no new table (Principle VI). Replay fails because the cookie is gone after first use.

**Alternatives**: a `notion_oauth_attempts` table (durable but unnecessary for a 10-minute, single-browser flow); signing the cookie with HMAC (the `__Host-` prefix plus HTTP-only already prevents tampering by other origins).

## R6 — Detecting "no pages shared"

**Decision**: after a successful exchange, one Notion `search` call with `page_size: 1`; zero results → store the connection but redirect with `no_pages`; Connectors explains and offers "Reconnect to choose pages" (which runs `/notion/start` again — Notion's consent screen lets the user edit the selection).

**Rationale**: search only returns objects shared with the integration, so an empty result is exactly "nothing shared". One cheap call.

## R7 — Token renewal

**Decision**: store `refresh_token` encrypted in a new nullable column `refresh_token_enc`. On `NotionAuthError` during sync or any user-initiated Notion call: if a refresh token exists, `POST /v1/oauth/token` with `grant_type: refresh_token` (Basic auth, as for the code exchange), store the new access **and** refresh token (rotation), retry the original call once. If renewal fails or no refresh token exists (connections made before this fix), set `status = 'reconnect_needed'`. The update is conditional on the old encrypted refresh value so two concurrent renewals can't overwrite a newer token with an older one.

**Rationale**: spec Clarification Q1; renewal is invisible to the user (Story 4 scenario 1).

## R8 — Revoke on disconnect

**Decision**: `DELETE /notion/connection` calls Notion's revoke-token endpoint (Basic auth, body `{ token }`) with a 5 s timeout, logs the outcome, and then clears the local tokens regardless.

Account deletion (`DELETE /me`) calls the same revoke step before its cascading wipe (spec FR-001.10, second clarification session).

**Rationale**: spec Clarification Q2; best effort so a Notion outage never traps a user in a connection they want gone.

## R9 — Status model

**Decision**: `NotionConnectionStatus` becomes `connected | error | reconnect_needed | disconnected`. `error` stays for transient failures (rate limits, 5xx) and is retried by the next sync; `reconnect_needed` is terminal until a successful reconnect, is skipped by `syncNow` and `triggerSyncSoon`, and drives the Connectors "Reconnect Notion" state and a small indicator on the month view (which reads `GET /notion/connection`, ignoring 404/503).

**Rationale**: separates "try again later" from "only the user can fix this" with one extra enum value.

## R10 — Logging

**Decision**: through the existing `Logger` (`apps/api/src/adapters/logger.ts`, injected as `deps.logger`; Node and Worker adapters add Sentry), one structured event per failed exchange, renewal, revoke or refused access: `{ event: 'notion.oauth' | 'notion.sync' | 'notion.databases', outcome, userId, notionError }` where `notionError` is Notion's `error`/`code` string. Tokens, codes and the state value are never logged; a unit test asserts the logged payload contains no substring of the fake tokens.

**Rationale**: FR-001.12; enough to diagnose a repeat of BUG-001 from Fly logs.

## R11 — Configuration and environments

**Decision**: `deploy-staging.yml` and `deploy-fly.yml` get a step that runs `flyctl secrets set --stage NOTION_CLIENT_ID=… NOTION_CLIENT_SECRET=…` only when `STAGING_NOTION_CLIENT_ID` (resp. `PRODUCTION_…`) is set, mirroring the Resend step; both values are required together (`env.ts:36` already rejects one without the other). `worker.ts` builds `notion` from `env.NOTION_CLIENT_ID`/`SECRET` when both are present. Previews set nothing and show the unavailable state; e2e-ci keeps using `infra/mocks` via `NOTION_API_BASE`.

**Owner tasks** (outside code): create the Notion public integration with redirect URIs `https://ros-desk-staging.fly.dev/notion/callback` and `https://ros-desk-production.fly.dev/notion/callback`, then add the four repo secrets.

---

# Research: BUG-002 (linking needs a hand-built table)

## Findings that shaped the design

The pieces mostly exist and are unwired. `NotionClient.createDatabase`, `ensureLayout` and `searchDatabases` are built and tested, and `POST /notion/databases` is routed, but `ConnectorsView.vue` never calls the create route, and nothing in `apps/api` calls `ensureLayout`. The service's `isCompatible` passes any table without a type clash, including an empty one. Notion's API reference (read 2026-11-29) says a public connection can create a private page at the workspace level, and a data source can't gain a second title column.

## R12 — What counts as a matching table

**Decision**: a pure `classifyLayout(properties)` in `packages/connectors/src/notion/known-layout.ts` returns `{ match: 'ready' | 'fixable' | 'none', missing: string[] }`. `ready` means every `KNOWN_LAYOUT` column is present with its expected type. `fixable` means the title column is named `Expense`, `Amount` is `number`, `Date` is `date`, and no other known column has the wrong type; `missing` lists what `ensureLayout` would add, in `KNOWN_LAYOUT` order. Everything else is `none`. It replaces `isCompatible` in `apps/api/src/services/notion.ts`, which is deleted.

**Rationale**: Expense, Amount and Date are the columns that make a table an expense table, and Rostom's own table (missing Currency and Expense ID) lands in `fixable`, as FR-014 wants. Requiring the title to be named `Expense` keeps the fix additive: Notion allows one title per data source, so adding `Expense` beside a `Name` title would fail.

**Alternatives considered**: matching on the table's name (names vary by user and language); keeping `compatible` (an empty reading list passes, and linking it would add ten columns); only full matches (leaves Rostom's table out); renaming a `Name` title to `Expense` (changes the user's table, which FR-002.3 forbids).

## R13 — Where a created table goes

**Decision**: `createDatabase(title)` posts `parent: { type: 'workspace', workspace: true }`, so the table is private to the connecting user at the top level of their workspace. The `parentPageId` argument is removed.

**Rationale**: there's no page picker, it works when the user shared nothing (turning `no_pages` into a way forward), and a private table suits expense data. The create-database reference describes this ("or as a private page at the workspace level") and its request schema lists the `workspace` parent.

**Risk and check**: the same page also says the parent "must be a Notion page", so the docs disagree. FR-002.7 makes a real staging run the gate before release. If Notion refuses, the documented fallback is two calls: create a private page "Desk" with the workspace parent (documented for public connections on the create-page reference), then the table inside it with `page_id`. That fallback is a change inside `createDatabase` only.

**Alternatives considered**: a picker of shared pages as the parent (an extra screen, and a dead end when nothing is shared); building the two-call fallback now (a wrapper page in everyone's workspace to hedge a risk the staging check settles).

## R14 — Creating also links

**Decision**: `POST /notion/databases` takes `{ direction }`, creates the table named `Expenses`, calls `setConnection` with its ids, and answers `201 { connection }`, the same shape `PUT /notion/connection` returns. The title is fixed on the server.

**Rationale**: one user action and one round trip (FR-002.5), with no window where a table exists but isn't linked. Sync works by id, so the user can rename or move the table in Notion freely.

**Alternatives considered**: the client posting and then putting (two calls, and a half-done state when the second fails); a title field (a question nobody needs to answer before they have a table).

## R15 — The server re-checks layout when linking

**Decision**: `setConnection` first runs `ensureLayout(dataSourceId)` through `databaseCall`. `ensureLayout` already reads the data source; it now runs `classifyLayout` on what it read, throws `NotionLayoutError` for `none`, and otherwise adds the missing columns only. The row is updated only after that succeeds. A table Desk just created goes through the same path, where the check finds it ready and adds nothing; that one extra read buys a single code path.

**Rationale**: the client's `match` can be stale or forged, so the trust boundary is the server (FR-002.4). The read also proves the user's own token can still see the table, so one user can't link a data source id they don't have.

**Alternatives considered**: trusting the client's label (no check at the boundary); a separate validation call (the read `ensureLayout` already does is enough).

## R16 — Errors reuse existing codes

**Decision**: `databaseCall` maps Notion failures to existing codes. `NotionAuthError` stays `409 conflict` (the reconnect state). Notion `403` becomes `403 scope_denied` ("Desk needs edit access to that table in Notion" on link; "Desk isn't allowed to create pages in your workspace" on create). Notion `404` becomes `404 not_found` ("That table isn't shared with Desk any more", and the list reloads). Notion `5xx` or a network failure becomes `503 source_unreachable`, as `services/places.ts` does. `NotionLayoutError` becomes `422 validation_failed`. A 422 `validation_failed` carries `details.reason`, either `layout` (the table has no usable expense layout) or `notion_rejected` (Notion refused the change with another 4xx, 409 included). 429 and 5xx stay `503 source_unreachable`. Each failure is logged under `notion.databases` through the existing `logFailure`.

**Rationale**: the existing codes already say what happened, and the web app branches on code with copy per route (FR-002.6).

**Alternatives considered**: new `notion_*` codes (no information beyond what the existing codes and the route already carry).

## R17 — Listing many tables

**Decision**: `searchDatabases` follows `next_cursor` with `page_size: 100` and stops after 10 pages, skipping results with `in_trash` or `archived` set. The service sorts ready, then fixable, then the rest, each by title. Every table comes back with its `match`. The web app offers `ready` and `fixable` and counts the rest for the "skipped" line.

**Rationale**: today's single call returns only the first page, so a busy workspace could hide the expense table and wrongly offer Create. Ten pages at Notion's 3 requests a second is about 3 s in the worst case.

**Alternatives considered**: no cap (an unbounded loop on a huge workspace); a search box (not needed until someone shares more than 1,000 tables). The cap carries a `// simplified:` comment naming the 1,000-table ceiling.

---

# Research: BUG-003 (Google connect shows raw JSON)

## Findings that shaped the design

The message comes from `apps/api/src/routes/connections.ts:248`. `deps.google` there is `deps.googlePanels` (`app.ts:413`), built from `GOOGLE_PANELS_CLIENT_ID`/`_SECRET` (`node.ts:136`). The staging Fly app has neither (checked by name with `flyctl secrets list`, 2026-11-29), the repository holds them only as `PREVIEW_GOOGLE_PANELS_*`, and no deploy workflow sets Google or Microsoft credentials. `GET /connections/providers` (line 150) offers a provider from its flags alone. The callback already redirects every failure to `/settings/connections?error=<code>`, and `connectErrorCopy` in `apps/web/src/utils/errors.ts` already holds copy per code.

## R18 — Offer only providers the server can connect

**Decision**: `/connections/providers` adds Google only when `deps.google` is set and a Google flag is on, and Microsoft only when `deps.microsoft` is set and its flag is on.

**Rationale**: the page then never shows a Connect that can't work (FR-003.1). It's one condition per provider, in the one place every Connect button reads from.

**Alternatives considered**: a per-provider "not available on this server" card like Notion's (Notion has its own panel to explain; here a provider with nothing to connect simply isn't on the list to add); hiding it in the web app (the server knows its own config, the client doesn't).

## R19 — The connect step always lands on a page

**Decision**: `/:provider/start` answers every refusal with a 302 to `/settings/connections?error=<code>`, through one local helper like Notion's `outcomeRedirect`. The codes are `provider_unavailable` (not configured), `invalid_request` (no capability, or a provider that isn't Google or Microsoft), and `limit_reached` (the existing code). A signed-out visitor goes to `/login?next=/settings/connections`, as `/notion/start` does. `beginOAuthFlow`'s own check, which the JSON `POST /:id/reconnect` also uses, throws `feature_unavailable` 503, the code BUG-001 introduced. `connectErrorCopy` gains copy for `provider_unavailable` and `invalid_request`.

**Rationale**: a page the browser visits must answer with a page (FR-003.2). The callback and `/notion/start` already work this way, so start is brought in line, not given a new pattern.

**Alternatives considered**: a middleware turning JSON errors into redirects for every browser navigation (only two start routes exist, and an explicit redirect is easier to read and test); reusing `provider_unreachable` (its copy says the provider couldn't be reached, which isn't true here).

## R20 — Credentials reach staging and production

**Decision**: `deploy-staging.yml` and both jobs of `deploy-fly.yml` get one step each, mirroring the Notion step. It sets `GOOGLE_CLIENT_ID`/`_SECRET` (sign-in) from `STAGING_`/`PRODUCTION_GOOGLE_CLIENT_*`, `GOOGLE_PANELS_CLIENT_ID`/`_SECRET` from `STAGING_`/`PRODUCTION_GOOGLE_PANELS_*` and `MICROSOFT_CLIENT_ID`/`_SECRET` from `STAGING_`/`PRODUCTION_MICROSOFT_*` when both halves of a pair are set, fails the deploy when only one is, and skips the pair otherwise.

**Rationale**: the same both-or-neither rule `env.ts` already enforces (line 86), applied by the normal deploy (FR-003.4). Fixing Microsoft at the same time stops it becoming BUG-004.

**Owner tasks** (outside code): create the Google panels OAuth client and the Microsoft app registration, register the staging and production callback URLs, and add the twelve repository secrets. Rostom added the four `STAGING_GOOGLE_*` ones on 2026-11-29; production and Microsoft are still to come. Google's calendar scope keeps the app in testing mode, limited to 100 named test users, until Google verifies it.

---

# Research: BUG-004 (connect a mail account leads to calendar consent)

## R21: Connect mail directly, and say so when it can't be done

**Decision**: the Google card in `ConnectionsView.vue` shows Connect Gmail beside Connect Calendar whenever `provider.capabilities` includes `mail`, calling `navigateToOAuth('google', 'mail')`. Each button asks Google for its own capability only. `InboxPanel.vue` loads the provider list through the existing fetch in `apps/web/src/api/connections.ts`. When no provider offers mail, the empty state reads "Mail accounts can't be connected on this server yet." with no link. When the fetch fails, it keeps today's link.

**Rationale**: spec 002 grants connector scopes per connection and per capability, so a user may want Gmail without calendar. The server already advertises mail when the flag allows it, so the fix belongs where the page ignores that.

**Alternatives considered**: one "Connect Google" asking for both (it requests a restricted Gmail scope from users who only want calendar); a `?capability=mail` deep link from the inbox (the page would still need the button, and the button alone fixes the path).

---

# Research: BUG-005 and BUG-006

## R22: Keep the nightly smoke test on the moved control, and make CI notice the next move

**Decision**: the smoke test opens `/settings#st-currency`. `selectFromHash` in `SettingsView.vue` maps `#st-<section>` to its tab, so this lands on Preferences. A new ci-project test, `settings-currency.spec.ts`, changes the default currency the same way and checks the month total's currency.

**Rationale**: the other `@local` Settings tests already use hash links (`#st-sessions`) and kept passing. The ci test is the missing guard: Settings changes run through CI on every pull request, while e2e-local only runs nightly on `main`.

**Alternatives considered**: clicking the Preferences tab by name (breaks again if the tab is renamed, while the section id is the page's own anchor); tagging the smoke test to run in CI too (it needs real staging and a registered account).

## R23: Waking staging without a failed health check

**Decision**: first reproduce it: stop the machine, wake it with one request, and read the logs. Then raise `grace_period` from `10s` to `30s` in `[[http_service.checks]]` and repeat five wakes (SC-006.1). Keep `auto_stop_machines` and `min_machines_running = 0` until Rostom decides on cost.

**Rationale**: the app needs about four seconds to boot and migrate, and the logged failure fell inside that window. A longer grace period costs nothing. The check logged a failure one second after start, inside the existing 10 s grace, so the cause may also be the proxy probing before the app is ready. The reproduction tells which one it is before more is changed.

**Alternatives considered**: `min_machines_running = 1` (removes cold starts and keeps the job runner alive, but it's a recurring cost and the file is shared with production, so it's Rostom's call); moving migrations out of start-up (a larger change for a four-second boot).

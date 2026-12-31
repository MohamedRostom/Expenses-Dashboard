# Tasks: Fix Found Bugs — BUG-001 (Notion connection)

**Input**: Design documents from `specs/005-fix-found-bugs/` — spec.md, plan.md, research.md, data-model.md, contracts/notion-api.md, quickstart.md

**Prerequisites**: specs 001–004 finished (per the Bug Register rule in CLAUDE.md) unless Rostom promotes BUG-001 as urgent. Work on a branch named `phase-N/005-bug-001-notion`.

**Tests**: included and mandatory. Constitution Principle I and FR-001.11 require every behaviour change to start with a failing test, so each story lists its tests first; each test must be run and seen failing before its implementation task starts.

**Living spec**: Phases 1–8 cover BUG-001; Phases 9–15 (T045–T084, at the end of this file) cover BUG-002 to BUG-006. A later bug appends its own phases with IDs continuing from the last task here — never renumber.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1–US4 map to BUG-001's user stories in spec.md
- Setup and Foundational phases carry no story label; User Story phases must carry [US1]–[US4]; Polish phase carries no label

## Path Conventions

pnpm monorepo: `apps/api/src`, `apps/api/test`, `apps/web/src`, `packages/{contracts,db,connectors}/src`, `infra/mocks/src`, `tests/e2e/tests`, `.github/workflows`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: contract values every story uses.

- [x] T001 [P] Add `'feature_unavailable'` to the `ErrorCode` enum in `packages/contracts/src/errors.ts` (research R1)
- [x] T002 [P] In `packages/contracts/src/notion.ts`, extend `NotionConnectionStatus` to `['connected', 'error', 'reconnect_needed', 'disconnected']` and add `NotionConnectOutcome = z.enum(['connected', 'no_pages', 'denied', 'expired', 'failed', 'unavailable'])`; export both (and their `T` types) from `packages/contracts/src/index.ts` (data-model §Callback outcome, R9)
- [x] T003 Regenerate `packages/contracts/openapi.json` with `pnpm --filter @desk/contracts generate:openapi` and commit it (CI `lint` fails when stale)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: schema and connector surface that US2–US4 build on. US1 can start after Phase 1.

- [x] T004 Add nullable `refreshTokenEnc: bytea('refresh_token_enc')` to `notionConnections` in `packages/db/src/schema.ts` and generate migration `packages/db/migrations/0009_*.sql` with the project's Drizzle generate script; confirm it contains only `ALTER TABLE "notion_connections" ADD COLUMN "refresh_token_enc" bytea;` (data-model §notion_connections)
- [x] T005 [P] Record Notion fixtures for the new calls in `packages/connectors/src/notion/fixtures/`: `token-refresh-200.json` (new `access_token` + `refresh_token`), `token-refresh-400-invalid-grant.json`, `revoke-200.json`, `search-empty-200.json` (`results: []`), shaped like the existing recorded fixtures (secrets redacted)
- [x] T006 [P] Write failing contract tests in `packages/connectors/src/notion/client.test.ts` for `refreshToken(refreshToken)` (POST `/v1/oauth/token`, `grant_type: 'refresh_token'`, Basic auth; returns both tokens; throws `NotionAuthError` on 400/401), `revokeToken(token)` (POST to the revoke endpoint, Basic auth, body `{ token }`; resolves on 200; rejects on error or after a 5 s abort) and `hasSharedContent()` (search `page_size: 1`; `false` for empty results), each against the T005 fixtures; add the same cases for `FakeNotion` so the fake is validated against the same fixtures
- [x] T007 Implement `refreshToken`, `revokeToken` and `hasSharedContent` in `packages/connectors/src/notion/client.ts` and their scripted equivalents in `packages/connectors/src/notion/fake.ts` (add `failNextWith('refresh_refused' | 'revoke_error')` and a `setSharedContent(boolean)` switch) until T006 passes
- [x] T008 [P] Add routes to `infra/mocks/src/notion-fake-routes.ts` for token refresh, revoke, an empty-search mode, and an authorize page that can return `error=access_denied`, so e2e-ci can drive every callback outcome

**Checkpoint**: migration applies from scratch in the API test harness; connector contract tests green.

---

## Phase 3: User Story 1 - Honest state when Notion is unavailable (Priority: P1) 🎯 MVP

**Goal**: an unconfigured server answers `/notion/*` with JSON `503 feature_unavailable`, no API request ever gets `index.html`, and Connectors shows a calm unavailable state.

**Independent Test**: with no Notion credentials, sign in, open Connectors: unavailable copy, Connect disabled, no toast; `GET /notion/connection` returns `503` JSON (quickstart §Story 1).

### Tests for User Story 1 ⚠️ write first, see them fail

- [x] T009 [P] [US1] Write failing API test `apps/api/test/notion-unavailable.test.ts` (FR-001.1 first failing test): build the app with `notion: undefined`; signed in, each JSON route in contracts §"When Notion is not configured" returns `503`, `content-type` JSON, code `feature_unavailable`; unauthenticated gets `401 unauthenticated`; `GET /notion/start` and `/notion/callback` return `302` to `/settings/connectors?notion=unavailable`
- [x] T010 [P] [US1] Write failing API test `apps/api/test/routes-json.test.ts` (SC-001.5): enumerate the app's registered routes plus one unknown path and call each with `Accept: application/json` (and a signed-in session where required); assert every response has a JSON content type or is an empty-bodied 2xx/3xx; assert an unknown path with `Accept: application/json` returns `404 not_found` JSON; document in the test that SPA page routes are served only to `Accept: text/html` navigations
- [x] T011 [P] [US1] Write failing unit test in `apps/web/src/api/client.test.ts`: a 200 response with an HTML body makes `apiFetch` reject with `ApiError` code `internal` and message "Unexpected response from the server" (FR-001.3)
- [x] T012 [P] [US1] Write failing component test `apps/web/src/views/ConnectorsView.test.ts`: `GET /notion/connection` → `503 feature_unavailable` renders "Notion sync isn't available on this server yet.", disables Connect and pushes no toast; `404` renders the not-connected state with Connect enabled; a loading skeleton shows while the request is pending
- [x] T013 [P] [US1] Add ownership-matrix rows in `apps/api/test/ownership.test.ts` for every `/notion/*` route on the unconfigured stub: users A and B each get `503`, neither response contains the other's data

### Implementation for User Story 1

- [x] T014 [US1] In `apps/api/src/app.ts`, when `deps.notion` is undefined mount a stub router on `/notion/*` per contracts §"When Notion is not configured" (require auth on JSON routes first, then throw `ApiError('feature_unavailable', 'Notion sync is not available on this server', 503)`; redirect `start`/`callback`), and set `app.notFound` to return the JSON error envelope `404 not_found`; make T009 pass
- [x] T015 [US1] In `apps/api/src/node.ts`, change the SPA fallback to serve `index.html` only when the method is GET/HEAD and the `Accept` header includes `text/html`; otherwise `return c.notFound()`; make T010 pass
- [x] T016 [P] [US1] In `apps/web/src/api/client.ts`, wrap the 2xx `JSON.parse` so a parse failure throws `new ApiError('internal', 'Unexpected response from the server', res.status)`; make T011 pass
- [x] T017 [US1] In `apps/web/src/views/ConnectorsView.vue`, branch the load error on `err.code`: `feature_unavailable` → unavailable state (copy from contracts §Web client, Connect disabled, no toast); `not_found` → not-connected; other codes → existing toast; add the loading skeleton; announce state changes in an `aria-live="polite"` region; make T012 pass
- [x] T018 [US1] Add `infra/docker-compose.no-notion.yml`, a compose override that sets `NOTION_CLIENT_ID: ""` and `NOTION_CLIENT_SECRET: ""` on the api service (empty values leave `deps.notion` undefined in `node.ts`, and pass `env.ts`'s both-or-neither check); add a Playwright project `ci-no-notion` in `tests/e2e/playwright.config.ts` that greps `@no-notion`; add the `@no-notion` scenario `unavailable` to `tests/e2e/tests/notion.spec.ts` asserting the unavailable copy, Connect disabled, no toast (SC-001.1), and `axeCheck(page)` from `tests/e2e/fixtures` on that state; add a `ci.yml` step that starts the stack with the override and runs `--project=ci-no-notion`

**Checkpoint**: US1 independent test passes; `worker-build` green; live `curl` of `/notion/connection` on a deploy returns JSON.

---

## Phase 4: User Story 2 - Connect a Notion workspace end to end (Priority: P1)

**Goal**: configured environments can connect, see the workspace name, and disconnect; both runtimes wired; deploys set the credentials.

**Independent Test**: mocked connect in e2e-ci shows the workspace name and disconnect returns to not-connected; on staging a real account connects in under a minute (quickstart §Story 2).

### Tests for User Story 2 ⚠️

- [x] T019 [P] [US2] Extend `apps/api/test/notion.test.ts`: `GET /notion/start` without a session → `302 /login?next=/settings/connectors`; with a session → sets `__Host-desk_notion_oauth` (HTTP-only, Secure, Path=/, Max-Age=600) whose value ends in `.<userId>` and redirects to Notion's authorize URL; a successful callback stores `access_token_enc` **and** `refresh_token_enc` (both sealed, neither equal to the plaintext) and redirects to `?notion=connected`
- [x] T020 [P] [US2] Extend `tests/e2e/tests/notion.spec.ts` (ci): Connect → mock consent → Connectors shows "Connected to <workspace>"; Disconnect → not-connected state
- [x] T021 [P] [US2] Add an `@local` test to `tests/e2e/tests/notion.spec.ts` for the real staging round trip with a real Notion account (credentials from the `local-secrets` environment), recording the connect duration for SC-001.2; skip with a clear message when the account secret is absent

### Implementation for User Story 2

- [x] T022 [US2] In `apps/api/src/routes/notion.ts`, `/notion/start`: redirect unauthenticated visitors to `/login?next=/settings/connectors` instead of throwing; rename the state cookie to `__Host-desk_notion_oauth` with value `<state>.<userId>` (research R5)
- [x] T023 [US2] In `apps/api/src/services/notion.ts`, make `exchangeCode` return `refresh_token` too and `connect()` seal and store it in `refreshTokenEnc`; when the new `workspace_id` differs from the stored one, clear `databaseId`, `dataSourceId` and `cursor` (data-model validation rules); make T019 pass
- [x] T024 [P] [US2] In `apps/api/src/worker.ts`, build `notion` from `env.NOTION_CLIENT_ID`, `env.NOTION_CLIENT_SECRET` and optional `env.NOTION_API_BASE` exactly as `apps/api/src/node.ts` does, replacing the hard-coded `undefined` and its comment; add the vars to the Worker env type; run `pnpm worker:build`
- [x] T025 [P] [US2] In `.github/workflows/deploy-staging.yml` and `.github/workflows/deploy-fly.yml` (staging and promote-production jobs), add a step after the Resend step that runs `flyctl secrets set --stage NOTION_CLIENT_ID=... NOTION_CLIENT_SECRET=...` only when both `STAGING_NOTION_CLIENT_ID`/`STAGING_NOTION_CLIENT_SECRET` (resp. `PRODUCTION_…`) are set, and fails with `::error::` if exactly one of the pair is set; update the header comments listing required secrets
- [x] T026 [US2] Owner step, documented not executed: add to `docs/runbooks/` (new `notion-integration.md`) how Rostom creates the Notion public integration (name "Desk" until ADR-0002 settles it, logo, privacy/terms URLs, redirect URIs `https://ros-desk-staging.fly.dev/notion/callback` and `https://ros-desk-production.fly.dev/notion/callback`) and which four repo secrets to add; label the tracking issue `needs-rostom`

**Checkpoint**: mocked connect/disconnect green in e2e-ci; after the owner step, a staging deploy shows Connect enabled and the `@local` round trip passes.

---

## Phase 5: User Story 3 - Clear outcomes when connecting doesn't finish (Priority: P2)

**Goal**: every callback ends on Connectors with an outcome-specific message; nothing is stored on failure; empty shares are explained.

**Independent Test**: with the mocked Notion, trigger cancel, expired and failed; each lands on Connectors with its own message and a working Try again (quickstart §Story 3).

### Tests for User Story 3 ⚠️

- [x] T027 [P] [US3] Extend `apps/api/test/notion.test.ts` with one case per row of contracts §`GET /notion/callback`: `error=access_denied` → `denied`; other `error` → `failed`; no cookie, wrong state, cookie for another user, signed out, and a replayed link → `expired`; exchange 4xx and Notion unreachable → `failed`; `FakeNotion.setSharedContent(false)` → `no_pages` with the connection stored; success → `connected`. Each asserts the redirect target, that the cookie is cleared, and whether a row exists; none returns a JSON body
- [x] T028 [P] [US3] Extend `apps/web/src/views/ConnectorsView.test.ts`: each `?notion=<outcome>` renders the copy in contracts §Web client (`denied` without error styling; `no_pages` with "Reconnect to choose pages"; `expired`/`failed` with Try again), and the query parameter is removed after reading
- [x] T029 [P] [US3] Add e2e-ci scenarios to `tests/e2e/tests/notion.spec.ts` for `denied`, `expired` and `no_pages` via the T008 mock modes (SC-001.3), each ending with `axeCheck(page)` on the outcome message

### Implementation for User Story 3

- [x] T030 [US3] Rewrite the `/notion/callback` handler in `apps/api/src/routes/notion.ts` to the first-match outcome table in contracts: always delete the cookie, never throw to the browser, redirect to `/settings/connectors?notion=<outcome>`; call `hasSharedContent()` after a successful exchange; make T027 pass
- [x] T031 [US3] In `apps/web/src/views/ConnectorsView.vue`, read `route.query.notion` (validated with `NotionConnectOutcome`), show the outcome message in the live region, then `router.replace` without the parameter; wire Try again / Reconnect to `/notion/start`; make T028 pass

**Checkpoint**: 5 of 5 outcomes land on Connectors with specific copy; no raw JSON reachable from the browser.

---

## Phase 6: User Story 4 - Notice when access is taken away (Priority: P3)

**Goal**: silent renewal; `reconnect_needed` when renewal fails, sync stops, the user sees it in-app; disconnect and account deletion revoke at Notion.

**Independent Test**: with `FakeNotion`, a 401 followed by a refused renewal marks the connection `reconnect_needed` and a second sync makes no Notion call (quickstart §Story 4).

### Tests for User Story 4 ⚠️

- [x] T032 [P] [US4] Extend `apps/api/test/notion.test.ts` (sync): 401 then successful refresh → sync succeeds, both stored tokens replaced, status `connected`; 401 then `refresh_refused` → status `reconnect_needed`, a second `syncNow` makes zero Notion calls and `triggerSyncSoon` schedules nothing; legacy row with `refresh_token_enc` NULL + 401 → `reconnect_needed`; transient 429/5xx → status `error` and the next sync retries; reconnect from `reconnect_needed` → `connected`; and for SC-001.4's 10-minute bound, with a frozen clock assert that the `notion.sync` job reschedules itself no more than 5 minutes out and that the first run after Notion starts returning 401 (with renewal refused) sets `reconnect_needed` in that same run
- [x] T033 [P] [US4] Extend `apps/api/test/notion.test.ts` (disconnect/delete): `DELETE /notion/connection` calls `revokeToken` and clears both token columns even when revoke rejects or times out; `DELETE /me` calls `revokeToken` before the cascading wipe and still deletes the account when revoke fails
- [x] T034 [P] [US4] Write a failing logging test in `apps/api/test/notion-logging.test.ts`: pass a capturing fake `Logger` (the interface in `apps/api/src/adapters/logger.ts`) as `deps.logger` to `createApp`, drive a failed exchange, failed renewal, refused access and failed revoke; assert one structured entry each with `event`, `outcome`, `userId`, `notionError`, and that no entry contains any substring (≥ 6 chars) of the fake access or refresh tokens, the OAuth code or the state (FR-001.12)
- [x] T035 [P] [US4] Extend `apps/web/src/views/ConnectorsView.test.ts` and add `apps/web/src/views/MonthView.test.ts` cases: status `reconnect_needed` renders the Reconnect Notion state; the month view shows a small reconnect indicator linking to `/settings/connectors` and hides it for 404/503 responses

### Implementation for User Story 4

- [x] T036 [US4] In `apps/api/src/services/notion.ts`, add a `withFreshToken(userId, fn)` path used by `syncNow` and user-initiated Notion calls: on `NotionAuthError`, if `refreshTokenEnc` exists call `refreshToken`, store both new tokens with an update conditional on the old `refreshTokenEnc`, retry `fn` once; otherwise or on failure set `status = 'reconnect_needed'`; keep `status = 'error'` for non-auth failures; make `syncNow` and `triggerSyncSoon` skip `reconnect_needed`; stop `apps/api/src/jobs/notion-sync.ts` rescheduling for `reconnect_needed`/`disconnected`; make T032 pass
- [x] T037 [US4] In `apps/api/src/services/notion.ts` `disconnect()`, call `revokeToken` (5 s timeout, errors caught and logged) before clearing `accessTokenEnc` and `refreshTokenEnc`; call the same revoke helper from the `DELETE /me` handler in `apps/api/src/routes/me.ts` before the cascading wipe; make T033 pass
- [x] T038 [US4] Add structured logging per research R10 at each failure point in `apps/api/src/services/notion.ts` and `apps/api/src/routes/notion.ts` (event, outcome, userId, Notion's error code only), through the existing `Logger` from `apps/api/src/adapters/logger.ts` (pass `deps.logger` into the Notion service deps; no new logging path — Sentry forwarding in `logger-node.ts`/`logger-worker.ts` then applies automatically); make T034 pass
- [x] T039 [US4] Implement the Reconnect Notion state in `apps/web/src/views/ConnectorsView.vue` and the indicator in `apps/web/src/views/MonthView.vue` (fetches `/notion/connection` once, ignores 404/503, keyboard-reachable link with an accessible name); make T035 pass

**Checkpoint**: SC-001.4 asserted in the API suite; Story 4 independent test passes.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [x] T040 [P] Run `pnpm worker:build` and the full API, web and e2e-ci suites; confirm coverage on `apps/api` is not lower than on `main`; confirm the Lighthouse budgets (perf ≥ 90, a11y ≥ 95) still pass for `/settings/connectors` and `/` in the ci run (constitution definition of done) · Done locally 2026-11-27: unit 3,128, API 579 (91 % lines), worker:build, OpenAPI not stale, e2e ci 213 (209 passed, 2 Today timing tests flaky under two workers and green alone, 2 skipped by design), ci-no-notion 1/1. Lighthouse runs only in CI's e2e job; confirm it on the first CI run of this branch.
- [x] T041 [P] Add a CHANGELOG line under `[Unreleased] → Fixed` for BUG-001 in `CHANGELOG.md`
- [ ] T042 Walk every table in `specs/005-fix-found-bugs/quickstart.md` and record results in the PR description
- [ ] T043 After the tag carrying this fix passes the staging smoke, set BUG-001's Bug Register row in `specs/005-fix-found-bugs/spec.md` to `Fixed in vX.Y.Z` and record SC-001.2 from the first real staging connect

---

## Phase 8: Stage 2 cut-over (final stage)

**Purpose**: move production to Cloudflare Workers + Pages (Stage 2) and tag `v1.0.0`. Moved here from spec 001 T119 on 2026-09-26 (Rostom) so it runs once, last, after every other spec and bug fix has shipped on Stage 1.

- [ ] T044 Execute `docs/runbooks/cutover.md` (owner-only): full e2e-ci against the Cloudflare preview, per-user totals before and after, DNS flip, smoke on the custom domain, tag `v1.0.0`; keep Stage 1 as the one-hour rollback path and 30-day fallback, then scale Fly to zero. Afterwards update `docs/ROADMAP.md` Phase 6 and the "Current state" section of `CLAUDE.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none.
- **Foundational (Phase 2)**: after Phase 1; blocks US2–US4.
- **US1 (Phase 3)**: after Phase 1 only — can run alongside Phase 2.
- **US2 (Phase 4)**: after Phase 2. T025/T026 unblock the real staging test (T021); everything else runs against mocks.
- **US3 (Phase 5)**: after Phase 2 and T022 (cookie format).
- **US4 (Phase 6)**: after Phase 2 and T023 (refresh token stored on connect).
- **Polish (Phase 7)**: after the stories being shipped.
- **Stage 2 cut-over (Phase 8)**: last of all, after specs 002–004 are finished and every open Bug Register entry is fixed or explicitly deferred by Rostom.

### User Story Dependencies

- US1 is independent and is the MVP: it ends the visible bug on every environment.
- US2 depends on Foundational; its live acceptance also depends on the owner step (T026).
- US3 and US4 depend on US2's connect path but not on each other.

### Within Each User Story

- Tests first, run and seen failing; then implementation in the order listed; checkpoint before moving on.

### Parallel Opportunities

- T001 ∥ T002; T005 ∥ T008.
- US1 tests T009–T013 in parallel; T016 alongside T014/T015.
- US2: T024 ∥ T025 alongside T022/T023.
- US3 tests T027–T029 in parallel; US4 tests T032–T035 in parallel.
- After Phase 2, US3 and US4 can proceed in parallel on different files except `apps/api/src/services/notion.ts` and `ConnectorsView.vue` (sequence those tasks).

## Implementation Strategy

### MVP First (User Story 1 Only)

Phase 1 → Phase 3. Ship it: the "Failed to load Notion connection" toast disappears on every environment, and the HTML-instead-of-data bug class is closed for all routes. No owner action needed.

### Incremental Delivery

1. US1 → deploy (MVP).
2. Phase 2 + US2 → deploy; Rostom completes T026's owner step; Notion works on staging and production.
3. US3 → deploy (every failed connect is explained).
4. US4 → deploy (renewal, reconnect, revoke).

### Parallel Team Strategy

One agent on US1 while another does Phase 2; then US3 and US4 in parallel, coordinating on `services/notion.ts` and `ConnectorsView.vue`.

## Notes

- Tests before implementation in every story, per Principle I.
- Commit after each task or logical group; never push, open a PR or merge without Rostom's explicit instruction.
- Checklist `checklists/notion-oauth.md` items still open (CHK004, CHK005, CHK007, CHK008, CHK018, CHK019, CHK022, CHK029, CHK030, CHK034) should be reviewed before starting; T017/T039 already cover CHK029's live region and keyboard access.


---

# BUG-002 to BUG-006 (added 2026-11-29)

**Input**: spec.md Stories 5–7 (FR-002.1–.8, FR-003.1–.5, SC-002.1–.4, SC-003.1–.3), plan.md §BUG-002 and §BUG-003, research.md R12–R20, data-model.md §BUG-002 changes.

**Branch**: `fix/005-bug-002-notion-database`, carrying both bugs (Rostom, 2026-11-29).

**Tests**: mandatory and written first, as for BUG-001. Each test task is run and seen failing before the implementation it guards.

**Ownership**: every file below has one owner phase. Stories 5 and 6 edit the same screen (`ConnectorsView.vue`) and the same server files, so their server work is foundational (Phase 9) and their screen work ships as one phase (Phase 10). Story 7 (BUG-003) shares no file with BUG-002, so Phase 11 can run alongside Phases 9 and 10. Story 8 (BUG-004) owns two other web files, so Phase 12 can run alongside all three. Stories 9 and 10 (BUG-005, BUG-006) touch only tests and Fly config, so Phases 13 and 14 can run alongside everything.

---

## Phase 9: Foundational, BUG-002 server side (blocks Phase 10)

Files: `packages/connectors/src/notion/{known-layout.ts,known-layout.test.ts,client.ts,client.test.ts,fake.ts,index.ts}`, `packages/contracts/src/notion.ts`, `packages/contracts/openapi.json`, `infra/mocks/src/notion-fake-routes.ts`, `apps/api/src/services/notion.ts`, `apps/api/src/routes/notion.ts`, `apps/api/test/notion.test.ts`, `apps/api/test/ownership.test.ts`

### Tests

**Wave 1 — independent (different files):**

- [x] **T045** [P] Write a failing table-driven test for `classifyLayout` (FR-002.1, R12): full layout gives `ready` with empty `missing`; Expense as title, Amount as number and Date as date only gives `fixable` with `missing` equal to the other seven names in `KNOWN_LAYOUT` order; a title named `Name` gives `none`; `Amount` as `rich_text` gives `none`; an empty map gives `none`; extra columns are ignored · `packages/connectors/src/notion/known-layout.test.ts`
- [x] **T046** [P] Extend the client tests to fail first (R13, R15, R17): `searchDatabases` sends `page_size: 100`, follows `next_cursor` and stops after 10 pages; it drops results with `in_trash` or `archived`; `createDatabase('Expenses')` posts `parent: { type: 'workspace', workspace: true }` with `initial_data_source.properties` equal to `KNOWN_LAYOUT` and returns `data_sources[0].id`; `ensureLayout` throws `NotionLayoutError` without a PATCH for a `none` table, PATCHes only the missing names for a `fixable` one, and sends no PATCH for a `ready` one · `packages/connectors/src/notion/client.test.ts`
- [x] **T047** [P] Extend the API tests to fail first, against `FakeNotion` through the harness: `GET /notion/databases` returns `match` and `missing`, ordered ready, fixable, none, then by title (FR-002.1); `PUT /notion/connection` with a fixable table adds its missing columns and then links it, while a `none` table answers `422 validation_failed` and leaves the row unchanged (FR-002.3, FR-002.4); `POST /notion/databases` with `{ direction }` answers `201 { connection }` linked to the new table and enqueues `notion.sync` (FR-002.5); Notion 403, 404, 5xx and a refused token answer `403 scope_denied`, `404 not_found`, `503 source_unreachable` and `409 conflict`, store nothing, and each logs one `notion.databases` line with Notion's error code only (FR-002.6, FR-002.8) · `apps/api/test/notion.test.ts`

### Implementation

**Wave 1 — independent (different files):**

- [x] **T048** [P] Add `classifyLayout(properties)` returning `{ match, missing }` and `class NotionLayoutError` beside `KNOWN_LAYOUT` (data-model §Layout match); export both from the package index; make T045 pass · `packages/connectors/src/notion/known-layout.ts`, `packages/connectors/src/notion/index.ts`
- [x] **T049** [P] Replace `compatible` with `match: z.enum(['ready','fixable','none'])` and `missing: z.array(z.string())` in `NotionDatabaseOption`; change `CreateNotionDatabaseRequest` to `{ direction: NotionDirection }`; regenerate `openapi.json` with `pnpm --filter @desk/contracts generate:openapi` · `packages/contracts/src/notion.ts`, `packages/contracts/openapi.json`

**⟶ Wait for Wave 1 to finish, then:**

**Wave 2 — independent (different files):**

- [x] **T050** [P] In the client: `searchDatabases` paginates (10-page cap with `// simplified: first 1,000 shared tables, add a title search if a workspace shares more`) and skips trashed results; `createDatabase(title)` drops `parentPageId` and uses the workspace parent; `ensureLayout` runs `classifyLayout` on what it reads, throws `NotionLayoutError` for `none`, and adds only `missing`; make T046 pass · `packages/connectors/src/notion/client.ts`
- [x] **T051** [P] Make the fake match: typed properties per table (`{ type }`), a way to script the shared tables (ready, fixable, none, trashed), `createDatabase` adding its own ready table, `ensureLayout(dataSourceId)` per table with the same refusal, and scripted 403, 404 and 500 failures for the database calls · `packages/connectors/src/notion/fake.ts`

**⟶ Wait for Wave 2 to finish, then:**

**Wave 3 — independent (different files):**

- [x] **T052** [P] Update the mock Notion routes: `POST /search` returns each scripted table with typed properties, `parent` and `in_trash`; `GET /data_sources/:id` returns that table's real columns instead of `{}`; `POST /databases` accepts the workspace parent; `PATCH /data_sources/:id` calls the fake's per-table `ensureLayout` · `infra/mocks/src/notion-fake-routes.ts`
- [x] **T053** [P] In the service: delete `isCompatible`; `listDatabases` maps each table through `classifyLayout` and sorts it; `setConnection` runs `databaseCall(userId, n => n.ensureLayout(dataSourceId))` before the update; `createDatabase(userId, direction)` creates `Expenses` and then calls `setConnection`; `databaseCall` maps `NotionLayoutError` and Notion 403, 404, 5xx and network failures to the R16 codes and logs each through `logFailure('notion.databases', …)` · `apps/api/src/services/notion.ts`

**⟶ Wait for Wave 3 to finish, then:**

- [x] **T054** Make `POST /notion/databases` parse `{ direction }` and answer `201 { connection }` through `toConnectionResponse`; update the `POST /notion/databases` row in the ownership matrix to send `{ direction: 'both' }` so user B still gets `404`; make T047 pass · `apps/api/src/routes/notion.ts`, `apps/api/test/ownership.test.ts`

**Checkpoint**: the API lists tables with their match, links only ready or fixable tables after adding missing columns, and creates-and-links in one call. Unit and API suites pass.

---

## Phase 10: User Stories 5 and 6, the Connectors Sync panel (BUG-002, P1)

**Goal**: Connectors offers only matching tables, says what it will add, and creates the table when none matches.

**Independent Test**: Story 5's and Story 6's Independent Tests in spec.md, run against the mocked Notion.

Files: `apps/web/src/views/ConnectorsView.vue`, `apps/web/src/views/ConnectorsView.test.ts`, `tests/e2e/tests/notion.spec.ts`, the Connectors visual baselines

### Tests

**Wave 1 — independent (different files):**

- [x] **T055** [P] [US5] Add failing view tests: only ready and fixable tables are offered and a line counts the skipped ones (FR-002.1); with exactly one ready table and none linked, it is preselected and nothing is linked until Link (FR-002.2); choosing a fixable table shows "Desk will add Currency and Expense ID to this table" (FR-002.3); Link failing with 403, 404, 409 and 503 shows the edit-access copy, reloads the list, switches to the reconnect state and offers a retry respectively (FR-002.6) · `apps/web/src/views/ConnectorsView.test.ts`
- [x] **T056** [P] [US5] Add failing e2e-ci scenarios: with one fixable and one unrelated table shared, only the fixable one is offered (SC-002.3); linking it makes the mock receive a PATCH that only adds Currency and Expense ID (SC-002.4) and the first sync succeeds (SC-002.2) · `tests/e2e/tests/notion.spec.ts`

**⟶ Wait for Wave 1 to finish, then:**

**Wave 2 — independent (different files):**

- [x] **T057** [P] [US6] Add failing view tests: with no match, the panel explains it and Create is the main action (FR-002.5, scenario 1); Create is disabled while its call runs and the linked state follows the `201` (scenario 2); with matches, "Create a new table" is a secondary action (scenario 3); create failing with 403 or 503 shows its own copy and nothing changes (FR-002.6, scenario 4); `?notion=no_pages` copy offers creating here or reconnecting (scenario 5) · `apps/web/src/views/ConnectorsView.test.ts`
- [x] **T058** [P] [US6] Add a failing e2e-ci scenario: connect with nothing shared, choose "Create Expenses table in Notion", and see the table linked and a sync scheduled without leaving Desk; the mock records a workspace parent (SC-002.1) · `tests/e2e/tests/notion.spec.ts`

### Implementation

**Wave 1:**

- [x] **T059** Run the `Skill: redesign-existing-projects` audit on the Connectors Sync panel before changing it (CLAUDE.md design tools); note findings for T060–T062 · `apps/web/src/views/ConnectorsView.vue`

**⟶ Wait, then:**

- [x] **T060** [US5] Build the pick state with `Skill: impeccable` and `Skill: design-taste-frontend`: options keyed by `dataSourceId`, filtered to ready and fixable and sorted; preselect a lone ready table; the columns-to-add line; "Save table" renamed "Link table"; error copy per code; make T055 and T056 pass · `apps/web/src/views/ConnectorsView.vue`

**⟶ Wait, then:**

- [x] **T061** [US6] Build the create state: explanation with the skipped count, Create as the main action when nothing matches and secondary otherwise, a busy state that disables Link and Create, per-code create errors, new `no_pages` copy; make T057 and T058 pass · `apps/web/src/views/ConnectorsView.vue`

**⟶ Wait, then:**

- [x] **T062** Finish the design pass: `npx -y impeccable@4.1.0 detect` on `ConnectorsView.vue` and `/settings/connectors` at 360 and 1280 wide (zero non-advisory findings, or each justified), the `impeccable-finish-reviewer` agent, then refresh the Connectors visual baselines with `pnpm test:e2e --project=ci` (never the `manual` project); record a "Design tools" section for the commit · `apps/web/src/views/ConnectorsView.vue`, Connectors visual baselines

**Checkpoint**: Stories 5 and 6 work end to end against the mocked Notion, and SC-002.1, SC-002.3 and SC-002.4 pass in e2e-ci.

---

## Phase 11: User Story 7, connect never dead-ends (BUG-003, P1)

**Goal**: only connectable providers are offered, and every refusal of the connect step lands on Connections with a message.

**Independent Test**: Story 7's Independent Test in spec.md.

Files: `apps/api/src/routes/connections.ts`, `apps/api/test/connections.test.ts`, `apps/web/src/utils/errors.ts`, `apps/web/src/utils/errors.test.ts`, `.github/workflows/deploy-staging.yml`, `.github/workflows/deploy-fly.yml`, `specs/002-mail-calendar-panels/contracts/api.md`, `docs/runbooks/google-microsoft-panels.md` (new)

### Tests

**Wave 1 — independent (different files):**

- [x] **T063** [P] [US7] Add failing API tests with a harness whose `googlePanels` and `microsoft` are undefined and every panel flag is on. `GET /connections/google/start?capabilities=calendar` answers `302` to `/settings/connections?error=provider_unavailable` with no JSON body; this is the test that fails against today's code (FR-003.2, FR-003.5). `GET /connections/providers` omits Google and Microsoft (FR-003.1). With providers configured, the start step redirects no capability and an unknown provider to `error=invalid_request`, the eleventh account to `error=limit_reached`, and a signed-out visitor to `/login?next=/settings/connections` (FR-003.2). `POST /connections/:id/reconnect` for a Google account answers `503 feature_unavailable` (FR-003.3) · `apps/api/test/connections.test.ts`
- [x] **T064** [P] [US7] Add failing copy tests: `connectErrorCopy('provider_unavailable')` and `connectErrorCopy('invalid_request')` return their own copy, not the fallback (FR-003.2) · `apps/web/src/utils/errors.test.ts`

### Implementation

**Wave 1 — independent (different files):**

- [x] **T065** [P] [US7] Gate Google and Microsoft in `/providers` on `deps.google` and `deps.microsoft` as well as their flags; add a local `refuse(c, code)` 302 helper and use it for every refusal in `/:provider/start`; redirect a signed-out visitor to `/login?next=/settings/connections`; make `beginOAuthFlow` throw `feature_unavailable` 503; make T063 pass · `apps/api/src/routes/connections.ts`
- [x] **T066** [P] [US7] Add copy: `provider_unavailable` "Connecting this provider isn't available on this server yet." and `invalid_request` "That connect link isn't valid. Start again from this page."; make T064 pass · `apps/web/src/utils/errors.ts`
- [x] **T067** [P] [US7] Add a step after the Notion step that sets `GOOGLE_CLIENT_ID`/`_SECRET` from `STAGING_GOOGLE_CLIENT_*`, `GOOGLE_PANELS_CLIENT_ID`/`_SECRET` from `STAGING_GOOGLE_PANELS_CLIENT_*` and `MICROSOFT_CLIENT_ID`/`_SECRET` from `STAGING_MICROSOFT_CLIENT_*`, each pair both-or-neither, failing on a half pair; list the new optional secrets in the header comment (FR-003.4, R20) · `.github/workflows/deploy-staging.yml`
- [x] **T068** [P] [US7] Add the same step to the staging job and, with `PRODUCTION_` names and `--app ros-desk-production`, to the production job (FR-003.4) · `.github/workflows/deploy-fly.yml`
- [x] **T069** [P] [US7] Change the `/connections/:provider/start` row: refusals redirect to `/settings/connections?error=<code>` (`provider_unavailable`, `invalid_request`, `limit_reached`) instead of answering JSON · `specs/002-mail-calendar-panels/contracts/api.md`
- [x] **T070** [P] [US7] Write the owner runbook, modelled on `notion-integration.md`: the Google sign-in client (redirect `/auth/google/callback`), the Google panels client (Calendar API, `calendar.readonly`, redirect `/connections/google/callback`, testing mode with up to 100 test users), the Microsoft app (redirect `/connections/microsoft/callback`), the twelve `STAGING_`/`PRODUCTION_` secrets, and `flyctl secrets set` for an immediate fix before a deploy · `docs/runbooks/google-microsoft-panels.md`

**Checkpoint**: Story 7 passes its API and copy tests; a deploy with the secrets set offers Google and reaches its consent screen.

---

## Phase 12: User Story 8, connect a mailbox from the inbox (BUG-004, P2)

**Goal**: Gmail can be connected directly, and the inbox never points at a page that can't connect mail.

**Independent Test**: Story 8's Independent Test in spec.md.

Files: `apps/web/src/views/ConnectionsView.vue`, `apps/web/src/views/ConnectionsView.test.ts`, `apps/web/src/components/today/InboxPanel.vue`, `apps/web/src/components/today/InboxPanel.test.ts`

### Tests

**Wave 1 — independent (different files):**

- [x] **T075** [P] [US8] Add failing view tests: with Google offering `['calendar','mail']`, the Google card shows Connect Calendar and Connect Gmail, and Connect Gmail navigates to `/connections/google/start?capabilities=mail` (FR-004.1, scenario 1; fails today, FR-004.3); with `['calendar']` only, no Connect Gmail and the assessment note shows (scenario 2); a calendar-only Google account still shows "Add mail" (scenario 4) · `apps/web/src/views/ConnectionsView.test.ts`
- [x] **T076** [P] [US8] Add failing panel tests: no mail accounts and no provider offering mail shows "Mail accounts can't be connected on this server yet." with no link (FR-004.2, scenario 3); a provider offering mail keeps the "Connect a mail account" link; a failed provider fetch keeps the link · `apps/web/src/components/today/InboxPanel.test.ts`

### Implementation

**Wave 1 — independent (different files):**

- [x] **T077** [P] [US8] Add Connect Gmail beside Connect Calendar on the Google card, shown when `provider.capabilities` includes `mail` and calling `navigateToOAuth('google', 'mail')`; keep the assessment note for the calendar-only case; make T075 pass · `apps/web/src/views/ConnectionsView.vue`
- [x] **T078** [P] [US8] Load the provider list through the existing fetch in `apps/web/src/api/connections.ts` and branch the empty state as R21 says; make T076 pass · `apps/web/src/components/today/InboxPanel.vue`

**⟶ Wait for Wave 1 to finish, then:**

- [x] **T079** [US8] Design pass on both components per CLAUDE.md (`Skill: redesign-existing-projects` notes, `npx -y impeccable@4.1.0 detect` at 360 and 1280 on `/settings/connections` and `/today`, `impeccable-finish-reviewer`), then refresh the affected visual baselines with `pnpm test:e2e --project=ci` · `apps/web/src/views/ConnectionsView.vue`, `apps/web/src/components/today/InboxPanel.vue`, their visual baselines

**Checkpoint**: Gmail connects directly from Connections, and the inbox empty state is honest about mail.

---

## Phase 13: User Story 9, nightly smoke follows Settings (BUG-005, P2)

Files: `tests/e2e/tests/smoke.spec.ts`, `tests/e2e/tests/settings-currency.spec.ts` (new)

**Wave 1 — independent (different files):**

- [x] **T080** [P] [US9] Add a ci-project test (no `@local` tag): sign up, open `/settings#st-currency`, pick EUR, see "Currency updated.", then see the month's spent tile end in EUR (FR-005.2, R22). It passes today because it fills the gap that hid BUG-005; confirm it fails when the URL is changed to bare `/settings` · `tests/e2e/tests/settings-currency.spec.ts`
- [x] **T081** [P] [US9] Change the currency test's navigation to `page.goto('/settings#st-currency')` (FR-005.1); verify with the e2e-local workflow after merge, or locally on `desk-local` with the `local-secrets` values · `tests/e2e/tests/smoke.spec.ts`

**Checkpoint**: the smoke currency test passes against staging, and CI now covers the same control.

---

## Phase 14: User Story 10, waking staging cleanly (BUG-006, P3)

Files: `infra/fly/fly.toml`

- [ ] **T082** [US10] `needs-rostom` go-ahead (it stops staging briefly): reproduce with `flyctl machine stop 2870903ce35748 -a ros-desk-staging`, one `curl -s -o /dev/null -w '%{http_code} %{time_total}' https://ros-desk-staging.fly.dev/healthz`, then `flyctl logs -a ros-desk-staging --no-tail`; record the wake time and whether and when a check failed (R23) · (no file)

**⟶ Wait, then:**

- [ ] **T083** [US10] Raise `grace_period` from `"10s"` to `"30s"` under `[[http_service.checks]]` (FR-006.1). After the next staging deploy, repeat T082's wake five times (SC-006.1). If a check still fails inside the grace window, record it in the BUG-006 diagnosis and keep the bug open rather than changing more · `infra/fly/fly.toml`
- [ ] **T084** `needs-rostom`: decide whether staging keeps one machine running (`min_machines_running = 1`). It costs money, and the file is shared with production, so a staging-only value would be set at deploy time, not in the shared file (FR-006.2) · (no file)

**Checkpoint**: waking staging logs no failed check, or the remaining cause is written down.

---

## Phase 15: Polish (BUG-002 to BUG-006)

**Wave 1 — independent (different files):**

- [x] **T071** [P] Add `[Unreleased] → Fixed` lines for BUG-002 (find, fix, create and link the Notion table) BUG-003 (connect never shows JSON; credentials reach staging and production) BUG-004 (Connect Gmail directly; honest inbox empty state), BUG-005 (nightly smoke follows the Settings tabs) and BUG-006 (no failed health check on wake) · `CHANGELOG.md`
- [x] **T072** [P] Validate against the Success Criteria: lint, typecheck, unit, API (coverage on `apps/api` not lower than `main` and at least 85 %), `pnpm worker:build`, OpenAPI not stale, and e2e `pnpm test:e2e --project=ci` at `--workers=2`; confirm SC-002.1, SC-002.3, SC-002.4, SC-003.1, SC-003.2, SC-004.1 and SC-004.2 from those runs · (no file)

**⟶ Wait for Wave 1 to finish, then:**

- [ ] **T073** `needs-rostom`: on staging after deploy, with a real Notion account, create the table from Connectors and confirm Notion accepted the workspace parent (FR-002.7). If it refuses, switch `createDatabase` to research R13's fallback before release. Link Rostom's own table and confirm the first sync has no missing-column errors (SC-002.2). Confirm Connect Google reaches Google's consent screen in one click (SC-003.3). Confirm three consecutive nightly e2e-local runs pass (SC-005.1). Record results in the PR description · (no file)
- [ ] **T074** After the tag carrying these fixes passes the staging smoke, set the BUG-002 to BUG-006 Bug Register rows to `Fixed in vX.Y.Z` and update spec 005's line in CLAUDE.md "Current state" · `specs/005-fix-found-bugs/spec.md`, `CLAUDE.md`

---

## Phase 16: User Story 11, a failed sync explains itself (BUG-007, P2)

Files: `apps/api/src/services/notion.ts`, `apps/api/test/notion.test.ts`, `apps/api/test/notion-logging.test.ts`, `CHANGELOG.md`

- [x] **T085** [US11] Write failing API tests: a Notion row with Amount 0 makes the sync fail on `expenses_amount_original_nonzero`, and both `POST /notion/sync` and `GET /notion/connection` answer `lastError` "An unexpected error stopped the sync." with no SQL and no user id (FR-007.1, SC-007.1); a Notion 503 stores "Notion answered with an error (HTTP 503)." and logs one `notion.sync`/`failed` line with `http_503` and the hashed id (FR-007.2) · `apps/api/test/notion.test.ts`, `apps/api/test/notion-logging.test.ts`

**⟶ Wait, then:**

- [x] **T086** [US11] In `applySync`'s catch, log through `logFailure('notion.sync', 'failed', …)` and store one of the two fixed messages instead of `err.message`; make T085 pass · `apps/api/src/services/notion.ts`
- [ ] **T087** Add the BUG-007 `[Unreleased] → Fixed` line; after the release passes the staging smoke, set its register row to `Fixed in vX.Y.Z` · `CHANGELOG.md`, `specs/005-fix-found-bugs/spec.md`

**Checkpoint**: a failed sync never shows query text or ids; the cause is in the log with the id hashed.

---

## Phase 17: PR #52 review fixes

Files: `packages/connectors/src/notion/*`, `infra/mocks/src/notion-fake-routes.ts`, `packages/core/src/sync/mapping*.ts`, `apps/api/src/services/notion.ts`, `apps/api/src/routes/notion.ts`, `apps/api/test/notion.test.ts`, `packages/contracts/src/notion.ts`, `apps/web/src/views/*`, `apps/web/src/utils/errors.ts`, docs

- [x] **T088** [P] Connectors, from the PR #52 review: the search reports truncation; add pagination and real-client error tests; the fake shares `expectedType` and gains a 400 kind · `packages/connectors/src/notion/*`, `infra/mocks/src/notion-fake-routes.ts`
- [x] **T089** [P] Core mapping, from the PR #52 review: use `Object.hasOwn`, typed label maps and a throwing guard; add a round-trip property test · `packages/core/src/sync/mapping*.ts`
- [x] **T090** API and contracts, from the PR #52 review, after T088: add `details.reason`; map other Notion 4xx to 422 `notion_rejected`; add `truncated` to the list; create links without `ensureLayout` and logs `create_unlinked`; the sync log carries `errorKind`; compare data sources on relink; add an ownership case with user B connected · `apps/api/src/services/notion.ts`, `apps/api/src/routes/notion.ts`, `apps/api/test/notion.test.ts`, `packages/contracts/src/notion.ts`
- [x] **T091** Web, from the PR #52 review, after T090: `failWrite` branches on `details.reason`; the link, create and reconnect errors show coded copy, never the server message (older load, sync and disconnect banners are unchanged); a truncation line; a MonthView test and the SettingsView comment · `apps/web/src/views/*`, `apps/web/src/utils/errors.ts`
- [x] **T092** [P] Docs, from the PR #52 review: fly.toml comment, CHANGELOG BUG-006 line, runbook, API contract, research R16, data-model, this phase · `infra/fly/fly.toml`, `CHANGELOG.md`, `docs/runbooks/google-microsoft-panels.md`, `specs/001-phased-product-baseline/contracts/api.md`, `specs/005-fix-found-bugs/*`
- [ ] **T093** `needs-rostom`: from the PR #52 review, record fixtures for `/search` with data sources, `POST /databases` and `GET /data_sources/:id` from a real Notion account, then replay them through the real client and the fake. Needs a real Notion account · `packages/connectors/src/notion/fixtures/`


## Phase 18: User Story 12, the month view opens quickly with current widgets (BUG-008, P2)

Files: `apps/api/src/adapters/session-store.ts`, `apps/api/src/middleware/session.ts`, `apps/api/src/static.ts`, `apps/api/src/node.ts`, `apps/api/src/services/weather.ts`, `apps/api/src/routes/widgets.ts`, `apps/web/src/router.ts`, `apps/web/src/stores/{flags,widgets}.ts`, `apps/web/src/views/MonthView.vue`, `apps/web/src/components/widgets/WidgetStrip.vue`, docs

- [x] **T094** [P] API: the session is checked and extended in one statement, and a user already seen on that session loads alongside it (FR-008.1) · `apps/api/src/adapters/session-store.ts`, `apps/api/src/middleware/session.ts`
- [x] **T095** [P] API: hashed assets are compressed and cached for a year, everything else `no-cache` (FR-008.4) · `apps/api/src/static.ts`, `apps/api/src/node.ts`
- [x] **T096** [P] API: `POST /widgets/refresh` fetches the caller's due readings before answering (FR-008.3) · `apps/api/src/services/weather.ts`, `apps/api/src/routes/widgets.ts`
- [x] **T097** [P] Web: `/me`, `/flags` and the view's chunk load together; the month view warms the widget requests; opening the strip asks for a refresh when a reading is over an hour old (FR-008.2, FR-008.3) · `apps/web/src/router.ts`, `apps/web/src/stores/*`, `apps/web/src/views/MonthView.vue`, `apps/web/src/components/widgets/WidgetStrip.vue`
- [x] **T098** Docs: BUG-008 in the spec, this phase, CHANGELOG · `specs/005-fix-found-bugs/*`, `CHANGELOG.md`
- [x] **T099** `needs-rostom`: put the app and the database in one region, either Neon in `aws-eu-west-2` (London) or Fly in US East. Measured cost of the distance: about 85 ms a query, 0.5 to 1.1 s a request. Neon's region is fixed per project, so production needs a new project and a data copy · `infra/fly/*.toml`, Neon console **Done by Rostom:** Neon moved to the EU, next to Fly's `lhr` (the exact Neon region wasn't read). Measured 2026-12-18 on the PR #59 preview, the same 256 MB `lhr` machine as the 2026-11-29 baseline, with `tests/load/smoke.js` (k6 in Docker, the month view's 10 calls per pass, 60 s a run, at most 10 users) and the app's own request logs for server time. One query (`/healthz`, `SELECT 1`) now takes 2–4 ms on the server, down from 88 ms, and production's logs show the same since at least 2026-12-17. Waking a stopped machine takes 4.0–4.4 s to reachable, down from 8.3 s. At 1 user every signed-in month view call has a server median of 9–29 ms and a p95 under 50 ms, against 0.5 to 1.1 s before; that gain also includes BUG-008's one-query session check, worth about 170 ms at the old distance. At 10 users: 5,190 requests, 0 errors, server median 36 ms, p95 106 ms, max 257 ms. Staging keeps its old connection string until its next deploy from `main`.
- [ ] **T100** `needs-rostom`: set `auto_stop_machines = "suspend"` so an idle machine resumes from a memory snapshot instead of an 8.3 s boot (no extra cost; 256 MB qualifies); optionally keep one production machine running (`min_machines_running = 1`, about $2 a month, see FR-006.2) · `infra/fly/fly.toml`

---

## Phase 19: User Story 13, every row added in Notion reaches Desk (BUG-009, P1)

Files: `packages/core/src/sync/diff.ts`, `packages/core/src/sync/diff.test.ts`, `apps/api/src/services/notion.ts`, `apps/api/test/notion.test.ts`, `infra/mocks/src/notion-fake-routes.ts`, `tests/e2e/tests/notion.spec.ts`

- [x] **T101** [P] [US13] Write failing `diff` tests. With a non-null cursor, an unmatched remote row whose `lastEditedTime` is at or before `cursor.lastSyncAt` comes back as a `toLocal` create for `both` and `from_notion`, never for `to_notion` (FR-009.1). A remote row whose `expenseId` names a live local row with no `notionPageId` comes back on a new `toLink` list, with no `toLocal` create and no `toNotion` create; one naming a deleted or already-linked local row does not link (FR-009.2). A matched pair whose content is equal, with both sides changed since the cursor, produces no entry and no conflict (FR-009.4) · `packages/core/src/sync/diff.test.ts`
- [x] **T102** [P] [US13] Write failing API tests with the mocked Notion and a fixed clock. After a sync, a page added with a `last_edited_time` a minute before that sync finished appears in `GET /expenses` after the next sync; ten such pages all appear (Story 13 scenario 1, SC-009.1). The stored cursor equals the pass start minus two minutes (FR-009.3). An expense whose `notion_page_id` was cleared is re-linked to the page carrying its Expense ID, with no new page and no new expense (scenario 3). Two syncs in a row with no change leave the second with 0 pages written, 0 expense updates and 0 `expense_versions` rows (scenario 4, SC-009.2). An edit made in the minute the last sync finished, to a row Desk hasn't changed since, is applied (scenario 2). Extend the fake so a test can set a page's `last_edited_time`, if it can't already · `apps/api/test/notion.test.ts`, `infra/mocks/src/notion-fake-routes.ts`

**⟶ Wait, then:**

- [x] **T103** [US13] In `diff()`: import every unmatched valid remote row when the direction includes `from_notion` (drop the `changedSince` gate in the last loop); first match an unmatched remote row's `expenseId` to a live, unlinked local row and return the pair on `toLink: { localId, pageId, lastEditedTime }[]`, leaving both out of the create lists; skip every matched pair whose `contentEqual` holds, on every pass, not only on a full reconcile. Update the doc comment; make T101 pass · `packages/core/src/sync/diff.ts`
- [x] **T104** [US13] In `syncWith`: read `t0 = clock.now()` before the first `queryDataSource`; apply `toLink` first, setting `notion_page_id` and `notion_last_edited_at` on the syncing user's own row; store `cursor = t0 − 2 min` instead of the finish time. Make T102 pass and keep the existing Notion API tests green · `apps/api/src/services/notion.ts`

**⟶ Wait, then:**

- [x] **T105** [US13] e2e `ci`: with the mocked Notion, sync, add a row to the fake with an edit time a minute before that sync finished, press Sync now and find it in the month view (FR-009.5) · `tests/e2e/tests/notion.spec.ts`

**Checkpoint**: a row added in Notion reaches Desk on the next sync whatever its edit time, a lost Desk link is restored by Expense ID, and back-to-back syncs write nothing.

---

## Phase 20: User Story 14, entries read in date order and the user can change it (BUG-010, P2)

Files: `apps/web/src/utils/sort-expenses.ts` (new), `apps/web/src/utils/sort-expenses.test.ts` (new), `packages/ui/src/components/DataTable.vue`, `packages/ui/src/components/DataTable.test.ts`, `apps/web/src/views/MonthView.vue`, `apps/web/src/views/MonthView.test.ts`, `tests/e2e/tests/month-sort.spec.ts` (new), month view visual baselines

- [x] **T106** [US14] Before building, run `Skill: redesign-existing-projects` on the month view's entries panel at 360 and 1280 wide; keep its findings for the commit's "Design tools" section · `apps/web/src/views/MonthView.vue`
 **Ran after building, 2026-12-17**, on screenshots of the running app at 360 and 1280 (the agent missed the before-pass): no finding against DESIGN.md; one layout note for Rostom (at 360 the Filter, Category and Sort fields stack three deep; Category and Sort could share a row).
- [x] **T107** [P] [US14] Write failing unit tests for a pure `sortExpenses(list, order)` and `parseOrder(stored)`. The default order is expense date newest first, with same-date ties by id newest first (FR-010.1). Date ascending reverses it. Amount descending and ascending compare `amountDefault` minor units, with ties by date and then id (FR-010.2). `parseOrder` returns the default for a missing or unreadable value (FR-010.4) · `apps/web/src/utils/sort-expenses.test.ts`
- [x] **T108** [P] [US14] Write failing `DataTable` tests for the column mode. A column marked `sortable` renders its header as a button. The sorted column carries `aria-sort` `descending` or `ascending`, and the other sortable column `none`. Activating a header emits the new order: descending for a column that isn't the current sort, flipped for the current one (FR-010.2). The category mode is unchanged · `packages/ui/src/components/DataTable.test.ts`
- [x] **T109** [P] [US14] Write failing month view tests. Entries added out of date order render newest date first; this one fails against today's code (FR-010.1). The order applies after the search and category filters and before the shown-rows limit (FR-010.5). A stored order is read on mount and written on change (FR-010.4). Below 480 px a native Sort select with Newest first, Oldest first, Largest first and Smallest first appears beside the Category filter and drives the same order (FR-010.3) · `apps/web/src/views/MonthView.test.ts`

**⟶ Wait, then:**

- [x] **T110** [P] [US14] Add `sortExpenses` and `parseOrder`; make T107 pass · `apps/web/src/utils/sort-expenses.ts`
- [x] **T111** [P] [US14] Give `BoardColumn` an optional `sortable`, and `DataTable`'s column mode a `sort` model, reusing the category mode's header button, `aria-sort` and focus styles. Use `Skill: impeccable` and `Skill: design-taste-frontend` while building; make T108 pass · `packages/ui/src/components/DataTable.vue`

**⟶ Wait, then:**

- [x] **T112** [US14] In the month view: sort `filteredExpenses` with `sortExpenses` before `shownExpenses` slices it; mark Date and Amount sortable; keep the order in `localStorage` under one key; below 480 px show the native Sort select beside the Category filter, bound to the same order. Make T109 pass · `apps/web/src/views/MonthView.vue`
- [x] **T113** [US14] e2e `ci`: seed a month out of date order and check it reads newest first; sort by Date and Amount from the keyboard and check the order and `aria-sort`; reload and check the order stays; at 360 px pick from the Sort select; axe passes (Story 14 scenarios 1–7, SC-010.1 to SC-010.3) · `tests/e2e/tests/month-sort.spec.ts`

**⟶ Wait, then:**

- [ ] **T114** [US14] After building, run `npx -y impeccable@4.1.0 detect` on the changed files and on `/` at 360 and 1280 (zero non-advisory findings, or each justified); refresh the month view's visual baselines through the CI visual workflow; run the `impeccable-finish-reviewer` agent and fix what it raises. The commit carries a "Design tools" section listing what ran and what changed · `apps/web/src/views/MonthView.vue`, `packages/ui/src/components/DataTable.vue`, month view visual baselines
 **Partly done 2026-12-17**: detect on `DataTable.vue` and `MonthView.vue` clean; the finish reviewer returned ship with no material fixes (three optional polish notes: a faint mark on unsorted sortable headers, reserving the arrow's width, a live-region announcement). Visual baselines refreshed the same day through `update-snapshots` (run 50133080239): six month view images changed, nothing else (360 shows the Sort select and newest first, 1280 the `DATE ↓` head). That run still ends red on `screenshots.spec.ts`, which waits for an "Add expense" button and has failed the same way on every run since 2026-12-01 (pre-existing, not this change); the landing screenshots were not committed. Open: the route scan of `/`, not run (the detector's own browser would likely land on sign-in).

**Checkpoint**: the month's entries read newest date first, sort by date or amount either way at any width, and keep the chosen order across reloads and months.

---

## Phase 21: Polish (BUG-009, BUG-010)

Files: `CHANGELOG.md`, `specs/005-fix-found-bugs/spec.md`

- [x] **T115** [P] Add the BUG-009 and BUG-010 `[Unreleased] → Fixed` lines · `CHANGELOG.md`
- [x] **T116** Run the definition-of-done checks locally: lint, typecheck, `pnpm test:unit`, the API suite (coverage not below 85 % on `core` and `api`), `worker:build`, and `pnpm test:e2e --project=ci` at `--workers=2` · repository root
 **Green 2026-12-17**: lint 0 errors; typecheck; `test:unit`; API 637 tests at 90.23 % lines (core 92.49 %); `worker:build`; OpenAPI not stale; e2e `ci` in four shards at `--workers=2`: 232 passed and 2 skipped (conditional), with 2 `today-inbox` tests that timed out under load passing 4/4 on a one-worker rerun; `ci-no-notion` 1/1 with the API restarted without Notion. Lighthouse and the preview visit run in CI.
- [ ] **T117** After the release passes the staging smoke, set the BUG-009 and BUG-010 register rows to `Fixed in vX.Y.Z` · `specs/005-fix-found-bugs/spec.md`
- [ ] **T118** `needs-rostom`: on production, after the first sync on the fixed release, check that Desk's total for every month equals the Notion table's, with no row edited by hand (SC-009.3) · production Desk, Notion "💷 Expenses-updated"

---

## Phase 22: PR #59 review fixes (BUG-009, BUG-010)

Files: `packages/core/src/sync/diff*.ts`, `apps/api/src/services/{notion,expenses}.ts`, `apps/api/test/notion.test.ts`, `apps/web/src/utils/sort-expenses*.ts`, `apps/web/src/views/MonthView*`, `apps/web/src/views/ConnectorsView*`, `tests/e2e/tests/notion.spec.ts`, `packages/ui/src/motion/lens.test.ts`, docs

The review also found a linked Notion page that turns invalid (Amount or Date cleared, an unknown currency) soft-deleting its Desk expense. That predates this branch and was found in review, not on a deployed environment, so it is fixed here (T119, T120) instead of opening a register entry.

- [x] **T119** [P] Core, from the PR #59 review: a linked row whose Notion page is invalid is left alone instead of deleted (invalid rows carry their page id); relink tests under `to_notion` and `from_notion`; the conflict-branch comment covers the `stale` case · `packages/core/src/sync/diff*.ts` **Done 2026-12-18** (`61210b0`): the invalid-page test failed before the change (a delete was emitted)
- [x] **T120** API, from the PR #59 review, after T119: an import stores its Notion link in the same insert as the expense, so a failure after it can't leave an unlinked copy that the next pass imports again; a pass with failed rows stays `connected` but stores a fixed "N rows could not be applied" message, and the `row_failed` log names the page and the operation; invalid pages pass their page id to `diff()`; tests for a Notion edit naming a category Desk lacks, and for a relink where Desk is newer (updates the page, creates none) · `apps/api/src/services/{notion,expenses}.ts`, `apps/api/test/notion.test.ts` **Done 2026-12-18** (`f31bd88`): the duplicate-import (2 expenses), log-field and invalid-page tests failed before the change; a Desk edit pushes Desk's category, so Notion keeps an unknown name only until then
- [x] **T121** [P] Web, from the PR #59 review: the order type is derived from one list, the header sort goes through `parseOrder` instead of a cast, the id comment says v7, and blocked storage is tested for reading and saving the order · `apps/web/src/utils/sort-expenses*.ts`, `apps/web/src/views/MonthView*` **Done 2026-12-18** (`e6f1d18`); it also folded the `dateShown` ref and its `narrow` computed into one `narrow` ref, same behaviour (out of the task's wording, flagged by the coordinator, kept)
- [x] **T122** [P] E2E, from the PR #59 review: the late-row test waits for the second sync's response, not a toast the first sync may have left · `tests/e2e/tests/notion.spec.ts` **Done 2026-12-18** (`1b87b19`)
- [x] **T123** Docs and checks: CHANGELOG lines, this phase; lint, typecheck, `test:unit`, the API suite, and the `notion` and `month-sort` e2e specs at `--workers=2` · `CHANGELOG.md`, `specs/005-fix-found-bugs/tasks.md` **Done 2026-12-18**: lint 0 errors; typecheck; `test:unit` 3,335 + e2e unit 8; API 644/644 at 92.25 % lines. The `notion` and `month-sort` e2e specs not run locally (the compose stack belonged to another checkout's session); CI's `e2e-ci` passed them at `089caed` (PR #59, all 12 checks green)
- [x] **T124** Follow-ups from the coordinator's review of T119–T123: a connected sync's failed-row message shows under "Retrying" as a `status`, not a "Last error" `alert` (an `error` sync is unchanged); the BUG-007 test's message regex no longer accepts "1 rows" or "0 rows"; the `epochs` range test in `lens.test.ts`, which timed out at 5 s on CI's first `unit` run, checks ~52k times with plain comparisons and one `expect` (2.5 s to 7 ms locally) · `apps/web/src/views/ConnectorsView*`, `apps/api/test/notion.test.ts`, `packages/ui/src/motion/lens.test.ts`, `CHANGELOG.md` **Done 2026-12-18**: the Retrying test failed before the change (role `alert`, label "Last error")

---

## Dependencies & Execution Order (BUG-002 to BUG-006)

- **Phase 9** (foundational, BUG-002): no dependency on BUG-001's open tasks. Wave 1 (T048, T049) blocks Wave 2 (T050, T051), which blocks Wave 3 (T052, T053), which blocks T054.
- **Phase 10** (US5, US6): after Phase 9. Test waves T055 ∥ T056, then T057 ∥ T058; implementation is serial on one file: T059 → T060 → T061 → T062.
- **Phase 11** (US7): independent of Phases 9 and 10, so it can run alongside them. T063 ∥ T064, then T065–T070 all in parallel.
- **Phase 12** (US8): independent of Phases 9–11. T075 ∥ T076, then T077 ∥ T078, then T079.
- **Phase 13** (US9): independent. T080 ∥ T081.
- **Phase 14** (US10): independent. T082 → T083; T084 is Rostom's decision at any time.
- **Phase 15** (Polish): after Phases 10–14. T071 ∥ T072, then T073 → T074.
- **Phase 16** (US11, BUG-007): independent. T085 → T086, then T087.
- **Phase 17** (PR #52 review fixes): T088 ∥ T089, then T090, then T091; T092 any time; T093 is Rostom's.
- **Phase 8** (Stage 2 cut-over, T044) stays the last task of this spec, after Phases 9–18.

## Dependencies & Execution Order (BUG-009, BUG-010)

Phases 19 and 20 share no file, so they can run in parallel. In Phase 19, T101 and T102 come first and must fail; T103 comes next, then T104, which needs T103's `toLink`; T105 comes last. In Phase 20, T106 runs first; T107, T108 and T109 run together and must each fail; T110 and T111 run in parallel; T112 waits for both; T113 follows T112, and T114 comes before the commit. Phase 21 follows both phases: T115 can land any time, T116 runs before anything is pushed, T117 after the staging smoke and T118 after the production release. The smallest useful release is Phase 19 alone, since it is what stops expenses going missing.

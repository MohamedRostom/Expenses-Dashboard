# CLAUDE.md — Expenses Dashboard

Project memory for Claude Code. Read this first in every session. It captures the decisions made in the planning conversation (Sept 2026) so nothing has to be re-derived. Keep it current: when a decision changes, edit the line here and note it in `docs/adr/`.

## What this project is

A public, multi-user, multi-currency expense tracker with optional two-way Notion sync and webhook auto-capture (generic phone automations; bank integrations are excluded from v1, see ADR-0003). It grew out of Rostom's personal claude.ai dashboard ("Rostom's Desk"), which **stays in use and is not part of this repo**; this repo is the productised rewrite.

Owner: Mohamed Rostom (GitHub `MohamedRostom`), Senior Software Engineer in Test. Expect test-first standards; every feature ships with tests that run in CI.

Repo: https://github.com/MohamedRostom/Expenses-Dashboard
Working name: "Desk" — a real product name is an open decision (ADR-0002). Do not invent one; use "Desk" in code until decided.

## Key documents (read before touching the area)

- `docs/adr/ADR-0001-platform-and-architecture.md` — the stack decision, options considered, feature specs F1–F6, testing strategy, security baseline.
- `docs/ROADMAP.md` — phases 0–6 with exit criteria; the source of truth for *what to build next*.
- `docs/adr/ADR-0003-no-bank-integration-in-v1.md` — no Monzo or other bank integration in v1; generic webhook and column-mapped import only.
- `docs/adr/ADR-0004-mail-and-calendar-panels.md` — v2 mail and calendar panels across Google, Microsoft and standards-based providers; Google mail included, gated on the CASA assessment; read-only, no link to expenses. Spec: `specs/002-mail-calendar-panels/`.
- `docs/adr/ADR-0005-weather-source.md` — Open-Meteo (keyless, non-commercial tier, CC-BY attribution) as the only source for the weather, sunrise and place-search widgets (no reverse geocoder; device location resolves approximately and is confirmed by the user); revisit before any monetisation. Spec: `specs/003-dashboard-widgets/`.
- `specs/005-fix-found-bugs/spec.md` — living bug register (decided 2026-09-26). After every phase finishes and deploys, add each bug found on a deployed environment as a new BUG-NNN entry (register row, diagnosis, stories, FR-NNN.x / SC-NNN.x); never renumber, mark fixed ones "Fixed in vX". Worked only after specs 001–004 are finished, unless Rostom promotes a bug as urgent. Bugs fixed on the spot during a deploy don't need an entry.
- `docs/adr/ADR-0008-glassy-v2-identity.md` — visual identity "Glassy V2" (**accepted 2026-11-24**, direction approved 2026-11-14), superseding ADR-0007: 24 px glass panels and pill controls over a still warm CSS ground (the default backdrop), the month view laid out as in Rostom's Figma frame (filled departure tile, four stat tiles, entries beside chart and category budgets), a glass sidebar from 1024 and a floating bottom pill bar below it, and free colours for accent, ground tint and selected nav item; amended constitution Principle VI (v1.4.0). The ADR's open questions are accepted as built (its "As built" notes are the decisions). Design: root `DESIGN.md`. Mock-up: `/__ui/mockups/glassy-month`. No spec 007 yet.
- `docs/adr/ADR-0007-premium-identity.md` — visual identity "Premium identity with ambient motion" (accepted 2026-10-16, superseded by ADR-0008 2026-11-24), superseding ADR-0006: glass panels with 16 px corners over one opt-in, user-chosen background motion; amended constitution Principle VI (v1.3.0). Spec: `specs/006-premium-motion-identity/`, design: root `DESIGN.md`.
- `docs/adr/ADR-0006-visual-identity.md` — visual identity "Concourse Board" (accepted 2026-10-10, superseded by ADR-0007 2026-10-16), replacing IBM Plex and the Ledger Green; amended constitution Principle VI (v1.2.0). Spec: `specs/004-web-ui-refresh/`, design: root `DESIGN.md`.
- `docs/adr/ADR-0009-webgl-background-preset.md` — one lazily loaded WebGL 2 background preset, "Event horizon" (accepted 2026-11-26, amended 2026-11-30), under the same stop rules as the CSS presets; amends DESIGN.md's "no canvas or WebGL" line. Light is traced once in TypeScript into a table (`packages/ui/src/motion/lens.ts`), not per frame. Spec: `specs/007-lensed-black-hole-backdrop/`.
- `docs/adr/ADR-0010-in-process-cache.md` — global flag rows cached in process memory for 60 s and exact-date exchange rates memoised (accepted 2026-11-27); a `flags --global` change reaches other processes within a minute.
- `docs/adr/ADR-0011-outbound-host-policy.md` — every request to a user-influenced host (each CalDAV hop and redirect) must be https to a public address (accepted 2026-11-27); skipped on Workers on an untested assumption that T044 must confirm.
- `docs/adr/ADR-0012-stock-data-source.md` — EODHD as the stock price source on its free tier (accepted 2026-12-05), owner-only: `widgets.stocks` is switched on for Rostom's account alone until EODHD confirms multi-user use in writing or a paid plan is bought. Spec: `specs/008-stock-charts/`, runbook `docs/runbooks/widgets-stocks.md`.
- `docs/adr/ADR-0002-naming-and-providers.md` — the five open decisions (product name, email provider, Neon-from-day-one, licence, analytics). Until it is accepted, treat them as undecided and ask.

## Decisions already made (do not reopen without an ADR)

- **Language:** TypeScript everywhere. Node 22 LTS, pnpm workspaces.
- **Frontend:** Vue 3 + Vite + TypeScript + Pinia + vue-router; PWA via `vite-plugin-pwa`; landing page via `vite-ssg`.
- **Backend:** Hono. Two entry points: `apps/api/src/node.ts` (Stage 1, Fly.io container) and `apps/api/src/worker.ts` (Stage 2, Cloudflare Workers). Same app object, different adapters.
- **Database:** Postgres 16 via Drizzle ORM. Migrations are SQL files, applied on start. Stage 1 and Stage 2 both use Neon (Stage 2 through Cloudflare Hyperdrive) — decided 2026-09-20, one Neon project with a branch per environment (preview/staging/production); see ADR-0002 item 3.
- **Sessions:** server-side, HTTP-only cookies, CSRF double-submit. `SessionStore` interface: Postgres implementation now, Cloudflare KV later.
- **Auth:** email + password (Argon2id) and Google OIDC with `openid email profile` **only**. No Calendar or Gmail scopes in v1.
- **Data source of truth:** the app's own database. Notion is an optional per-user two-way sync via Notion's **public OAuth** (not an internal integration token).
- **Currency:** user has a default currency. Each expense stores `amount_original`, `currency_original`, `rate_to_default`, `rate_date`, `rate_source`, `amount_default`, `rate_overridden`. Money is integer minor units — never floats. Rates from frankfurter.app (ECB), cached daily in `fx_rates`; weekends/holidays fall back to the previous published rate and record which date was used. Changing default currency re-derives every row in a background job.
- **Hosting:** Stage 1 Fly.io free allowance (staging + preview per PR). Stage 2 Cloudflare Workers + Pages + KV + Cron Triggers, Neon Postgres. Any dependency must pass the `worker-build` CI job (`wrangler deploy --dry-run`); if it can't, wrap it behind an interface with a Workers-compatible implementation before merging.
- **v1 scope:** expenses only. v2 adds read-only mail and calendar panels across providers (ADR-0004); Google mail ships only after the restricted-scope CASA assessment passes, everything else before. Sign-in scopes stay `openid email profile`; connector scopes are granted per connection, never on the sign-in grant.
- **Rejected options** (see ADR-0001): Python/FastAPI (breaks native Cloudflare Stage 2), Nuxt (couples API to UI), GitHub Pages static hosting (no server for secrets).

## Repository layout (target — create as phases need it)

```
apps/web         Vue app
apps/api         Hono API (node.ts / worker.ts entries)
apps/landing     vite-ssg marketing site
packages/core    pure domain logic: Money, conversion, budgets, sync diff — no I/O
packages/contracts  zod schemas + generated OpenAPI; shared types
packages/db      Drizzle schema, migrations, seed
packages/ui      design tokens + base components
packages/connectors  notion/, rates/, (v2) google-calendar/ — each with real client + fake + recorded fixtures
tests/e2e        Playwright: projects `ci` (mocked) and `local` (real accounts)
tests/load       k6 smoke
infra/fly        Dockerfile, fly.toml, scheduled machine
infra/cloudflare wrangler.toml, Hyperdrive, cron
infra/docker-compose.yml  api + web + postgres + mailpit + mocks
docs/            ADRs, ROADMAP, runbooks
```

## Design system ("Glassy V2", ADR-0008 accepted 2026-11-24, superseding ADR-0007 "Premium identity with ambient motion"; root `DESIGN.md` is normative)

Surfaces (ADR-0008): tiles, panels and widget frames are translucent glass (white 76 % light / `rgb(26 21 18)` 70 % dark, 24 px blur with `saturate(150%)`, bright hairline edge) with 24 px corners (`--radius-xl`), falling back to opaque under `data-panels="solid"`, no `backdrop-filter` support, `forced-colors` or `prefers-reduced-transparency`. Controls are pills (buttons, chips, segmented controls, tabs); inputs and selects 12 px; dialogs and sheets 24 px on their free edges. Navigation is a glass sidebar from 1024 px and a floating pill bar below it, labelled icon items only (Month, Year, Today, Settings; everything else lives in Settings). A still warm ground is always drawn (the default backdrop, unflagged); the opt-in background presets (`BackgroundMotion`: None, Aurora drift, Board grid, Particles, Grain) sit above it and remain the only loop besides the skeleton pulse, still under reduced motion, reduced data, the user's pause or a hidden tab. Colour: one accent for actions and spend (Signal Green `#0e3d2a` / `#2c7452` by default, presets as suggestions, or any colour), plus free colours for the ground tint and the selected nav item; status colours Delay Amber `#8a5a00` / `#ffb000` and Cancel Red `#b00020` / `#ff6b6b` are never chart series, and status never relies on colour alone. Appearance controls sit behind `appearance.accent` and `appearance.motion`, both on by default since 2026-11-20. Carried over unchanged: system UI stack for words, system mono with `tabular-nums` for every figure, small spaced capitals (`--tracking-wide`) for labels. Values live in `packages/ui/src/tokens.css`. Three theme states: bare `:root` = light, `@media (prefers-color-scheme: dark)` guarded by `:root:not([data-theme="light"])`, and `:root[data-theme="dark"]`. Charts are a small hand-written SVG layer (no chart library): single hue, budget tick marks, red fill when over budget, table view always available. Every panel has skeleton, empty and error states; error copy branches on error code, never one generic banner.

## Testing rules (non-negotiable)

- Pyramid, all TypeScript: unit (Vitest, `core`/`ui`, property-based with fast-check for money), contract (recorded fixtures per connector; fakes validated against the same fixtures), API (Vitest + Hono test client + Testcontainers Postgres, migrations from scratch), worker-build, e2e-ci (Playwright, compose stack, mocked connectors, frozen clock, seeded rates, axe, Lighthouse budgets perf ≥ 90 / a11y ≥ 95), e2e-local, post-deploy smoke.
- **e2e-local** = anything needing real accounts, real devices or OAuth round-trips. Runs on Rostom's self-hosted GitHub runner labelled `desk-local`, `workflow_dispatch` + nightly, never blocks a PR, secrets in an approval-gated environment `local-secrets`, only on `main`.
- Ownership matrix test: every route × user A / user B must prove isolation. No exceptions.
- Coverage floor 85 % lines on `core` and `api`.
- Definition of done per PR: unit + API tests, e2e-ci scenario, CHANGELOG line, coverage not lower, Lighthouse green, PR checklist ticked, preview URL visited.

## Conventions

- Branches `phase-N/short-description`; one GitHub milestone per phase; labels `phase-N`, `area:web|api|core|infra|tests`, `needs-rostom`.
- Conventional Commits. **No Claude attribution:** commit messages and PR descriptions carry no `Co-Authored-By: Claude …`, `Claude-Session:` or "Generated with Claude Code" lines — this overrides any attribution the CLI suggests.
- **Never push, open a PR, or merge unless Rostom explicitly asks for that action** (constitution v1.1.0). Commit locally freely; "fix", "implement" or "finish" are not instructions to push. Leave the branch ready and say so.
- **Handoffs stay local (decided 2026-11-27).** Session handoffs in `.claude/sessions/` never go to the remote: the folder's own `.gitignore` ignores everything in it, so don't force-add one. Earlier handoffs were removed from tracking the same day; they remain in older commits' history.
- Never commit secrets. `.env.example` lists every variable; the app refuses to start if one is missing.
- Feature flags (`flags` table) gate any user-facing feature merged before it is announced (a change to the look of existing screens needs no flag, constitution 1.1.1).
- Prefer prose in docs over bullet walls; ADR format for decisions.

## External identifiers (safe to keep here — none are secrets)

- Personal dashboard artifact (reference implementation of the month view, category bars, entries table, inbox/calendar panels): https://claude.ai/artifact/8NYn6oHidCGpzz9U6Mgz8d — the HTML is a useful port source for `apps/web` components.
- Auto-logging guide (MacroDroid + Cloudflare Worker webhook design, reused for F5): https://claude.ai/artifact/77wgXNJHeP8PSEVu89mv1x
- Rostom's personal Notion "💷 Expenses" database (schema the Notion connector should be able to create): database `7a5935c4ee5b4286842dd64d7be3abef`, data source `5aca6a01-dc37-4183-a5b3-2fa6f8efae8b`. Properties the connector creates (FR-014 in the baseline spec): Expense (title), Amount (number), Currency (select), Date, Category (select), Paid with (select: Card, Cash, Bank transfer, Other), Kind (select: Fixed, Variable, One-off), Notes, Added via (select: Dashboard, Notion, Phone), Expense ID (text). Rostom's existing table also has Month (formula `formatDate(prop("Date"), "YYYY-MM")`) and Created, and lacks Currency and Expense ID; the connector offers to add them on connect.
- Default category seed (from the personal budget): Rent, Council tax, Utilities, Internet, Phone, Subscriptions, Groceries, Eating out, Transport, Cycling, Gym & health, Personal care, Clothing, Entertainment, Household, Driving lessons, Travel, Other. Fixed-kind defaults: Rent, Council tax, Utilities, Internet, Phone, Subscriptions, Gym & health.
- Notion API version to target: `2025-09-03` (data sources). Rates API: https://api.frankfurter.dev/v1 (no key; the old api.frankfurter.app host now 301-redirects here — client fixed 2026-09-21 after that redirect was found causing `rate_unavailable`).

## Current state (update this section as phases complete)

- Phases 1–4 (accounts/currency core, expenses/budgets/import, Notion sync/capture webhook, premium UI/PWA/insights/landing) are built and committed, per `CHANGELOG.md` for the feature list. **US10 (Phase 5/6 — beta ops, Cloudflare cutover) is only partially in progress**, being built by a parallel agent as of this session; do not assume Fly deploy, observability or the Cloudflare cut-over are done.
- **Branching (resolved 2026-09-25):** Rostom decided PR #10 (`phase-1/accounts`) ships the whole `specs/001-phased-product-baseline` feature as one PR rather than one PR per roadmap phase; no retroactive split. Later features (002–004) go back to the one-branch-per-slice convention.
- **Spec 002 (mail and calendar panels, ADR-0004) as of this session:** US1 (calendar) and US3 (account management) are built; US2 (inbox) is built for Google and Microsoft, with Google mail gated behind `panels.google_mail` pending the CASA assessment; US4 (standards-based Yahoo/iCloud/Fastmail/self-hosted) has its CalDAV client, mocks and connect form built, except the owner-only Yahoo IMAP/CalDAV spike (T079) and the real-account e2e-local runs (T044, T067) — both need `local-secrets` test accounts and can't be done by an agent. Every provider ships behind its own flag (`panels.today`, `panels.google_calendar`, `panels.google_mail`, `panels.microsoft`, `panels.standards`), all off in production; see `docs/ROADMAP.md`'s v2 section for the four slices and their gates. Open discrepancy worth checking before this spec is called done: `specs/002-mail-calendar-panels/tasks.md` still shows T065–T067, T069, T070 and T072 unchecked, but the code they describe (`createStandards`, `StandardsForm.vue`, `packages/connectors/src/panels/presets.ts`) already exists in the tree; `tests/e2e/tests/standards.spec.ts` (T066) does not exist yet, so US4's ci coverage is genuinely incomplete regardless of the checkbox state.
- **Spec 003 (dashboard widgets, ADR-0005) as of this session:** US1–US4 (strip and currency, weather and places, reorder and duplicate, spend pace / fixed costs / sunrise) and the Today strip are built behind the `widgets.*` flags (`panels.today` for the Today strip), all off in production; see `docs/ROADMAP.md`'s v2 section and `docs/runbooks/widgets-weather-quota.md`. All tasks in `specs/003-dashboard-widgets/tasks.md` are done. T066 ran on 2026-10-04: lint, typecheck, core and API suites (coverage above the 85 % floor), `worker:build` and the e2e `ci` project all pass locally, with `openapi.json` not stale; the only failures under full parallel load were timing tests (`imports.test.ts` SC-004, the throttled-mobile checks) and spec 002's `today-inbox` ordering test, all of which pass when rerun with fewer workers. The `@local` weather sampling spec (T037) has not run on `desk-local` yet, and the owner-only checks SC-005, SC-007 and SC-008 are `needs-rostom` in `docs/ROADMAP.md`. The PR #26 review findings (T087–T098) and the requirements-quality pass (T100–T106, all 88 items in `checklists/spec-quality.md` ticked) are done as of 2026-10-04; the branch is ready for Rostom's final review and merge. Three accepted trade-offs from that work: an unsupported currency pair gets a permanent `jobs` marker row (`error = 'unsupported'`, delete it to retry); a weather reading whose first fetch failed stores `'UTC'` as a placeholder zone until a fetch succeeds; and `rates.warm` used to fail as a whole on one bad pair; since 2026-11-26 it logs and skips a failing pair, re-queues itself hourly, and `ensureWidgetJobs` queues it on start and on each safety-net tick.
- T123/T124 boundary (see ADRs and `docs/ROADMAP.md`): ADR-0001 and ADR-0002 remain **Proposed**, not accepted — four ADR-0002 items (product name, email provider, licence, analytics) are still `_pending_` (item 3, Neon-from-day-one, was decided 2026-09-20 — see ADR-0002), and per ADR-0002's own text nothing may treat "Desk" as final until the whole ADR is accepted. No renaming has been done. `docs/ROADMAP.md` marks SC-006 (three observed sign-ups) and SC-009 (15-second phone add) as `needs-rostom` — not yet run, since both need real humans an agent cannot supply.
- **Spec 004 (web UI refresh, ADR-0006) as of 2026-10-11:** Phases 4–6b (T029–T037, T039–T051, T054–T061) are built and committed locally on `phase-4/ui-baselines`, not pushed: every screen, the catalogue usage docs, the landing page (unpublished) and the accent presets behind `appearance.accent` (off). `drift-pending.json` holds only `HelloView.vue`. Open: T038, SC-006 and SC-008 (owner/people runs), owner approval of the five accent swatches, HelloView's fate, header link grouping, whether the month switcher and "Add expense" move into the header (DESIGN.md says header; they stay in the month view), Phase 7 (T052, T053). Known gaps: signed-in Lighthouse performance is under 0.9 (`/` ~0.69, `/settings` ~0.86; assertions at `warn`); the categories screen has no over-budget lamp (the API returns no spend); e2e and visual are stable only at `--workers=2`; run e2e as `pnpm test:e2e --project=ci` (with `--`, the `manual` project overwrites `docs/design/before/`).
- **Spec 006 (premium identity and background motion, ADR-0007) as of 2026-10-17:** built on local branch `phase-5/006-premium-motion`, not pushed. The panel look ships unflagged; the four appearance controls and the background motion layer (including signed-out pages and the landing page) sit behind `appearance.motion` (off in production; announce via `docs/runbooks/announce-motion.md`). As of 2026-10-18 every agent task is done (T031, T034, T036, T037, T046–T049): the screens match the direction board, and lint, typecheck, unit, API, `worker:build`, OpenAPI, visual (745/745) and e2e ci (twice, zero flaky) pass locally. Open, owner-only: T035 sign-off, T038 `local-secrets` approval; SC-001 and SC-007 are `needs-rostom`. The API suite runs at `maxWorkers: 4` (one Postgres container per file).
- **Appearance on by default (decided 2026-11-20):** Rostom asked for theme selection and colours on for everyone, so migration 0014 sets `appearance.accent` and `appearance.motion` to `default_on = true` in every environment, and the landing build defaults `VITE_APPEARANCE_MOTION` to true. Older lines here saying either flag is "off in production" are superseded; CI still switches both off globally and on per test.
- **Spec 005 BUG-001 (Notion connection) as of 2026-11-27:** built on local branch `fix/005-bug-001-notion` (off main), not pushed: T001–T041 done (e2e `ci` 213 and `ci-no-notion` green locally; Lighthouse to confirm on the first CI run). Open: T042/T043 (PR walk-through, staging release), T044 (owner cut-over). Migration 0017 is hand-written like 0012–0016 (drizzle snapshots stop at 0011). Notion failures log a hashed user id, never the raw one. Owner step: create the Notion public integration and its four secrets per `docs/runbooks/notion-integration.md`.
- **Spec 007 (Event horizon background, ADR-0009) as of 2026-12-01:** built on `feature/007-lensed-backdrop`. A sixth motion preset, `event-horizon`, draws a lensed non-rotating black hole with WebGL 2: light traced once in TypeScript (`packages/ui/src/motion/lens.ts`) into an R16F table the shader reads per frame, two cross-faded disc copies so Keplerian shear never winds it up, a 30 fps controller (`motion/loop.ts`) with five stop conditions (pause, reduced motion, reduced data, forced colours, hidden tab) and resolution tiers 0.5, 0.35, then still. Lazy chunk `eventHorizon-*.js`, kept out of the PWA precache (`apps/web/vite.config.ts` globIgnores). Migration 0018; flag `appearance.event_horizon` is **off by default**, unlike accent and motion; CI e2e pins it off, the visual jobs switch it on. It always draws on pure black with the dark palette, even in the light theme (Rostom asked for a black background, 2026-12-01; dark ink on black fails AA): canvas alpha 0.6, glass panels firming to 0.82 / 0.84 only under this preset. Open, owner-only: T043 (look on a real phone and laptop, SC-001, when to turn the flag on).
- **Spec 008 (stock charts, ADR-0012) as of 2026-12-18:** built on local branch `feature/008-stock-charts`, not pushed. A Stocks widget holds up to four US or LSE listings with a price line over 1W/1M/6M/1Y, period change, high, low and a table; closes are fetched by the server once a day per listing (`widgets.stocks_refresh`, hourly, due three hours after the exchange's close) and shared by every user (migration 0020). Off unless `STOCKS_API_KEY` is set (no key: no kind, no `/stocks/*`, no job); flag `widgets.stocks`, owner-only per ADR-0012. The widget cause banner copy is now "Data source unreachable / limit reached. Showing the last reading." for weather too. The stocks e2e files must not change the `AAPL.US` or `VOD.LSE` rows; `widgets-stocks-failures.spec.ts` owns every mock control, changes only `VWRL.LSE`, and runs alone as the `ci-stocks-failures` Playwright project (its own ci.yml step after `ci`). Open, owner-only: SC-006 NVDA/VoiceOver, a look on a phone and a laptop before turning the flag on, and re-recording the LSE, GBP and search fixtures with a real key. Known gap (2026-12-18): SC-004 is not met with four listings. Lighthouse on `/` drops 76 → 69 (median of 5) because the widget area grows after first paint and shifts the month bento (CLS 0.177 in 3 of 5 runs). Reserving the area's height is the next converge item. A failed refresh retries after 6 h; during an outage the job probes once every 6 h.
- `packages/contracts/openapi.json` is now generated from `packages/contracts/src` (`pnpm --filter @desk/contracts generate:openapi`); CI's `lint` job checks it isn't stale.
- Fly.io and Cloudflare are set up: `FLY_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, and the 9 preview/staging/production `*_DATABASE_URL`/`*_SESSION_SECRET`/`*_SECRET_BOX_KEY` repo secrets all exist, and the `production` GitHub Environment (required reviewer: Rostom) is created. The Fly apps are named `ros-desk-staging` and `ros-desk-production` (not `desk-*` — `desk-staging`/`desk-production` collided with an existing name on Fly's global namespace), so `infra/fly/*.toml`, all `deploy-*.yml` workflows, `tests/e2e/playwright.config.ts`, `README.md`, `docs/ROADMAP.md` and the runbooks were updated to match (2026-09-20); `specs/001-phased-product-baseline/tasks.md` and `research.md` still say `desk-*` deliberately, as a historical record.
- Deploy kill switches (2026-09-20): repo **variables** (not secrets — plain booleans) `DEPLOYMENT_FLAG` (gates `deploy-staging.yml` + `deploy-fly.yml`), `PREVIEW_DEPLOYMENT_FLAG` (gates `deploy-preview.yml`'s `deploy` job only; `destroy` stays unconditional), `CLOUDFLARE_DEPLOYMENT_FLAG` (gates `deploy-cf.yml`). Set to `false` to pause a pipeline (shows as skipped, not failed); unset or anything else deploys normally. None are created yet — `gh variable set DEPLOYMENT_FLAG --body false` (etc.) when Rostom wants to use one.
- Self-hosted runner `Local-Machine` (labels `self-hosted, Windows, X64, desk-local`) is registered and online, and the `local-secrets` environment exists (checked 2026-09-26). Rostom to-dos, still open: add required reviewers to `local-secrets` (it has none yet); decide the four remaining ADR-0002 items (name, email provider, licence, analytics) and accept ADR-0001/ADR-0002; run SC-006/SC-009 with real people and record the results.
- Manual preview pass of PR #10 done by Rostom (2026-09-25). PR #10 merged; T116 done — `v0.1.3` (2026-09-26) is the first release through staging, smoke and production end to end. T119 (execute the Cloudflare cut-over, owner-only; runbook `docs/runbooks/cutover.md`) moved 2026-09-26 to the final stage of spec 005 as T044, so it no longer gates spec 002. Still open in 001 and owner-only: T123 people-based checks SC-006/SC-009, T124 accept ADR-0001/0002 (email = Resend decided; name, licence, analytics pending).

## How to work with Rostom

**Quota wind-down (decided 2026-09-26).** When the 5-hour usage quota reaches 90 %:
1. Start no new subagents.
2. Let the ones already running finish, then commit their work locally if it passes review.
3. Write a session handoff file at `.claude/sessions/YYYY-MM-DD-<topic>.md` for the next session to start from. It stays local (see Conventions). It covers:
   - branch, last commit and what is committed versus uncommitted
   - tasks done and tasks still open, with their IDs
   - every decision made and why
   - known bugs and failing tests
   - open questions for Rostom
   - the exact next step

**Model routing (decided 2026-09-26, Haiku lookups added 2026-10-10).** The main session runs on Opus 5.5 and owns all thinking, planning and decisions — Opus, not Fable 5.2, even when Fable is offered (decided 2026-11-20); if the session is on another model, say so and switch to `claude-opus-5-5`. Any agent it spawns runs on Sonnet 5.5 by default (`CLAUDE_CODE_SUBAGENT_MODEL` in `.claude/settings.local.json`). Implementation runs on Sonnet through the `implementer` agent (switched from Haiku 2026-09-26: Haiku output needed too much rework), working from briefs produced and reviewed by the Sonnet `coordinator` agent (`.claude/agents/`). Subagents cannot spawn subagents, so the main session dispatches both: coordinator brief → implementer runs, in parallel where the briefs don't overlap → coordinator review → main-session decision. Design questions always come back to the main session. Quick lookups go to Haiku 5.5 (added 2026-10-10): graphify queries, quick file or code searches and short factual questions about the repo are dispatched as an agent with `model: "haiku"` (usually `Explore`), never Opus or Sonnet; anything that needs judgement, review or code changes stays on the routing above.

**Design tools on UI work (decided 2026-10-04).** Any change to how a screen looks (spec 004 and every later UI change) uses the design tools installed at user level: `Skill: redesign-existing-projects` audit before, `Skill: impeccable` and `Skill: design-taste-frontend` while building, `npx -y impeccable@4.1.0 detect` on the files and the route at 360 and 1280 wide after (zero non-advisory findings or each justified), and the `impeccable-finish-reviewer` agent before commit; direction work also uses awesome-design-md, `ui-ux-pro-max`, skillui and the Magic UI MCP (ideas only). The commit or PR carries a "Design tools" section with what ran and what changed. Spec, constitution and the root `DESIGN.md` win over any tool's advice. Full map: `specs/004-web-ui-refresh/tasks.md` §Design tools in use.

He reviews as a test engineer: show the test that proves a change before the change itself. Ask before adding a dependency that isn't Workers-compatible. When a decision is genuinely his (naming, providers, spending money), stop and ask rather than guess; everything else, decide and document.

<!-- cerebrofy:start -->
## Codebase Navigation — Cerebrofy Index

This project's codebase is indexed by [Cerebrofy](https://github.com/mm0rsy/Cerebrofy).
The semantic index lives at `.cerebrofy/db/cerebrofy.db`.

**Navigation rules (enforced):**

1. **NEVER glob-read or recursively open source files** to understand the codebase.
   The index already contains every function, class, and module with embeddings.

2. **ALWAYS start with an MCP tool call** when asked about code structure or behaviour:
   - `search_code` — find code by meaning (semantic + graph search)
   - `get_neuron` — fetch a specific function or class by name or file:line
   - `list_lobes` — get the list of all modules with summary file paths
   - `cerebrofy_list_resources` — discover ambient MCP resources (map, lobes, health, neurons)

3. Use the pre-built summaries for orientation — no parsing needed:
   - `docs/cerebrofy/cerebrofy_map.md` — full codebase map
   - `docs/cerebrofy/<name>_lobe.md` — per-module summaries

4. **Only open a specific source file** after cerebrofy has returned its file path and
   line number — and only to read or edit *that exact location*.
<!-- cerebrofy:end -->

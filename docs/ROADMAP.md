# Roadmap — Expenses Dashboard

Companion to `docs/adr/ADR-0001-platform-and-architecture.md`. The ADR says *what* and *why*; this file says *in what order*. Each phase ends in something deployed and usable, has its own exit criteria, and lists what only Rostom can do (accounts, secrets, approvals) separately from what can be built in code.

Phase numbering is what branch names, milestones and issues will use: `phase-0/…`, `phase-1/…`. Nothing from a later phase starts until the current phase's exit criteria are green in CI.

**Where it stands (2026-12-25):** phases 0–4 are built and in production on Fly, released as `v0.1.x` tags. Phase 5 (beta) is running and phase 6 (Cloudflare) comes last. The phase sections below are the original plan, kept as written; where the product has moved on since (the look, the navigation), `DESIGN.md` and the ADRs are current. Features added after the plan are under "v2".

### Features and their specs

Later features ship behind flags, listed under "Feature flags" in `docs/DEVELOPMENT.md`. Most are a Spec Kit spec in `specs/` (`spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/`, `tasks.md`); the year line chart and News have a design and a plan in `docs/superpowers/` instead:

| Spec | What | State |
| --- | --- | --- |
| `001-phased-product-baseline` | Baseline for every phase, F1–F6 | Shipped (v1); owner-only checks open |
| `002-mail-calendar-panels` | Read-only mail and calendar panels across Google, Microsoft and standards-based providers (ADR-0004) | Built behind `panels.*` flags; Google mail gated on CASA |
| `003-dashboard-widgets` | Weather, sunrise, place search, currency, spend pace and fixed-cost widgets on Open-Meteo (ADR-0005) | Built; `widgets.*` flags on for everyone since migration 0027 |
| `004-web-ui-refresh` | Design tokens, screens and landing page refresh (ADR-0006, superseded) | Shipped; checks with real people open |
| `005-fix-found-bugs` | Living register of bugs found on deployed environments | Ongoing |
| `006-premium-motion-identity` | Glass panels and opt-in background motion (ADR-0007, superseded by the Glassy V2 look of ADR-0008) | Shipped, on for everyone |
| `007-lensed-black-hole-backdrop` | "Event horizon", a WebGL 2 background preset (ADR-0009) | Shipped behind `appearance.event_horizon` |
| `008-stock-charts` | Stocks tab and widget with end-of-day closes for US and London companies (ADR-0012) | Shipped, on for everyone where a key is set |
| 009, year line chart | A Bars or Line switch on the year view | Shipped behind `charts.year_lines` |
| 010, News tab | The Guardian's newest stories for the topics a person picks (ADR-0013) | Built behind `news`; needs a key |
| 011, Widgets on Month and Today | Every widget on Today, up to eight starred ones on Month | Built on `feature/011-today-widgets`; stars need `panels.today` |

---

## Phase 0 — Foundation
**Goal:** an empty app that already builds, tests, previews and deploys, so every later phase inherits the pipeline instead of building it.
**Duration:** ~1 week of evenings.

**Build**
- pnpm monorepo: `apps/web` (Vue 3 + Vite + TS), `apps/api` (Hono with `node.ts` and `worker.ts` entry points), `packages/{core,contracts,db,ui,connectors}`, `tests/e2e`.
- Tooling: TypeScript strict, ESLint + Prettier, Vitest, Playwright, Husky pre-commit (lint + typecheck on staged files).
- `docker-compose.yml`: api, web (Vite dev server), Postgres 16, `mocks` container (empty for now).
- Drizzle set up with an initial migration (`users` table only) and a `pnpm db:migrate` script.
- `/healthz` route returning version + git SHA; web shows a "Hello" page reading it.
- Dockerfile (multi-stage, distroless runtime) and `infra/fly/fly.toml`.
- `wrangler.toml` and a CI job that runs `wrangler deploy --dry-run` to prove the Worker bundle builds.
- CI (`ci.yml`): lint → typecheck → unit → api (Testcontainers Postgres) → worker-build → e2e-ci (Playwright against compose).
- Fly preview app per PR (`deploy-preview.yml`), destroyed on PR close.
- `e2e-local.yml` skeleton with `runs-on: [self-hosted, desk-local]`, `workflow_dispatch` + nightly cron, approval-gated environment `local-secrets`.
- Repo hygiene: PR template with the definition-of-done checklist, CODEOWNERS, branch protection on `main` (CI required, no direct pushes), Dependabot, CodeQL, secret scanning, `SECURITY.md`, `.env.example` with startup validation (app refuses to boot if a variable is missing).
- `docs/adr/ADR-0001…` committed; `docs/adr/ADR-0002-naming-and-providers.md` drafted with the five open decisions.

**Rostom**
- Create Fly.io account → `FLY_API_TOKEN` repo secret.
- Create Cloudflare account → `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` repo secrets.
- Register the self-hosted runner, label `desk-local`.
- Decide the five open items (name, email provider, Neon-from-day-one, licence, analytics) → ADR-0002 accepted.

**Tests introduced:** one unit test in `core`, one API test for `/healthz`, one Playwright test that loads the Hello page — all real, all in CI, so the pipeline is proven end to end.

**Exit criteria:** a PR that changes the Hello text gets a green CI run, a Fly preview URL in a PR comment, and merges to `main`; `main` deploys to `ros-desk-staging.fly.dev`; the self-hosted runner shows online in GitHub.

---

## Phase 1 — Accounts and currency core
**Goal:** users exist, are isolated, and have a default currency; money maths is correct and locked down by tests before any expense is stored.
**Duration:** ~2 weeks.

**Build**
- F1 accounts: email + password (Argon2id), email verification (provider from ADR-0002), Google OIDC sign-in (`openid email profile` only), server-side sessions with rotation, CSRF, rate limits on auth routes, account deletion (cascading wipe), data export endpoint (JSON).
- Settings page: profile, default currency (ISO 4217 list with search), theme, delete account.
- F2 currency core in `packages/core`: `Money` type (integer minor units + currency), rounding rules, conversion with a stored rate, sum invariants.
- `connectors/rates`: frankfurter client + recorded fixtures + fake; nightly job to cache the day's table into `fx_rates`; on-demand fetch for uncached dates with weekend/holiday fallback recorded on the row.
- Jobs runner abstraction: one `runJob(name)` entry used by a Fly scheduled machine now and a Cloudflare cron later.
- `packages/ui` seeded with the dashboard's tokens (both themes, IBM Plex pairing), base components (Button, Input, Select, Dialog, Toast, Skeleton, EmptyState).

**Tests introduced:** property-based tests (fast-check) for rounding and conversion; auth API suite including the ownership matrix (every route × user A/user B); contract test for frankfurter; Playwright: sign-up → verify (mailpit in compose) → login on two contexts → logout one → delete account; axe on every page.

**Exit criteria:** a stranger can register on the staging URL and end up with an empty, isolated account in their chosen currency; coverage ≥ 85 % on `core` and `api`; ownership matrix has zero gaps.

---

## Phase 2 — Expenses
**Goal:** the product's core loop — add, see, understand — working on staging in multiple currencies.
**Duration:** ~2 weeks.

**Build**
- F3 data model: `expenses` (original amount/currency, rate, rate date, source, converted amount, override flag), `categories` (per user, seeded defaults, colour, monthly budget in default currency), soft delete + 30-day bin.
- API: CRUD, month and year queries, category budgets, CSV import (generic column mapping), rate override on a single expense, "change default currency" background job that re-derives every row with progress reporting.
- Web: month view ported from the current dashboard (three tiles, category-vs-budget bars, entries table, month switcher), add/edit form with currency picker defaulting to the user's currency, keyboard shortcuts (`n`, `[`, `]`), optimistic updates with undo toast, bin view, import wizard.
- Charts v1 as a small SVG layer following the dataviz rules already used on the dashboard: category bars, month-over-month trend.

**Tests introduced:** API suite for every route plus import edge cases (bad rows, duplicate rows, mixed currencies); Playwright: add GBP + EUR + EGP expenses on a GBP account and assert totals; edit/delete/restore; import a recorded sample CSV; visual snapshots of the charts in both themes; Lighthouse budget job (perf ≥ 90, a11y ≥ 95).

**Exit criteria:** Rostom uses staging for a full week of real expenses instead of the Notion table, in at least two currencies, without a data fix.

---

## Phase 3 — Notion sync and auto-capture
**Goal:** the two ways data gets in without typing: Notion two-way sync and webhooks.
**Duration:** ~2 weeks.

**Build**
- F4 Notion: Notion public OAuth (not an internal integration), connector token encrypted at rest, database picker or "create one for me" with the known schema, direction choice, sync engine in `core` (diff by `last_edited_time` + `notion_page_id`, latest-edit-wins with an audit table), scheduled run every 5 min for connected users + immediate run after app-side writes, disconnect keeps data both sides.
- F5 webhooks: per-user `/hooks/generic/<token>` for phone automations (dedupe on a client-supplied id, category mapping editable in Settings, currency from the payload); token rotation in Settings. Bank webhooks are excluded from v1 (ADR-0003).
- Connectors page in Settings showing status, last sync, errors, and a "sync now" button.

**Tests introduced:** sync engine scenario suite against the fake Notion (create both sides, edit both sides, delete one side, rate-limited responses, clock skew); webhook contract tests with recorded generic payloads and replay safety; **first e2e-local suite** on the self-hosted runner against a real Notion test workspace, nightly.

**Exit criteria:** an expense added in the app appears in a connected Notion database within 5 minutes and vice versa; a replayed generic payload never creates a second row; nightly e2e-local is green three nights running.

---

## Phase 4 — Premium UI, PWA, landing page
**Goal:** the product looks and feels finished, works from a phone, and can be explained to a stranger.
**Duration:** ~2 weeks.

**Build**
- F6 polish: motion tokens and transitions on state changes, skeletons everywhere, designed empty states, command palette (`⌘K`) for navigation and quick add, responsive layouts audited at 360 px.
- PWA: `vite-plugin-pwa`, manifest with the product name and icon, offline add-queue (IndexedDB) that flushes on reconnect, home-screen shortcut to the add form, install prompt.
- Insights: year view, category drill-down, budget forecast ("on track for £X"), month comparison.
- Landing page (`apps/landing`, vite-ssg): name, logo, screenshots, three-step onboarding (currency → first expense → optional Notion), privacy page, terms.
- Onboarding flow inside the app for first login.

**Tests introduced:** Playwright device projects (Pixel, iPhone viewports) in e2e-ci; PWA installability check; offline test (go offline → add → go online → row exists); visual snapshots per component in both themes; Lighthouse PWA category added to the budget.

**Exit criteria:** installable on Rostom's phone with a two-tap add; Lighthouse all four categories ≥ 90 on landing and app; three people outside the project can sign up from the landing page without help.

**`needs-rostom`:** SC-006 (three observed outside sign-ups from the landing page) and SC-009 (a returning user logs an expense on a mid-range phone in 15 seconds over a real network) require real people and cannot be run by an agent. Not yet run — no date, no pass/fail recorded. Run these before the Phase 4 PR is merged and record the date and result in that PR description per `specs/001-phased-product-baseline/tasks.md` T123.

---

## Phase 5 — Stage 1 public beta (Fly.io)
**Goal:** real users on the free tier; learn what breaks.
**Duration:** 2–4 weeks of running, little building.

**Build**
- Tag `v0.1.0`; `deploy-fly.yml` promotes the tagged image to `staging` → smoke test → `production` app on Fly.
- Observability: structured JSON logs, error tracking (Sentry free tier or GlitchTip), uptime check on `/healthz`, weekly usage digest to Rostom.
- Feedback widget in the app; issue template for user reports.
- Backups: nightly `pg_dump` to Cloudflare R2 (free) with a restore drill documented in `docs/runbooks/restore.md`.

**Rostom:** invite users, triage feedback into Phase 6 / v2 issues, watch Fly's free allowance.

**Exit criteria:** 30 days without a P1 incident; restore drill performed once successfully; a prioritised backlog exists for v2.

---

## Phase 6 — Stage 2 cut-over (Cloudflare)
**Goal:** move to paid, global infrastructure with zero data loss and no rewrite.
**Duration:** ~1 week plus a week of parallel running.
**Scheduled (2026-09-26):** executed last, as the final stage of `specs/005-fix-found-bugs` (T044), after specs 002–004 and the registered bug fixes. v2 features no longer wait for it.

**Build**
- `worker.ts` entry wired to Hyperdrive (Neon Postgres), sessions on Cloudflare KV via the existing `SessionStore` interface, jobs on Cron Triggers, the web app served by the same Worker (ADR-0014), custom domain with free TLS.
- `deploy-cf.yml` triggered by `v1.*` tags.
- Migration runbook: `pg_dump` Fly → Neon (or skip if Neon was chosen in Phase 0), read-only window, DNS flip, both stages running in parallel for a week, Fly app scaled to zero afterwards.

**Tests introduced:** the full e2e-ci suite runs against the Cloudflare preview deployment before the flip; post-deploy smoke on the new domain.

**Exit criteria:** tag `v1.0.0` live on the custom domain; Fly app scaled to zero; Stage 1 kept for 30 days as rollback, then deleted.

---

## v2 (built before the Phase 6 cut-over since 2026-09-26) — Calendar and beyond
Not scheduled; captured so Phase 1's OAuth design leaves room for it.
- Mail and calendar panels (ADR-0004, spec `specs/002-mail-calendar-panels/`): per-connection refresh-token storage, Google OAuth verification, the "next 7 days" calendar panel and a read-only inbox panel across Google, Microsoft and standards-based providers; Google mail last, after the restricted-scope CASA assessment. Built as four slices (plan.md), each behind its own production flag (all off in production today; `flags` table):
  - **Slice A — Connections and Today shell.** Tables, OAuth connect routes, the Connections list and the Today page's empty states, the refresh scheduler. Gate: `panels.today` (the page-level flag; every `/panels/*` and `/connections/*` route 404s while it is off).
  - **Slice B — Calendar (US1).** Google Calendar and Microsoft Graph `calendarView` clients feeding the seven-day calendar panel. Gates: `panels.google_calendar` (needs the Google OAuth consent screen verified in production mode for `calendar.readonly`, demo video and privacy URL) and `panels.microsoft` (needs Microsoft publisher verification once the app registration goes multi-tenant).
  - **Slice C — Inbox, account management and standards (US2 Microsoft, US3, US4).** Microsoft Graph inbox delta, the IMAP client (Node and Workers socket adapters) and CalDAV client for standards-based accounts, account management (edit, pause, reconnect, disconnect, the 30-day idle purge job). Gates: `panels.microsoft` (same publisher verification as Slice B — one flag covers both Microsoft capabilities) and `panels.standards` (no external verification; gated on the `local-secrets` test accounts and the e2e-local nightly proving each preset).
  - **Slice D — Google mail (US2 Google).** Gmail client behind its own flag so it can stay dark while the rest of the feature ships. Gate: `panels.google_mail`, off until Google's CASA assessment (ADR-0004 cost/timeline) passes.
  - **`needs-rostom`:** SC-001 (a new user connects a first account in under two minutes) and SC-007 (three outsiders connect at least two providers each without support) need real people and cannot be run by an agent. Not yet run — no date, no pass/fail recorded. Run before this spec's production flags are flipped on and record the date and result per `specs/002-mail-calendar-panels/tasks.md` T076.
- Dashboard widgets (ADR-0005, spec `specs/003-dashboard-widgets/`): a strip of widgets on the month view and the Today page: currency, weather, sunrise, spend pace and fixed costs, with Open-Meteo as the only weather source. Built as five slices, each dark in production (`flags` table):
  - **Slice A — Strip and currency.** The strip, add/edit/remove and the currency widget. Gate: `widgets.currency`.
  - **Slice B — Weather, places and jobs.** Place search and resolve, the weather widget, the shared reading cache, refresh and purge jobs, quota-pause handling. Gate: `widgets.weather`.
  - **Slice C — Reorder and duplicate.** No flag; it only touches widgets the user already has.
  - **Slice D — Spend pace, fixed costs, sunrise.** Gates: `widgets.spend_pace`, `widgets.fixed_costs`, `widgets.sunrise`.
  - **Slice E — Today strip.** The strip on the Today page. Gate: `panels.today` (shared with spec 002).
  - **`needs-rostom`:** SC-007 (three outsiders add a weather widget unaided and describe what Desk stores), the SC-005 screen-reader reorder pass, and the SC-008 alert rehearsal (runbook `docs/runbooks/widgets-weather-quota.md`, once alert routing in `docs/runbooks/uptime.md` is filled in). None of these has been run: no date, no result.
- Web UI refresh (ADR-0006, spec `specs/004-web-ui-refresh/`): the "Concourse Board" visual identity across every signed-in screen and the landing page, one screen per change; a look change, so no flag (constitution 1.1.1).
  - **SC-001 (direction approved within two review rounds): met.** Rostom approved the direction on 2026-10-10 after reviewing the catalogue and the mock-ups on the preview; ADR-0006 accepted, constitution amended to 1.2.0.
  - **`appearance.accent` flag (US5, accent presets in Settings):** on for everyone since 2026-11-20 (migration 0014).
  - **`needs-rostom`:** SC-006 (a new contributor builds a panel from the documented blocks in under 30 minutes, timed by a person other than the agent; DESIGN.md §Building a new panel). Not yet run: the agent run recorded there is not SC-006.
  - **`needs-rostom`:** SC-002 (at least four of five outsiders pick the unlabeled "after" mock-ups as more finished; before screenshots in `docs/design/before/`, after at `/__ui/mockups/*`). Not yet run: no date, no result.
  - **`needs-rostom`:** the SC-003 screen-reader pass (the five core journeys completed keyboard-only with NVDA on Windows and VoiceOver on iPhone on the preview deployment; `specs/004-web-ui-refresh/tasks.md` T038). The automated half of SC-003 (axe, zero serious or critical at 360 and desktop in both themes) runs in CI. Not yet run: no date, no result.
  - **`needs-rostom`:** SC-008 (three people outside the project open the landing page on a phone, describe the product in one sentence and find sign-up without help). Not yet run: no date, no result.
- Premium identity and background motion (ADR-0007, spec `specs/006-premium-motion-identity/`): translucent panels on every screen (a look change, no flag) and four appearance controls with a moving background layer (Particles, Aurora drift and others). Shipped; `appearance.motion` is on for everyone since 2026-11-20 (migration 0014). To switch it off, see `docs/runbooks/announce-motion.md`. The look itself was replaced by "Glassy V2" (ADR-0008, accepted 2026-11-24).
  - **`needs-rostom`:** SC-001 and SC-007 (people-based checks, per `specs/006-premium-motion-identity/spec.md`). Not yet run: no date, no result.
- Event horizon background (ADR-0009, spec `specs/007-lensed-black-hole-backdrop/`): one WebGL 2 background preset. Shipped in `v0.1.8`. Gate: `appearance.event_horizon`, off by default.
  - **`needs-rostom`:** T043, a look on a real phone and laptop (SC-001), then the decision to turn it on. Not yet run.
- Year view line chart (spec 009, design in `docs/superpowers/specs/2026-12-17-year-line-chart-design.md`): a Bars or Line switch. Shipped in `v0.1.9`. Gate: `charts.year_lines`, off by default in the migrations.
- Stocks (ADR-0012, spec `specs/008-stock-charts/`): a Stocks tab and a dashboard widget with end-of-day closes from EODHD. Shipped in `v0.1.9`. Gate: `widgets.stocks`, on for everyone where `STOCKS_API_KEY` is set (runbook `docs/runbooks/widgets-stocks.md`).
  - **`needs-rostom`:** EODHD's written answer on multi-user use of the free tier, and the SC-006 screen-reader pass. No result recorded for either.
- News tab (ADR-0013, design in `docs/superpowers/specs/2026-12-23-news-tab-design.md`): the Guardian's newest stories for the topics a person picks. Built on PR #67. Gate: `news`, off until Rostom turns it on (runbook `docs/runbooks/news.md`).
- Widgets on Month and Today (design in `docs/superpowers/specs/2026-12-30-today-widgets-design.md`): Today shows every widget a person has (50 at most), Month the starred ones (eight at most), each in its own order. Built on `feature/011-today-widgets`. No flag of its own: the stars show only where `panels.today` is on, which migration 0029 switches on with the release.
  - **Three new kinds (built 2026-12-30, same branch):** Rain and UV, Countdown and World clock, design in `docs/superpowers/specs/2026-12-30-new-widget-kinds-design.md`. Gates: `widgets.rain_uv`, `widgets.countdown`, `widgets.world_clock`, on (migration 0028). Design approved by Rostom 2026-12-30. `needs-rostom`: look at the three on a phone and a laptop.
  - **Air quality and Top headlines, Today on (built 2026-12-30, same branch):** design in `docs/superpowers/specs/2026-12-30-air-quality-headlines-design.md`. Gates: `widgets.air_quality`, `widgets.headlines`, on, and `panels.today` on for everyone (migration 0029); the provider flags stay off. `needs-rostom`: review the design choices and look at both widgets and Today on a phone and a laptop.
- Prayer times and widget settings (design in `docs/superpowers/specs/2026-12-31-prayer-times-design.md`): a Prayer times widget with times worked out in the browser, and Settings tabs for Widgets and Prayer times. Built on `feature/013-prayer-times`. Gate: `widgets.prayer_times`, on (migration 0030). `needs-rostom`: look at the widget and both tabs on a phone and a laptop, and check the times against a local mosque's.
- Shared budgets (two users, one category set) — depends on the multi-user isolation done right in Phase 1.
- Receipt attachments (R2 storage) and OCR of amounts.
- Bank feeds via Open Banking (provider to be chosen; no bank integration in v1 per ADR-0003).

---

## Cross-phase rules

- **Definition of done** for every PR: unit + API tests, e2e-ci scenario, CHANGELOG line, coverage not lower, Lighthouse budgets green, PR checklist ticked, preview URL visited by the author.
- **Testing that cannot run in the cloud** (real accounts, real browsers on real devices, OAuth round-trips) goes into `e2e-local.yml` on the `desk-local` runner: nightly and on demand, never blocking a PR, failures open an issue automatically.
- **Two-stage rule:** any library added must pass the `worker-build` job; if it can't, it is wrapped behind an interface with a Workers-compatible implementation before merge, not "later".
- **Feature flags** (a `flags` table read per request) gate anything shipped early: Gmail-style panels, experimental charts, v2 work merged before it is announced.
- **Issue tracking:** one GitHub milestone per phase, one issue per bullet above, labels `phase-N`, `area:web|api|core|infra|tests`, `needs-rostom` for the items only he can do.

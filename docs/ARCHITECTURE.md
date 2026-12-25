# Architecture

How Desk is built and why. Each decision has an ADR in `docs/adr/`; what comes next is in `docs/ROADMAP.md`.

## Stack and decisions

Everything is TypeScript on Node 22 with pnpm workspaces. These are settled; reopening one needs an ADR.

```mermaid
flowchart LR
  user([Browser / installed PWA])
  phone([Phone automation])
  subgraph desk [Desk]
    web[apps/web<br/>Vue 3 PWA]
    landing[apps/landing<br/>vite-ssg]
    api[apps/api — Hono<br/>node.ts on Fly.io · worker.ts on Workers]
    db[(Postgres 16<br/>Neon)]
  end
  user --> web & landing
  web -- "JSON, session cookie + CSRF" --> api
  phone -- capture webhook --> api
  api --> db
  api --> fx[Frankfurter<br/>ECB rates]
  api <-- "two-way sync, public OAuth" --> notion[Notion]
  api --> meteo[Open-Meteo]
  api --> stocks[EODHD<br/>end-of-day closes]
  api --> news[The Guardian<br/>headlines]
  api --> panels["Google · Microsoft ·<br/>IMAP/CalDAV (v2, read-only)"]
  api --> mail[Resend<br/>transactional email]
```

- **Frontend:** Vue 3 + Vite + Pinia + vue-router. PWA via `vite-plugin-pwa`, landing page via `vite-ssg`.
- **Backend:** Hono, one app object with two entry points — `apps/api/src/node.ts` (Fly.io container, Stage 1) and `apps/api/src/worker.ts` (Cloudflare Workers, Stage 2). Every dependency must survive `wrangler deploy --dry-run`; if it can't, wrap it behind an interface with a Workers-compatible implementation.
- **Database:** Postgres 16 through Drizzle ORM. Migrations are SQL files in `packages/db/migrations`, applied on start. Stage 2 uses Neon through Cloudflare Hyperdrive.
- **Sessions:** server-side, HTTP-only cookies, CSRF double-submit. `SessionStore` interface: Postgres now, Cloudflare KV later.
- **Auth:** email + password (Argon2id) and Google OIDC with `openid email profile` only. Connector scopes (Notion, and in v2 mail/calendar) are granted per connection, never on the sign-in grant.
- **Source of truth:** the app's own database. Notion is an optional per-user two-way sync through Notion's public OAuth (API version `2025-09-03`, data sources).
- **Money:** integer minor units, never floats. Each expense stores `amount_original`, `currency_original`, `rate_to_default`, `rate_date`, `rate_source`, `amount_default`, `rate_overridden`. Rates come from Frankfurter (`api.frankfurter.dev/v1`, ECB data, no key), cached daily in `fx_rates`; weekends and holidays fall back to the last published rate and record which date was used. Changing the default currency re-derives every row in a background job.

  ```mermaid
  sequenceDiagram
    participant W as Web
    participant A as API
    participant C as fx_rates cache
    participant F as Frankfurter
    W->>A: POST expense (amount_original, currency_original, date)
    A->>C: rate for (currency → default, date)?
    alt cached
      C-->>A: rate, rate_date
    else not cached
      A->>F: GET /v1/{date}
      F-->>A: last published rate (weekend/holiday → earlier date)
      A->>C: store rate + the date actually used
    end
    A->>A: amount_default = round(amount_original × rate) in minor units
    A-->>W: expense with rate_date, rate_source, rate_overridden=false
  ```
- **Hosting:** Stage 1 Fly.io (staging at `ros-desk-staging.fly.dev`, a preview app per PR). Stage 2 Cloudflare. Both stages use Neon Postgres, one project with a branch per environment.
- **Outside data:** weather from Open-Meteo, stock closes from EODHD and headlines from the Guardian, each fetched by the server and shared by everyone. Stocks and News need a free key and stay hidden without one. News stories are kept in memory only, never in the database.
- **Not in v1:** bank integrations of any kind (ADR-0003) — only the generic webhook and column-mapped import.
- **Rejected:** Python/FastAPI (no native Cloudflare path), Nuxt (couples API to UI), GitHub Pages (no server for secrets).

## Open decisions

Decided so far: Neon from day one (2026-09-20) and Resend for transactional email. Still open: product name, licence and analytics. ADR-0002 stays Proposed until all of them are settled, so treat "Desk" and the current `LICENSE` as provisional.

## Repository layout

```
.
├── apps
│   ├── api                  Hono API
│   │   ├── src
│   │   │   ├── app.ts       app object shared by both entries
│   │   │   ├── env.ts       startup validation (refuses to boot on missing vars)
│   │   │   ├── node.ts      Stage 1 entry — Fly.io container
│   │   │   └── worker.ts    Stage 2 entry — Cloudflare Workers
│   │   └── test             Vitest + Testcontainers, ownership matrix
│   ├── web                  Vue 3 + Vite PWA: views, stores, components, catalogue
│   └── landing              vite-ssg marketing site
├── packages
│   ├── core                 pure domain logic, no I/O: Money, conversion, budgets, sync diff
│   ├── contracts            zod schemas, shared types, generated openapi.json
│   ├── db                   Drizzle schema, migrations/, migrate and flags CLIs
│   ├── ui                   design tokens (tokens.css) + base components
│   └── connectors           notion, rates, open-meteo, stocks, guardian, google, microsoft, imap, caldav — real client, fake, fixtures
├── tests
│   ├── e2e                  Playwright: `ci` (mocked), `visual` (screenshots), `local` (real accounts), …
│   └── load                 k6 smoke
├── infra
│   ├── docker-compose.yml   api + web + postgres + mailpit + mocks
│   ├── mocks                connector mocks for the compose stack
│   ├── fly                  Dockerfile (multi-stage), fly.toml per environment
│   └── cloudflare           wrangler.toml
├── docs
│   ├── ARCHITECTURE.md      this page
│   ├── DEVELOPMENT.md       setup, tests, flags, conventions
│   ├── DEPLOYMENT.md        pipelines, environments, secrets
│   ├── ROADMAP.md
│   ├── adr                  ADR-0001 … ADR-0013
│   ├── runbooks             cut-over, restore, uptime, provider keys, snapshots
│   ├── superpowers          designs and plans for work without a Spec Kit spec
│   └── assets               banner.svg
├── specs                    Spec Kit feature specs 001–008
├── .github
│   └── workflows            ci, deploy-*, e2e-local, codeql, update-snapshots, …
├── CLAUDE.md                project memory and decisions
├── DESIGN.md                normative design system
├── PRODUCT.md               who Desk is for and what it promises
├── CHANGELOG.md
├── SECURITY.md
└── package.json             pnpm workspace root
```

Workspace dependencies point one way: apps depend on packages, and `core` depends on nothing.

```mermaid
flowchart TD
  web[apps/web] --> contracts & core & ui
  landing[apps/landing] --> contracts & ui
  api[apps/api] --> connectors & contracts & core & db
  db[packages/db] --> core
  contracts[packages/contracts]
  core[packages/core<br/>no I/O]
  ui[packages/ui]
  connectors[packages/connectors]
```

## Design system

"Glassy V2" (ADR-0008); the root `DESIGN.md` is normative and the values live in `packages/ui/src/tokens.css`. Tiles and panels are translucent glass with 24 px corners over a still, warm ground, and controls are pills. Glass falls back to opaque surfaces when the user picks solid panels, the browser lacks `backdrop-filter`, or forced colours or reduced transparency are on. Navigation is a sidebar from 1024 px and a floating bar at the bottom below that. An optional moving background sits above the ground and stands still under reduced motion, reduced data, a hidden tab or the user's pause.

Words use the system UI stack; every figure uses the system mono stack with `tabular-nums`. The accent is Signal Green `#0e3d2a` (light) / `#2c7452` (dark) unless the user picks another colour. Status colours Delay Amber and Cancel Red are never used for a chart series by the app, and status is always said in a word too. There are light, dark and follow-the-system themes. Charts are a small hand-written SVG layer (no chart library) with a table view always available. Every panel has skeleton, empty and error states, and error copy branches on the error code.

Default categories: Rent, Council tax, Utilities, Internet, Phone, Subscriptions, Groceries, Eating out, Transport, Cycling, Gym & health, Personal care, Clothing, Entertainment, Household, Driving lessons, Travel, Other. Fixed-kind by default: Rent, Council tax, Utilities, Internet, Phone, Subscriptions, Gym & health.

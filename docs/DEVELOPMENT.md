# Development

Set Desk up on your machine, run it, test it and send a change. Deploys and CI are in `docs/DEPLOYMENT.md`.

You need Node 22 and pnpm 12 (`npm i -g pnpm@12`). Docker Desktop for Postgres, the compose stack and the API tests; on Windows, use its WSL 2 backend.

## First-time setup

```sh
git clone https://github.com/MohamedRostom/Expenses-Dashboard.git
cd Expenses-Dashboard
pnpm install
cp .env.example .env
node -p "require('crypto').randomBytes(32).toString('base64')"   # run twice
```

Put the first value in `.env` as `SESSION_SECRET` and the second as `SECRET_BOX_KEY`. Everything else works as it is: the database and mail settings match the compose stack, and optional integrations stay off until you add their keys.

`.env.example` lists every variable the API reads, with a comment on each. `apps/api/src/env.ts` refuses to boot if a required one is missing or an optional one is set to an invalid value; the Worker validates its bindings through the same schema. Leave an optional variable commented out rather than empty.

## Option A — dev servers on the host, Postgres and mail in Docker

Fastest loop: Vite HMR and API restarts run natively, only the database and the mail catcher are containerised.

```sh
docker compose -f infra/docker-compose.yml up -d postgres mailpit
pnpm dev                                                     # api :3000, web :5173 (proxies the API)
```

The API applies pending migrations when it starts. Open <http://localhost:5173>, sign up with any address and password, then open the confirmation link from the mail caught at <http://localhost:8025>.

Stop with `Ctrl+C`, then `docker compose -f infra/docker-compose.yml stop` when you are done for the day.

## Option B — whole stack in containers

What CI's e2e job sees: api, web, landing, postgres, mailpit and the mocks container. It needs no `.env`.

```sh
docker compose -f infra/docker-compose.yml up -d --build --wait   # returns once every service is healthy
```

## Docker cheat sheet

All commands take `-f infra/docker-compose.yml`; alias it once with `alias dc='docker compose -f infra/docker-compose.yml'`.

| Task | Command |
| --- | --- |
| Start everything in the background | `dc up -d --build` |
| Start one service | `dc up -d postgres` |
| Status | `dc ps` |
| Follow logs (all / one service) | `dc logs -f` / `dc logs -f api` |
| Rebuild after a dependency or Dockerfile change | `dc up -d --build api` |
| Restart a service | `dc restart api` |
| Stop, keep data | `dc stop` |
| Stop and remove containers, keep data | `dc down` |
| Stop and wipe the database | `dc down -v` |
| Shell into a container | `dc exec api sh` |
| Postgres console | `dc exec postgres psql -U desk -d desk` |

`.env` defaults (`postgres://desk:desk@localhost:5432/desk`) point at the compose Postgres, so Option A and Option B share the same database. They also share ports 3000 and 5173, so run one at a time.

## Database

```sh
export DATABASE_URL=postgres://desk:desk@localhost:5432/desk   # db:migrate and flags don't read .env
pnpm db:migrate                    # apply pending SQL migrations from packages/db/migrations
pnpm db:generate                   # drizzle-kit: diff packages/db/src/schema.ts → new migration file
dc down -v && dc up -d postgres && pnpm db:migrate   # reset from scratch
```

Migrations are plain SQL, committed, and applied on API start in every environment. Never edit an applied migration; add a new one. In PowerShell, set the variable with `$env:DATABASE_URL = 'postgres://…'`.

## Feature flags

Flags live in the `flags` table, with per-person overrides in `user_flags`. With `DATABASE_URL` set as above:

```sh
pnpm flags set news --user you@example.com on    # one person, from their next request
pnpm flags set news --global on                  # everyone, within a minute
```

| Flag | Turns on | Default |
| --- | --- | --- |
| `appearance.accent`, `appearance.motion` | Colours, page font, background motion | On |
| `widgets.stocks` | Stocks tab and widget; also needs `STOCKS_API_KEY` | On |
| `appearance.event_horizon` | The Event horizon background | Off |
| `appearance.looks` | Designs, the six newest backgrounds, corners and spacing | Off |
| `charts.year_lines` | The year view's line chart | Off |
| `news` | News tab; also needs `GUARDIAN_API_KEY` | Off |
| `panels.today` | The Today page | On |
| `panels.google_calendar`, `panels.google_mail`, `panels.microsoft`, `panels.standards` | Each mail and calendar provider, and the Today panel it fills | Off |
| `widgets.currency`, `widgets.weather`, `widgets.sunrise`, `widgets.spend_pace`, `widgets.fixed_costs`, `widgets.rain_uv`, `widgets.countdown`, `widgets.world_clock`, `widgets.air_quality`, `widgets.headlines`, `widgets.prayer_times` | Each dashboard widget (`widgets.headlines` also needs `GUARDIAN_API_KEY`) | On |

The defaults come from the migrations and the seed that runs on start; an environment can differ once someone has used `--global`. PR previews turn every flag on (`FLAGS_ON=all`).

## Check it

```sh
pnpm lint && pnpm typecheck        # also run on staged files by the Husky pre-commit hook
pnpm format                        # prettier --write
pnpm test:unit                     # every package, web, landing and e2e helpers (Vitest)
pnpm test:api                      # apps/api, Vitest + Testcontainers Postgres (needs Docker)
pnpm worker:build                  # wrangler deploy --dry-run: proves the Worker bundle
pnpm worker:smoke                  # runs the Worker in workerd against Postgres (Docker); after worker:build
pnpm test:e2e --project=ci         # Playwright against the compose stack on :5173
pnpm test:e2e --project=ci-looks   # the audit of every design; LOOK=ledger,glassy runs only those
pnpm test                          # core + api together
pnpm --filter @desk/contracts generate:openapi   # regenerate openapi.json (CI fails if stale)
```

Pass `--project=ci` directly, not after `--`: otherwise the `manual` project also runs and overwrites `docs/design/before/`. e2e and visual tests are only stable at `--workers=2` on a laptop.

Run a single package or file directly: `pnpm --filter @desk/core test -- month-key`, `pnpm --filter @desk/api test -- healthz`. Coverage reports land in `packages/core/coverage/` and `apps/api/coverage/`.

Without Docker you can still run `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` and `pnpm worker:build`; `test:api` and `test:e2e` need Postgres.

Visual baselines are never recorded on your own machine: run the `update-snapshots` workflow and commit what it renders (`docs/runbooks/visual-snapshots.md`).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Refusing to start, invalid environment` | The lines below it name each variable. Fill in the two secrets, and comment out optional variables that are empty |
| `DATABASE_URL is required` from `db:migrate` or `flags` | Set it in the shell; those two don't read `.env` |
| `ECONNREFUSED` on port 5432 | Postgres isn't running: `dc up -d postgres` |
| No confirmation mail | Mailpit isn't running (`dc up -d mailpit`), or look at <http://localhost:8025> |
| Port 3000 or 5173 in use | Options A and B are both running; stop one |
| `worker:build` fails | A dependency isn't Workers-compatible: wrap it behind an interface |

## Branch workflow

```sh
git checkout -b phase-N/short-description    # or feature/NNN-slug for spec work
# ... commit with Conventional Commits, add a CHANGELOG.md line ...
```

Every PR needs the checks above green, an e2e-ci scenario, coverage not lower and the PR template ticked; CI then posts a Fly preview URL to visit before review.

## Testing rules

The pyramid is all TypeScript: unit (Vitest; property-based with fast-check for money), contract (recorded fixtures per connector, fakes validated against the same fixtures), API (Hono test client + Testcontainers Postgres), worker-build, e2e-ci (compose stack, mocked connectors, frozen clock, seeded rates, axe, Lighthouse perf ≥ 90 / a11y ≥ 95), e2e-local, and a post-deploy smoke.

Two rules have no exceptions: every route is tested for user A vs user B isolation (the ownership matrix), and coverage stays at or above 85 % lines on `core` and `api`.

Definition of done per PR: unit + API tests, an e2e-ci scenario, a `CHANGELOG.md` line, coverage not lower, Lighthouse green, PR checklist ticked, preview URL visited.

## Conventions

Branches `phase-N/short-description` (feature specs use `feature/NNN-slug`), one GitHub milestone per phase, labels `phase-N`, `area:web|api|core|infra|tests`, `needs-rostom`. Conventional Commits. `CHANGELOG.md` follows Keep a Changelog. Feature flags (`flags` table) gate any user-facing feature merged before it is announced (a change to the look of existing screens needs no flag, constitution 1.1.1). Never commit secrets. Prefer prose over bullet walls in docs; decisions go in ADRs.

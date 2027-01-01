# CI and deployment

What runs on a pull request, how a change reaches staging and production, and the settings behind it. The move to Cloudflare has its own runbook, `docs/runbooks/cutover.md`.

## Pipelines

`ci.yml` runs on every PR: `detect-changes` → `lint` → `typecheck` → `unit` → `api` → `worker-build` → `e2e-ci`, `looks` (the design audit, in four groups) and `visual`, skipping the jobs a change can't affect. Branch protection on `main` requires the CI jobs and blocks direct pushes. `deploy-preview.yml` deploys a Fly app per PR and destroys it on close; `deploy-staging.yml` deploys `main` to `ros-desk-staging.fly.dev`; `deploy-fly.yml` runs on `v0.*` tags: it deploys to staging, smoke-tests, then promotes the same build to `ros-desk-production` behind the `production` environment's required reviewer; `deploy-cf.yml` runs on `v1.*` tags for the Stage 2 cut-over (one Worker serving the API and the web app, ADR-0014; then the smoke tests). `deploy-cf-trial.yml` deploys `main` to the Cloudflare trial beside Fly, migrating its own database first (`docs/runbooks/cloudflare-trial.md`). `jobs-safety-net.yml` runs the background jobs once an hour in case the app was asleep. `update-snapshots.yml` re-records the visual baselines and the landing page's pictures on demand. `codeql.yml` and Dependabot run on a schedule.

```mermaid
flowchart LR
  pr[Pull request] --> ci["ci.yml<br/>lint · typecheck · unit · api · worker-build · e2e-ci · looks · visual"]
  pr --> preview["deploy-preview.yml<br/>Fly app per PR, destroyed on close"]
  ci -- required checks --> main[merge to main]
  main --> staging["deploy-staging.yml<br/>ros-desk-staging"]
  main --> trial["deploy-cf-trial.yml<br/>migrate → desk-api-trial"]
  tag0[tag v0.*] --> fly["deploy-fly.yml<br/>staging → smoke"]
  fly -- "approval: production env" --> prod[ros-desk-production]
  tag1[tag v1.*] --> cf["deploy-cf.yml<br/>Worker → smoke"]
  nightly[nightly / dispatch] --> local["e2e-local.yml<br/>desk-local runner, real accounts"]
```

## Pausing a pipeline

Each deploy pipeline has a kill switch, a repo **variable** set to `false` to pause it (the run shows as skipped, not failed): `DEPLOYMENT_FLAG` (staging and production), `PREVIEW_DEPLOYMENT_FLAG` (preview deploys; teardown always runs) and `CLOUDFLARE_DEPLOYMENT_FLAG` (the Cloudflare trial and the `v1.*` cut-over). Example: `gh variable set DEPLOYMENT_FLAG --body false`.

## Widgets added while a release is in flight

Migration 0026 gave Month its own star (`widgets.month_position`). A widget added by an instance still running the older code, between the migration and the end of the deploy or during a rollback, has no star: it is on Today but not on Month. The person can bring it back from Month's Add sheet. After a rollback and re-release you can also star such rows yourself. Put the start and end of the window in place of the two times, because a widget left off Month on purpose looks the same; the statement never takes anyone past eight on Month.

```sql
WITH late AS (
  SELECT id, user_id, row_number() OVER (PARTITION BY user_id ORDER BY position) AS n
  FROM widgets
  WHERE month_position IS NULL
    AND created_at >= '2026-01-01T00:00:00Z' AND created_at < '2026-01-01T01:00:00Z'
), month AS (
  SELECT user_id, count(month_position) AS starred, coalesce(max(month_position), -1) AS last
  FROM widgets GROUP BY user_id
)
UPDATE widgets SET month_position = month.last + late.n
FROM late JOIN month USING (user_id)
WHERE widgets.id = late.id AND month.starred + late.n <= 8;
```

v0.1.12 and older cannot read a widget of kind `rain_uv`, `countdown` or `world_clock`: `GET /widgets` fails for anyone who has one. That happens after rolling back to one of those releases, and during the rolling deploy of the newer one on the machines still running the old code. This finds the rows:

```sql
SELECT id, user_id, kind FROM widgets WHERE kind IN ('rain_uv', 'countdown', 'world_clock');
```

After a rollback, delete them. They hold only the widget's own list and place, and the person can add the widget again after the next release. The second statement removes a place no widget uses any more, as the app does.

```sql
DELETE FROM widgets WHERE kind IN ('rain_uv', 'countdown', 'world_clock');
DELETE FROM places p WHERE NOT EXISTS (SELECT 1 FROM widgets w WHERE w.place_id = p.id);
```

During a rolling deploy, leave them: the fault ends when the deploy does.

`prayer_times` (migration 0030, flag `widgets.prayer_times`, on) is the same for any build from before it: use the statements below with `kind = 'prayer_times'`.

The same holds for `air_quality` and `headlines` (migration 0029): v0.1.12 and older, and any build from before these two kinds, cannot read a widget of either.

```sql
SELECT id, user_id, kind FROM widgets WHERE kind IN ('air_quality', 'headlines');
```

After a rollback, delete them; the person can add them again after the next release.

```sql
DELETE FROM widgets WHERE kind IN ('air_quality', 'headlines');
DELETE FROM places p WHERE NOT EXISTS (SELECT 1 FROM widgets w WHERE w.place_id = p.id);
```

The `air_readings` table needs nothing: older code never reads it.

## Tests against real accounts

`e2e-local.yml` covers anything that needs real accounts, real devices or OAuth round-trips. It runs on a self-hosted runner labelled `desk-local`, on `workflow_dispatch` and nightly, only on `main` and while the repo variable `E2E_LOCAL_ENABLED` is `true`, with secrets in the approval-gated `local-secrets` environment. It never blocks a PR.

## Secrets

Repo secrets: `FLY_API_TOKEN`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and `*_DATABASE_URL`, `*_SESSION_SECRET` and `*_SECRET_BOX_KEY` for each of `PREVIEW`, `STAGING` and `PRODUCTION`. `TRIAL_DATABASE_URL` is the Cloudflare trial's own database; without it the trial isn't deployed. The trial takes its mail settings from the `STAGING_` pair; its runbook lists the optional `TRIAL_*` secrets. The `worker-build` dry-run needs none of them. Optional ones switch a feature on where they are set:

| Secret | Feature | Runbook |
| --- | --- | --- |
| `*_RESEND_API_KEY`, `*_MAIL_FROM` | Real mail | `docs/adr/ADR-0002-naming-and-providers.md` |
| `*_GOOGLE_CLIENT_ID/_SECRET` | Google sign-in | `docs/runbooks/google-microsoft-panels.md` |
| `*_GOOGLE_PANELS_CLIENT_ID/_SECRET`, `*_MICROSOFT_CLIENT_ID/_SECRET` | Mail and calendar panels (Microsoft on staging and production only) | `docs/runbooks/google-microsoft-panels.md` |
| `*_NOTION_CLIENT_ID/_SECRET` | Notion sync (staging and production only) | `docs/runbooks/notion-integration.md` |
| `*_STOCKS_API_KEY` | Stocks, one key per environment | `docs/runbooks/widgets-stocks.md` |
| `GUARDIAN_API_KEY` | News, one key for all | `docs/runbooks/news.md` |

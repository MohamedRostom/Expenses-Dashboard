# CI and deployment

What runs on a pull request, how a change reaches staging and production, and the settings behind it. The move to Cloudflare has its own runbook, `docs/runbooks/cutover.md`.

## Pipelines

`ci.yml` runs on every PR: `detect-changes` → `lint` → `typecheck` → `unit` → `api` → `worker-build` → `e2e-ci` and `visual`, skipping the jobs a change can't affect. Branch protection on `main` requires the CI jobs and blocks direct pushes. `deploy-preview.yml` deploys a Fly app per PR and destroys it on close; `deploy-staging.yml` deploys `main` to `ros-desk-staging.fly.dev`; `deploy-fly.yml` runs on `v0.*` tags: it deploys to staging, smoke-tests, then promotes the same build to `ros-desk-production` behind the `production` environment's required reviewer; `deploy-cf.yml` runs on `v1.*` tags for the Stage 2 cut-over (one Worker serving the API and the web app, ADR-0014; then the smoke tests). `deploy-cf-trial.yml` deploys `main` to the Cloudflare trial beside Fly, migrating its own database first (`docs/runbooks/cloudflare-trial.md`). `jobs-safety-net.yml` runs the background jobs once an hour in case the app was asleep. `update-snapshots.yml` re-records the visual baselines and the landing page's pictures on demand. `codeql.yml` and Dependabot run on a schedule.

```mermaid
flowchart LR
  pr[Pull request] --> ci["ci.yml<br/>lint · typecheck · unit · api · worker-build · e2e-ci · visual"]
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

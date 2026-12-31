# ADR-0014: The Cloudflare Worker serves the web app

**Status:** Accepted 2026-12-27
**Date:** 2026-12-25
**Deciders:** Rostom (owner)
**Relates to:** ADR-0001 (Stage 2 hosting), `infra/cloudflare/wrangler.toml`, `docs/runbooks/cloudflare-trial.md`

## Context

ADR-0001 put the Stage 2 API on a Worker and the web app on Cloudflare Pages. Running the Worker
locally on 2026-12-25 showed that split can't work as the app is written. The web app calls the API
by relative path, the session and CSRF cookies are `__Host-` cookies bound to one host, and
`index.html` carries a CSP nonce the server fills in on every request.

## Decision

One Worker serves both. The built web app is attached as Workers static assets, and the Worker runs
first for every request, in the same order as `node.ts`: API routes, then files, then `index.html`
for page navigations, with its nonce filled in. Pages is not used.

## Alternatives Considered

- **Pages plus a Worker route on the same domain.** Works only on a custom domain, needs every API
  prefix listed in a second place, and leaves the nonce unfilled.
- **Pages calling the API on another origin.** Needs CORS and weaker cookies.
- **Files served without running the Worker.** Saves Worker requests, but the files would lose the
  security headers they get on Fly. Worth revisiting if the free plan's 100,000 requests a day
  becomes a limit.

## Consequences

- `apps/web/dist` must be built before any `wrangler` command; `pnpm worker:build` does it.
- `deploy-cf.yml` has one deploy job instead of two.
- Every file request counts as a Worker request.
- The constitution's platform section still says "Workers + Pages"; changing it needs its own amendment.

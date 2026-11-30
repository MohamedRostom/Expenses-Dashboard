# Google and Microsoft credentials (spec 005, BUG-003)

Google sign-in, the Google calendar panel and the Microsoft panels each need their own OAuth client on each deployed environment. Missing Google panels or Microsoft credentials hide that provider on `/settings/connections`, and missing Google sign-in credentials make `/auth/google/*` answer 404 (`apps/api/src/app.ts:98`). A stale link to a hidden provider returns to that page with "Connecting this provider isn't available on this server yet." This runbook is the owner step: Rostom creates the clients and adds the repo secrets; nothing here has been executed by an agent.

Staging is `https://ros-desk-staging.fly.dev` and production is `https://ros-desk-production.fly.dev`. Register both origins on each client, or create one client per environment.

## Google sign-in client

In the Google Cloud console, create an OAuth client of type Web application. Scopes are `openid email profile` only. Register the redirect URIs `https://ros-desk-staging.fly.dev/auth/google/callback` and `https://ros-desk-production.fly.dev/auth/google/callback`. These become `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

## Google panels client

Create a second Web application client, so the panels grant stays separate from sign-in. Enable the Google Calendar API in the same project. The scope is `https://www.googleapis.com/auth/calendar.readonly`. Register the redirect URIs `https://ros-desk-staging.fly.dev/connections/google/callback` and `https://ros-desk-production.fly.dev/connections/google/callback`. These become `GOOGLE_PANELS_CLIENT_ID` and `GOOGLE_PANELS_CLIENT_SECRET`.

Until Google verifies the app, leave the consent screen in testing mode. That allows up to 100 listed test users, and only they can connect. Add each tester's Google address under Test users. The Gmail scope (`gmail.readonly`) stays behind the `panels.google_mail` flag and the CASA assessment, per ADR-0004, so do not request it on this client yet.

## Microsoft app registration

In Microsoft Entra, register an application that accepts personal and work accounts. Add the Web redirect URIs `https://ros-desk-staging.fly.dev/connections/microsoft/callback` and `https://ros-desk-production.fly.dev/connections/microsoft/callback`. Under API permissions add the delegated permissions `Calendars.Read`, `Mail.Read`, `offline_access` and `User.Read`. Create a client secret. The application ID and the secret value become `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`.

## Add the repo secrets

In the repository's Settings, Secrets and variables, Actions, add these twelve secrets, each name prefixed `STAGING_` or `PRODUCTION_`: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_PANELS_CLIENT_ID`, `GOOGLE_PANELS_CLIENT_SECRET`, `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`. Rostom added the four `STAGING_GOOGLE_*` ones on 2026-11-29.

The deploy workflows (`deploy-staging.yml` and `deploy-fly.yml`) stage each pair on the Fly app only when both halves are set. Setting exactly one half of a pair fails the deploy with an `::error::` message, because the API refuses to start with half a pair. Leaving a pair unset is valid and keeps that provider unavailable.

## Fix an environment before the next deploy

The secrets reach the app on the next deploy. To fix an environment immediately, set them on the Fly app by hand, with real values in place of the placeholders. This restarts the app.

```
flyctl secrets set --app ros-desk-staging GOOGLE_CLIENT_ID=<id> GOOGLE_CLIENT_SECRET=<secret> GOOGLE_PANELS_CLIENT_ID=<id> GOOGLE_PANELS_CLIENT_SECRET=<secret>
flyctl secrets set --app ros-desk-production MICROSOFT_CLIENT_ID=<id> MICROSOFT_CLIENT_SECRET=<secret>
```

Afterwards open `/settings/connections` on the environment. Each configured provider should be offered, and Connect should reach the provider's consent screen.

The panels themselves also sit behind the `panels.*` flags, all off in production until announced. A configured provider shows only when its flag is on.

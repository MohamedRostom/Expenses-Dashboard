# Google and Microsoft credentials (spec 005, BUG-003)

Google sign-in, the Google calendar panel and the Microsoft panels each need their own OAuth client on each deployed environment. Missing Google panels or Microsoft credentials hide that provider on `/settings/connections`, and missing Google sign-in credentials make `/auth/google/*` answer 404 (`apps/api/src/app.ts:98`). A stale link to a hidden provider returns to that page with "Connecting this provider isn't available on this server yet." This runbook is the owner step: Rostom creates the clients and adds the repo secrets; nothing here has been executed by an agent.

Staging is `https://ros-desk-staging.fly.dev` and production is `https://ros-desk-production.fly.dev`. Sign-in uses one Google Cloud project for every environment (decided 2026-12-20, see below). The panels client needs a separate project for production: the consent screen, its publishing status and its lifetime user cap belong to the project, not to the client, and Google's policy asks for separate projects. Register each environment's own origin on the clients it uses.

## Google sign-in client

In the Google Cloud console, create an OAuth client of type Web application. Scopes are `openid email profile` only. Register the redirect URIs `https://ros-desk-staging.fly.dev/auth/google/callback` and `https://ros-desk-production.fly.dev/auth/google/callback`. These become `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

Decided 2026-12-20: production sign-in uses the staging project's sign-in client, so `PRODUCTION_GOOGLE_CLIENT_ID` and `PRODUCTION_GOOGLE_CLIENT_SECRET` hold the same values as the `STAGING_` pair. That is safe for sign-in alone, whose scopes have no user cap. It does not extend to the panels client: calendar and mail connections count towards the project's 100 people, so production panels still need their own project (or a verified one) before their flags go on. When production moves to Cloudflare, add that domain's `/auth/google/callback` to the same client before the DNS flip (`cutover.md` §2).

## Google panels client

Create a second Web application client, so the panels grant stays separate from sign-in. Enable the Google Calendar API in the same project. The scope is `https://www.googleapis.com/auth/calendar.readonly`. Register the redirect URIs `https://ros-desk-staging.fly.dev/connections/google/callback` and `https://ros-desk-production.fly.dev/connections/google/callback`. These become `GOOGLE_PANELS_CLIENT_ID` and `GOOGLE_PANELS_CLIENT_SECRET`.

The Gmail scope (`gmail.readonly`) stays behind the `panels.google_mail` flag and the CASA assessment, per ADR-0004, so do not request it on this client yet.

## Let testers in without listing their emails

In Testing mode only the addresses under Test users can connect a calendar or mailbox (100 at most), and each connection expires after seven days. Publishing the staging project removes both limits without Google's review. Testers see an "unverified app" warning and click through it.

1. On the Branding page fill in the app name, the support email, the homepage `https://ros-desk-staging.fly.dev/`, the privacy policy `https://ros-desk-staging.fly.dev/privacy`, the authorised domain `ros-desk-staging.fly.dev` and the developer contact. Leave the logo empty, because a logo needs brand verification. `fly.dev` itself is a shared domain that nobody can verify.
2. On the Audience page choose Publish app. Don't submit the app for verification; staging doesn't need it.

An unverified project can let in 100 people in total to calendar or mail, counted over its whole life, and Google doesn't reset the count. That is why staging and production must not share a project for calendar or mail. Google discourages this state for public apps, so production still goes through `panels-provider-verification.md`. Some Workspace accounts, and accounts with Advanced Protection, may still be blocked.

Sign-in alone asks only for `openid email profile`, which Google exempts from the test-user list and the seven-day expiry. The exemption is lost if the same app also asks for other scopes, so a tester who has to be listed just to sign in means sign-in and panels share a project that is still in Testing.

Sources: [Manage app audience](https://support.google.com/cloud/answer/15549945), [When is verification not needed](https://support.google.com/cloud/answer/13464323), [Brand verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification) (read 2026-12-20).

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

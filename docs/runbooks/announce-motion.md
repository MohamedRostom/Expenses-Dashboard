# Background motion: switching it off and on (`appearance.motion`)

Background motion is on for everyone. Rostom announced it on 2026-11-20, and migration 0014 turned `appearance.motion` on in every environment, so there is nothing left to announce. Use this page to switch it off, or back on after that. The panels' look doesn't depend on this flag (ADR-0008).

The app and the landing site switch separately: the app reads the flag while it runs, and the landing site is told when it is built.

## Switch it off

1. Point `DATABASE_URL` at the environment's database and run `pnpm flags set appearance.motion --global off`. The app and the signed-out pages follow within a minute (ADR-0010), without a deploy. The warm ground stays; saved choices are kept but not applied.
2. Run `gh variable set APPEARANCE_MOTION --body false`. Unset means on.
3. Rebuild the landing site: re-run the latest `deploy-staging` run on `main`, or push to `main`. Its `deploy-landing` job runs only while the repo variable `LANDING_ENABLED` is `true`.

## Switch it back on

1. Run `pnpm flags set appearance.motion --global on` against the same database.
2. Run `gh variable set APPEARANCE_MOTION --body true`, then rebuild the landing site as above.
3. Check that the landing page's `<html>` tag carries `data-motion="particles"` and that Lighthouse still gives performance 90 or more and accessibility 95 or more.

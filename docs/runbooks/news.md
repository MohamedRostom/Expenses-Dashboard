# News tab (the Guardian)

The News tab reads headlines from the Guardian's Open Platform (ADR-0013). The server makes one call for every topic when someone opens the tab and the stories are more than an hour old, and shares the result. A topic with fewer than ten stories in that answer gets a call of its own. That is about four calls per refresh, so about 100 a day if someone reads every hour, and about 216 at worst, against the key's 500. Those figures are for one running copy of the API, and preview, staging and production share the one key: three copies read every hour make about 300 a day, which fits; three at the worst case make 648, which doesn't, and the page then shows the limit note. Each open PR preview that is read is another copy. If the limit is ever hit, switch News off in preview and staging first; whether the Guardian's terms allow a second free key is unchecked. Each restart adds a refresh. Stories are kept in memory only and dropped after 20 hours.

## Turning it on

1. Store the developer key once as the repo secret `GUARDIAN_API_KEY` (`gh secret set GUARDIAN_API_KEY`, then paste it). Preview, staging and production share it. Each deploy copies it onto the app.
2. Deploy. Without the key the app runs as before: the `news` flag reads as off and `GET /news/stories` answers 503 `feature_unavailable`.
3. With `DATABASE_URL` pointing at the target environment, switch it on for yourself (`pnpm flags set news --user <email> on`), then for everyone (`pnpm flags set news --global on`). Other processes follow within a minute (ADR-0010). Previews turn every flag on by themselves.

To switch it off, run `pnpm flags set news --global off`. The nav item, the page and the Settings panel go; the topics people picked stay saved.

## What the two causes mean

- `source_unreachable`: the Guardian didn't answer, answered with an error, or refused the key. The log line says which. A refused key looks like an outage on the page, so check the log before waiting.
- `source_limit_reached`: a 429. The key allows 60 calls a minute and 500 a day.

In both cases the server tries again after 15 minutes, on the next read, or later when the Guardian asks for a longer wait (a day at most). If only a topic's own call fails, that topic keeps its earlier stories behind the new ones; they still go 20 hours after they were fetched. People see the earlier stories under a note, or an error panel with Retry when nothing is in memory. A restart clears the wait and the stories.

## Changing the key

Set the new value with `gh secret set GUARDIAN_API_KEY` and deploy. Deleting the secret doesn't remove a key already on an app; for that, run `fly secrets unset GUARDIAN_API_KEY -a <app>`.

## Before Desk earns money

The key is for non-commercial use only. Switch the tab off or get a licence first (ADR-0013).

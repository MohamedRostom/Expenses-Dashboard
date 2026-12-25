# News tab: design

Date: 2026-12-23. Status: approved by Rostom 2026-12-24. Branch: `feature/010-news-tab`.

## Why

Rostom wants something in Desk worth checking every day, and a sixth tab so the phone's bottom bar has three items on each side of Add. News fills both, provided it stays a short read.

## Goals

- A News tab that takes about a minute: the top three stories for each topic the person ticked, on one page that ends.
- Each person picks their topics with checkboxes in Settings.
- The bottom bar shows three items, Add, three items.
- No cost: the Guardian's free developer key.

## Not in this version

Images, article text inside Desk, search, saved or read stories, notifications, a news widget, other sources, news about the companies in Stocks, and news in Arabic.

**It has failed if** it becomes an endless feed, slows the other tabs, or makes Desk break the Guardian's terms.

## Constraints

From the Guardian's access page and terms, read 2026-12-23:

- 500 calls a day, 1 call a second, non-commercial use only.
- Content must be replaced or deleted within 24 hours.
- Keep the full headline, byline and copyright notice, link to the original article, and show the "Powered by The Guardian" logo on the page.

From Desk: anything added must run on Workers; tap targets are at least 44px; every panel has loading, empty and error states; CI never calls the real API.

## Approaches

| | Trade-off |
|---|---|
| **1. Fetch when someone reads, share the result (picked by Rostom)** | No calls when nobody reads, and it works while Fly sleeps. The first visitor after a quiet spell briefly sees older headlines or a loading state. |
| 2. Hourly job for every topic | Usually ready, but up to 192 calls a day with no readers, and it falls behind while the app sleeps. |
| 3. The browser calls the Guardian | Least code, but exposes the key, is blocked by our content security policy, and every visitor spends the shared 500 calls. |

Within option 1, stories are kept in process memory, never in the database. Rostom, 2026-12-23: no need to store old news. That also keeps them out of database backups, and needs no table, claim or purge job. An earlier draft stored them in Postgres because it assumed one call per topic; a live check showed that one call covers every topic in about half a second.

## What people see

### News tab (`/news`)

```
 News
 ┌─ Money ──────────────────────────┐
 │ Headline of the story          ↗ │
 │ Reporter Name · 2h               │
 │ ──────────────────────────────── │
 │ Second headline                ↗ │
 │ Reporter Name · 3h               │
 │ ──────────────────────────────── │
 │ Third headline                 ↗ │
 │ Reporter Name · 5h               │
 └──────────────────────────────────┘
 ┌─ Business ───────────────────────┐
 │ ...                              │
 └──────────────────────────────────┘
 Choose topics
 [Powered by The Guardian]  © Guardian News & Media
```

- One glass panel per ticked topic, in the fixed topic order. One column on a phone, two from 768px, three from 1280px.
- The headline is the link. It opens the Guardian in a new tab, and its accessible name says so. (Changed 2026-12-24: it now opens a popup with the summary and the link; and each topic shows one to ten stories; see `2026-12-24-news-popup-design.md`. The call figures here are out of date too; `docs/runbooks/news.md` has the current ones.) The byline is left out when the Guardian sends none.
- Text only, using existing components and tokens. No new colours.
- A story in two topics appears once, under the first.

| State | What shows |
|---|---|
| Loading | Skeleton panels, one per ticked topic |
| No topics ticked | "No topics chosen" and a link to the Settings panel |
| A topic has no stories | "No stories right now" in that panel |
| Source down or limit reached, stories in memory | Those stories and the existing cause banner copy |
| Source down, nothing in memory | An error panel with Retry |

### Settings

A "News topics" panel after Widgets (`#st-news`): eight labelled checkboxes. Each change saves at once; if saving fails, the box goes back and an error says so. The panel is hidden while the flag is off.

| Topic | Guardian section | Ticked at first |
|---|---|---|
| Money | `money` | yes |
| Business | `business` | yes |
| World | `world` | yes |
| UK | `uk-news` | no |
| Technology | `technology` | no |
| Sport | `sport` and `football` | no |
| Science | `science` | no |
| Culture | `culture` | no |

### Navigation

Order: Month, Year, Today, Add, News, Stocks, Settings.

- Add now always follows Year, which would give 2 + 4. It moves to the middle of whatever is shown, so it is 3 + 3 with everything on, and at most one item uneven when a flag hides a tab.
- Seven cells don't fit the 44px target at 320 to 360px with today's margins. Below 400px the bar runs almost edge to edge with no gaps. "Settings" is the longest label; if it doesn't fit at 320px, reduce the padding, never hide the label.
- The sidebar from 1024px gets News in the same order.

## How it works

- **API.** `GET /news/stories` (`/news` itself is the page) returns the signed-in person's topics with up to three stories each, plus `refreshing` and `cause`. Ticked topics are saved through the existing `PATCH /me` as `newsTopics`; the schema accepts only the eight topic ids. Both need a session, and the ownership matrix covers both.
- **One call for every topic.** `GET /search` with all nine sections joined by `|`, newest first, 200 results, bylines included. The server sorts them into topics and keeps the newest ten each. If a topic ends up with fewer than three, one extra call asks for that topic alone.
- **Freshness.** The result is shared by everyone and is stale after one hour. A stale result is returned at once and refreshed after the response with the existing `afterResponse`; the page then re-reads once after a few seconds, told by `refreshing`. A page left open reads again when it becomes visible, and drops its stories if that fails and they were read over 4 hours ago (added 2026-12-24 after review). With nothing in memory (a fresh start or a Fly wake-up) the first visitor waits for the call.
- **One fetch at a time.** Visitors arriving together share the same pending call. After a failure the server waits 15 minutes before trying again.
- **Daily use.** At most about 24 calls a day while the app stays up, plus one per wake-up and the few extra calls, against 500. A 429 is treated like any other failure.
- **Which three.** The newest. The Guardian's editors' picks came back empty for the two sections tried, so they are not used.
- **Deletion.** The result is dropped 20 hours after it was fetched by a timer that doesn't keep the process alive, and is never shown after that. A restart or sleep drops it too.
- **Data.** Migration 0024: `users.news_topics` (the three defaults) and the `news` flag, off by default. No story tables.
- **Safety.** Headlines and bylines are rendered as plain text. A story whose link isn't `https://www.theguardian.com/…` is dropped. The Guardian never receives anything about the person.
- **Connector.** `packages/connectors/src/guardian/`: real client, fake and fixtures, like `stocks/`, but with invented text in the real response shape: the Guardian allows 24 hours of storage and this repo is public, plus a mock in `infra/mocks`.
- **Configuration.** `GUARDIAN_API_KEY`, optional and server-side only. Without it the flag reads as off and `/news/stories` answers 503 `feature_unavailable`, as Stocks does. It goes in `.env.example` and the deploy workflows. One key is enough for every environment at this volume.

## Tests

Written first, in this order: section mapping and de-duplication (unit); fixtures for a normal answer, no byline, a bad link, 429 and 500 (contract); freshness, one fetch for simultaneous visitors, the wait after a failure, the 20-hour drop and ownership (API); then e2e `ci` for ticking topics, every state in the table, 3 + 3 at 320 and 360px with 44px targets, axe and reflow. Visual baselines gain the News tab and the Settings panel, and every phone screen's bar changes when the flag is on.

## Documents to update

ADR-0013 (the Guardian as news source, to be revisited before Desk earns money), `DESIGN.md` navigation (six items, Add in the middle), the privacy page's third-party list, the help page's "Things that need no account", `CLAUDE.md`, `CHANGELOG.md`, and a runbook for the key and the flag.

## What Rostom needs to do

1. Done 2026-12-23: a developer key. It is in the local `.env`; the deploys need it as a GitHub secret.
2. Answered by Rostom 2026-12-23: Desk counts as non-commercial, and old stories are not kept.
3. Look at it on a phone and a laptop, then switch on `news`.

## Checked with the real key (2026-12-23)

- All nine section ids work. Football is its own section, so Sport needs both.
- One 200-story call took 0.5 s and 129 KB, reached back three days, and had at least five stories for every topic.
- Bylines arrive as plain text; 2 of 200 were missing. No HTML in headlines, and every link starts with `https://www.theguardian.com/`.
- Limits reported: 60 calls a minute and 500 a day. The access page says one call a second.
- Some results are live blogs or interactives. They are kept, since they are links like the rest.

## Left to the builder

Icon, exact breakpoints and spacing.

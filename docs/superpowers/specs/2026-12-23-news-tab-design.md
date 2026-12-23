# News tab: design

Date: 2026-12-23. Status: waiting for Rostom's approval. Branch: `feature/010-news-tab`.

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

Within option 1, stories are stored in Postgres, not process memory. At one call a second, a cold start with eight topics would take about eight seconds, and every Fly wake-up would be a cold start.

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
- The headline is the link. It opens the Guardian in a new tab, and its accessible name says so. The byline is left out when the Guardian sends none.
- Text only, using existing components and tokens. No new colours.
- A story in two topics appears once, under the first.

| State | What shows |
|---|---|
| Loading | Skeleton panels, one per ticked topic |
| No topics ticked | "No topics chosen" and a link to the Settings panel |
| A topic has no stories | "No stories right now" in that panel |
| Source down or daily limit reached, stories stored | The stored stories and the existing cause banner copy |
| Source down, nothing stored | An error panel with Retry |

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

- **API.** `GET /news` returns the signed-in person's topics with up to three stories each, plus `refreshing` and `cause`. `PUT /me/news-topics` replaces the ticked list; the schema accepts only the eight topic ids. Both need a session, and the ownership matrix covers both.
- **Freshness.** A topic is stale one hour after its last fetch. Stale topics are returned at once and refreshed after the response with the existing `afterResponse`. Topics with nothing stored are fetched before the response, one call a second. If `refreshing` is true, the page re-reads once after ten seconds.
- **One fetch per topic.** The server claims a topic in the database before fetching, so visitors arriving together cause one call. A failed topic isn't tried again for 15 minutes. The one-call-a-second spacing must hold across requests, not just within one.
- **Daily limit.** Desk stops at 450 calls a day, counted in the existing `widget_source_usage` table under the source `guardian`.
- **Which three.** The Guardian's editors' picks for the section, filled up with its newest stories. Up to ten per topic are stored, so removing duplicates still leaves three.
- **Deletion.** Stories older than 20 hours are never shown, and an hourly `news.purge` job deletes them. The four-hour margin is for a sleeping app: the hourly GitHub safety net wakes it, but can run late.
- **Data.** Migration 0024: `users.news_topics` (the three defaults), `news_topics` (last fetch, last attempt), `news_stories`, and the `news` flag, off by default.
- **Safety.** Headlines and bylines are rendered as plain text. A story whose link isn't `https://www.theguardian.com/…` is dropped. The Guardian never receives anything about the person.
- **Connector.** `packages/connectors/src/guardian/`: real client, fake and recorded fixtures, like `stocks/`, plus a mock in `infra/mocks`.
- **Configuration.** `GUARDIAN_API_KEY`, optional. Without it the flag reads as off and `/news` answers 404, as Stocks does. It goes in `.env.example` and the deploy workflows, one key per environment.

## Tests

Written first, in this order: section mapping and de-duplication (unit); fixtures for a normal answer, no byline, a bad link, 429 and 500 (contract); freshness, one fetch for simultaneous visitors, spacing, daily limit, purge and ownership (API); then e2e `ci` for ticking topics, every state in the table, 3 + 3 at 320 and 360px with 44px targets, axe and reflow. Visual baselines gain the News tab and the Settings panel, and every phone screen's bar changes when the flag is on.

## Documents to update

ADR-0013 (the Guardian as news source, to be revisited before Desk earns money), `DESIGN.md` navigation (six items, Add in the middle), the privacy page's third-party list, the help page's "Things that need no account", `CLAUDE.md`, `CHANGELOG.md`, and a runbook for the key and the flag.

## What Rostom needs to do

1. Register a developer key at open-platform.theguardian.com, one per environment.
2. Ask the Guardian two things: does a free public app count as non-commercial, and is it a problem that Neon's database backups can hold a deleted story for up to 30 days? If backups are a problem, stories move to process memory and cold starts get slower.
3. Look at it on a phone and a laptop, then switch on `news`.

Building and testing don't wait for 1 or 2. Switching the flag on does.

## To check with a real key

The section ids, the editors' picks option, and whether bylines arrive as plain text. They come from general knowledge of the API; the public test key was refused on 2026-12-23. Record the fixtures from real answers before the flag goes on.

## Left to the builder

Icon, exact breakpoints and spacing, table details, and how the call spacing is enforced across requests.

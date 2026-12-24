# News: story popup and stories per topic

Date: 2026-12-24. Status: approved by Rostom 2026-12-24. Branch: `feature/010-news-tab` (PR #67). Extends `2026-12-23-news-tab-design.md`.

## Why

Rostom wants to read a summary of a story in a popup, and to choose how many stories each topic shows, up to 10. Assumed, not stated: the popup helps decide whether a story is worth opening before leaving Desk.

## Goals

- Tapping a headline opens a popup with the Guardian's own summary and a button to the article.
- Each person can show 1 to 10 stories per topic.
- No new key, service or cost.

**Not included:** AI summaries, a summary per topic, full articles or images in Desk, a different number for each topic.

**It has failed if** the popup makes people wait, or a summary is shortened or reworded.

## Approaches

| | Trade-off |
|---|---|
| **A. The headline opens the popup (picked by Rostom)** | One large target and a clean list; the article is two taps away. |
| B. A separate Summary button | The article stays one tap away, but there are two targets per story, up to 80 extra buttons. |
| C. Expand the summary in the list | Not a popup, and a 10-story list jumps around. |

## What people see

```
┌──────────────────────────────────┐
│ Headline of the story          ✕ │
│ Money · Reporter Name · 2h       │
│                                  │
│ The Guardian's summary.          │
│                                  │
│ [ Read on the Guardian ↗ ]       │
│ [Powered by The Guardian]  © ... │
└──────────────────────────────────┘
```

- It uses the existing `Dialog`, which gains a close button and this placement: a bottom sheet on a phone, centred from 1024px. Escape, the close button and a tap outside close it, and focus returns to the headline.
- The headline becomes a button and loses its ↗ arrow, which moves to "Read on the Guardian". That link opens a new tab and its accessible name says so.
- A story without a summary shows "No summary for this story." and the link.
- A background re-read leaves an open popup alone. If the page drops its old stories, the popup closes.
- Settings, News topics: a "Stories per topic" select, 1 to 10, under the checkboxes. It saves at once, applies to every topic and starts at 3. If saving fails, it goes back and says so.
- A topic with fewer stories than the number shows what it has.

## How it works

- **Summary.** Add `trailText` to `show-fields` in the existing call. Tags are removed and the text is shown in full as plain text. `summary` (text or null) joins `NewsItem` and `NewsStory`, so the popup needs no request.
- **Number.** Migration 0025 adds `users.news_per_topic` (default 3, checked 1 to 10), saved through `PATCH /me` as `newsPerTopic`. `NewsResponse` allows 10 stories per topic.
- **Enough stories.** The server already keeps ten per topic but only tops up below three. It now tops up below ten, whatever number people chose, because everyone shares the result.
- **Daily calls.** About four per refresh, so about 100 a day if someone reads every hour. The worst case, every topic topped up, is about 216 against the limit of 500.
- **First visitor.** After a restart they also wait for those extra calls, about 50 ms each in a live check on 2026-12-24 (an earlier draft guessed 1.5 s in all).
- **Unchanged.** The `news` flag, memory only, the 20-hour drop, and invented fixtures.

## Checked with the real key (2026-12-24)

All 200 stories had `trailText`: median 116 characters, longest 205, 4 with HTML tags. `standfirst` was missing on 3 and nearly always HTML, so it isn't used. The 200 included 6 Money, 6 Science and 3 Culture stories.

Not checked: whether the Guardian's terms say anything specific about showing `trailText`. Their site couldn't be opened from the tools here.

## Tests

Written first: tags removed and a missing summary (contract); top-up below ten, and one person's number not affecting another's (API); 0, 11 and 2.5 rejected (API); then e2e `ci` for opening, closing, focus return, the article link, ten stories, axe and reflow at 320px. Visual baselines: News changes, the topics panel changes, and the popup is new.

## Documents to update

ADR-0013, `DESIGN.md` (News tab), `CHANGELOG.md`, `CLAUDE.md`, the news runbook's call count, `openapi.json`, and a note in the first design that the headline no longer links out.

## Calls Rostom approved

- One number for every topic, saved per person.
- Built on the News tab branch, so PR #67 carries both (Rostom, 2026-12-24; a separate branch was proposed).
- Showing the Guardian logo and copyright in the popup too, since it shows their text.

## What Rostom needs to do

Look for any limit on showing `trailText` in the Guardian's open platform terms before the flag goes on for everyone.

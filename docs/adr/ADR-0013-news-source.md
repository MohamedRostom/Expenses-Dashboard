# ADR-0013: The Guardian as the news source, kept in memory only

**Status:** Accepted 2026-12-23.
**Date:** 2026-12-23
**Deciders:** Rostom (owner).
**Relates to:** ADR-0002 (providers), ADR-0005 (weather source, same shape), ADR-0010 (in-process cache), ADR-0012 (stock data source), `docs/superpowers/specs/2026-12-23-news-tab-design.md`

## Context

The News tab shows each person the newest stories for the topics they ticked, one to ten per topic (three to start). Principle V makes the choice of provider the owner's decision, and Principle II requires plain `fetch` on both Fly.io and Cloudflare Workers. It must cost nothing.

## Decision

Use the Guardian's Open Platform (`GET /search` on `https://content.guardianapis.com`) on its free developer key, which allows 500 calls a day for non-commercial use. Rostom confirmed on 2026-12-23 that Desk counts as non-commercial. GDELT, Marketaux, GNews, NewsData.io and NewsAPI.org were considered and not chosen.

One call covers every topic, and everyone shares its result. The server makes it when someone reads the tab and the stories are more than an hour old, so nobody reading means no calls. After a failure it waits 15 minutes, or as long as the Guardian asks, up to a day. A topic that comes back with fewer than ten stories is topped up with its own call, which makes about four calls in all per refresh: about 100 a day if someone reads every hour, and about 216 at worst, when every topic is topped up. Those figures are for one running copy of the API, and preview, staging and production share one key and its 500: three copies read every hour make about 300, which fits; three at the worst case make 648, which doesn't, and the page then shows the limit note. Each open PR preview that is read is another copy. If the limit is ever hit, switch News off in preview and staging first; whether the Guardian's terms allow a second free key is unchecked. Each restart adds a refresh.

The stories live in process memory and nowhere else: not in the database, a log, a backup or a committed file. They are dropped 20 hours after they were fetched, inside the 24 hours the Guardian allows. That also holds for stories a topic keeps when its own call fails. The fixtures in this public repository are invented text in the real response's shape.

Each story also carries the Guardian's own summary (`trailText`), tags removed and otherwise unchanged, shown in a popup when its headline is tapped. Rostom confirmed on 2026-12-24 that the Guardian's terms allow showing `trailText`.

The Guardian's terms also shape the page: the full headline and byline, a link to the original article, the copyright notice, and their "Powered by The Guardian" image unaltered and linked to their site. The image shows only beside their stories, in the list and in the popup.

## Consequences

- The Guardian receives nothing about the person reading. The topics they pick stay in Desk's database.
- Each API process keeps its own copy, so more machines mean more calls. At today's one machine per environment, one key serves every environment in normal use, though not at the worst case above.
- After a restart or a sleep, the first reader waits for a call of about half a second, plus the top-ups at about 50 ms each.
- News is in English and from one publisher.

## Revisit when

Desk earns money in any way: the free key is for non-commercial use only, so the tab must be switched off or licensed first. Also when the Guardian changes its terms, or when the call count nears 500 a day.

## Amendment 2026-12-30: the Top headlines widget

The widget reads the same stories as the News tab, from `GET /news/stories`, and is on for everyone, so the hourly reads become more likely. The ceiling is unchanged: each running copy of the API still calls the Guardian at most as often as before, however many people read. The browser keeps the stories in the page only, never in a widget answer (which the installed app stores) or any other storage, and drops them after four hours without a successful read.

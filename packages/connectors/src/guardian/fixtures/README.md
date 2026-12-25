# Guardian fixtures

Same `{request, response}` envelope as the stocks fixtures. The shape was checked against a real `/search` answer on 2026-12-23; every headline, byline and link is invented. Never commit a recorded answer: the Guardian allows its content to be stored for 24 hours and this repo is public.

- `search.json`: ten stories in each of the nine sections, newest first, each with a `trailText` (the summary) except the second Money story. The first Culture headline is 180 characters or so and the second holds one very long word, so layouts can be tested against both.
- `search-odd-items.json`: one good item (its `trailText` holds tags and a bare `<`), one without `fields`, and four that must be dropped (no title, a bad date, another host, plain http).

# News Popup and Stories per Topic Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tapping a News headline opens a popup with the Guardian's summary, and each person chooses 1 to 10 stories per topic.

**Architecture:** The summary (`trailText`) comes in the existing shared Guardian call and travels with each story, so the popup makes no request. The number is a column on `users`, saved through `PATCH /me` and applied when the shared stories are read. The popup is the existing `Dialog` with one new placement and an optional close button.

**Tech Stack:** TypeScript, Vue 3, Hono, Drizzle/Postgres, zod, Vitest, Playwright. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-24-news-popup-design.md`

## Global Constraints

- Branch `feature/010-news-tab`. Commit locally with Conventional Commits and no Claude attribution. Never push. Never stage `.gitignore`, `.env` or `docs/OWNER-TASKS.md`.
- The pre-commit hook typechecks the whole repo, so every commit must typecheck everywhere.
- 1 to 10 stories per topic, default 3, one number for all topics.
- The summary is shown in full as plain text, never shortened, reworded or stored outside process memory. Fixtures are invented text.
- Flag `news` stays off by default. The 1-hour stale, 15-minute retry and 20-hour drop rules don't change.
- Existing `Dialog` placements must look exactly as they do now.
- Tap targets at least 44px, values from `packages/ui/src/tokens.css`, no new colours. Everything passes `pnpm worker:build`.
- Tasks 3 and 4 follow CLAUDE.md's "Design tools on UI work"; `DESIGN.md` wins over any tool.

## Review Focus

1. The popup is open when a re-read drops its story: the popup stays, and closing it puts focus on the page rather than losing it. Task 4.
2. The stories expire while the popup is open: it closes, and doesn't reopen by itself when stories return. Task 4.
3. Someone reads while a refresh is still topping up quiet topics: they get the old full list, not a short one. Task 2.
4. A 60-character unbroken word in the popup at 320px: it wraps, with no sideways scroll. Tasks 4 and 5.
5. A summary with tags, or a bare `<` in its text: tags go, the text stays. Task 1.

---

### Task 1: The summary, from the Guardian to the API answer

**Files:**
- Modify: `packages/core/src/news/index.ts`, `packages/contracts/src/news.ts`, `packages/contracts/openapi.json` (generated), `packages/connectors/src/guardian/client.ts`, `packages/connectors/src/guardian/fixtures/{search.json,search-odd-items.json,README.md}`, `infra/mocks/src/guardian.ts`, `apps/api/src/services/news.ts`
- Test: `packages/connectors/src/guardian/client.test.ts`, `infra/mocks/src/guardian.test.ts`, `apps/api/test/news.test.ts`, plus the story builders in `packages/core/src/news/news.test.ts` and `apps/web/src/views/NewsView.test.ts`

**Interfaces, produces:** `NewsItem.summary: string | null` (core) and `NewsStory.summary: z.string().nullable()` (contracts).

- [ ] **Step 1: Extend the fixtures with invented text**

`search.json`: ten stories in each of the nine sections (90 items, `total` 90). Keep the existing 36 as they are and add the rest dated earlier than all of them, so the order and the long Culture headlines stay. Every item gets `fields.trailText`, except the second Money story. The first Money story's is `Banks are competing for deposits again, but the best rates come with conditions.` In `search-odd-items.json`, `odd-good` gets `<strong>Live:</strong> CO<sub>2</sub> levels fall<br>for a year, if x < 5`. The README says ten per section and mentions `trailText`.

- [ ] **Step 2: Write the failing tests**

```ts
// client.test.ts: the URL test now expects
'https://content.guardianapis.com/search?section=sport%7Cfootball&order-by=newest&show-fields=byline,trailText&page-size=200'
// "maps the fixture": 90 items, and items[0] also has
summary: 'Banks are competing for deposits again, but the best rates come with conditions.',
// new
it('strips tags from the summary, keeps other text, and gives null when there is none', async () => {
  const items = await json(odd.response.body).client.latest(['world'], 200);
  expect(items.map((i) => i.summary)).toEqual([
    'Live: CO2 levels fall for a year, if x < 5',
    null,
  ]);
});
// GuardianFake: at least ten stories per section
```

`trailText` that is empty after stripping also gives null (add `['<strong></strong>', null]` as a direct `mapResults` case). In `apps/api/test/news.test.ts`, the first test's story gains the same `summary`. The mock test already compares every field with the fake.

- [ ] **Step 3: Run them and see them fail**

Run: `pnpm --filter @desk/connectors test guardian`
Expected: FAIL on the URL, the count and `summary`.

- [ ] **Step 4: Implement**

In `client.ts` add `toSummary(raw: unknown): string | null`: replace `<br>`, `<p>` and `<li>` tags (opening or closing) with a space, remove other tags with `/<\/?[a-z][^>]*>/gi`, collapse whitespace, trim, and return null when empty. The mock sends `fields` with whichever of `byline` and `trailText` is not null. The service adds `summary` to the fields it copies. Regenerate with `pnpm --filter @desk/contracts generate:openapi`.

- [ ] **Step 5: Run the tests**

Run together: `pnpm --filter @desk/connectors test guardian`, `pnpm --filter @desk/core test news`, `pnpm --filter @desk/web test NewsView`, `pnpm --filter @desk/api test news`, the mocks package's guardian test, and `pnpm typecheck`.
Expected: PASS. The API tests' call counts are unchanged.

- [ ] **Step 6: Commit** `feat(news): each story carries the Guardian's summary`

---

### Task 2: The number per topic, in the database and API

**Files:**
- Create: `packages/db/migrations/0025_news_per_topic.sql`
- Modify: `packages/db/migrations/meta/_journal.json`, `packages/db/src/schema.ts`, `packages/contracts/src/{news,auth,me,index}.ts`, `packages/contracts/openapi.json` (generated), `apps/api/src/routes/{me,auth,news}.ts`, `apps/api/src/services/news.ts`, `apps/web/src/stores/session.ts`
- Test: `apps/api/test/{me,news,ownership}.test.ts`; user fixtures in `apps/api/test/middleware/session.test.ts` and `packages/contracts/src/accent.test.ts`

**Interfaces, produces:**

```ts
// contracts/news.ts, exported from the index
export const DEFAULT_NEWS_PER_TOPIC = 3;
export const MAX_NEWS_PER_TOPIC = 10;
// UserResponse.newsPerTopic and optional PatchMeRequest.newsPerTopic: z.number().int().min(1).max(MAX_NEWS_PER_TOPIC)
// NewsResponse: stories max(MAX_NEWS_PER_TOPIC)
// services/news.ts
read(chosen: readonly NewsTopicId[], perTopic: number): Promise<{ body: NewsResponseT; refresh: (() => Promise<void>) | null }>;
// web session store: newsPerTopic?: number
```

- [ ] **Step 1: Write the failing tests**

```ts
// me.test.ts, in 'news topics'
it('starts at three stories per topic and saves 1 and 10', ...)      // GET 3; PATCH 1 -> 200, 1; PATCH 10 -> 200, 10
it.each([0, 11, 2.5, '5'])('rejects %s stories per topic', ...)       // 400, and GET still 3
it('saving the number leaves the topics alone', ...)                  // newsTopics unchanged after PATCH { newsPerTopic: 5 }
// news.test.ts, service: visit() passes 3; add a way to pass another number
it('returns as many as asked, and the same stories serve another number without a call', async () => {
  const { source, service } = setup();
  expect(ids((await service.read(['money'], 10)).body)).toEqual([['money', 10]]);
  expect(ids((await service.read(['money'], 1)).body)).toEqual([['money', 1]]);
  expect(source.calls).toHaveLength(1);
});
it('tops up a topic that holds fewer than ten', ...)                  // shared call gives 9 Culture stories; asking for 10 returns 10; calls.slice(1) is [{ sections: ['culture'], limit: 10 }]
it('a reader during a refresh gets the old full list until the top-ups finish', ...)
// Hold the top-up promise open on a stale refresh; read(['culture'], 10) still returns the 10 old stories
// with refreshing true; after it settles, the new ones.
// ownership.test.ts, in the /news/stories test
// A saves newsPerTopic 1, B saves 10: A's topic has 1 story, B's have 10 each, and B's GET /me says 10.
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm --filter @desk/api test me news ownership`
Expected: FAIL; `newsPerTopic` is missing.

- [ ] **Step 3: Implement**

Migration, in 0019's style, plus the matching `smallint` column and `check` in `schema.ts` and a journal entry `idx` 25, `when` 1793500000000:

```sql
ALTER TABLE "users" ADD COLUMN "news_per_topic" smallint DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_news_per_topic_check" CHECK ("news_per_topic" BETWEEN 1 AND 10);
```

Add `newsPerTopic` to both user serialisers (`routes/me.ts`, `routes/auth.ts`) and the `PATCH` handler; the news route passes `user.newsPerTopic`. In the service, drop `PER_TOPIC`, top up below `MAX_NEWS_PER_TOPIC`, and assign `held` and start the drop timer only after the top-ups. `fetchedAt` stays the time the main call answered. A failed top-up still keeps what the main call returned. Regenerate `openapi.json`.

- [ ] **Step 4: Run the tests**

Run together: `pnpm --filter @desk/api test me news ownership session`, `pnpm --filter @desk/contracts test`, `pnpm typecheck`, `pnpm worker:build`.
Expected: PASS.

- [ ] **Step 5: Commit** `feat(news): one to ten stories per topic, saved per person`

---

### Task 3: "Stories per topic" in Settings

**Files:** Modify `apps/web/src/components/NewsTopics.vue`. Test: `apps/web/src/components/NewsTopics.test.ts`.

**Interfaces, consumes:** `DEFAULT_NEWS_PER_TOPIC`, `MAX_NEWS_PER_TOPIC`, `session.user.newsPerTopic`, `Select` from `@desk/ui` (its values are strings).

- [ ] **Step 1: Write the failing tests**

```ts
it('offers 1 to 10 stories per topic, starting from the account', ...) // label 'Stories per topic', options '1'..'10', value '3'
it('saves the number with the topics, as a number', ...)              // body { newsTopics: [...START], newsPerTopic: 7 }; the session gets 7, theme untouched
it('a tick and a number changed quickly are both in the last save', ...)
it('a failed save puts the number back and says so', ...)              // value '3'; alert "Couldn't save your news settings. Try again."
```

The existing failure test expects the new copy too.

- [ ] **Step 2: Run** `pnpm --filter @desk/web test NewsTopics`. Expected: FAIL, no select.
- [ ] **Step 3: Implement** a `Select` under the fieldset, at most 12rem wide. It uses the existing `save()` loop: every request carries both values, and a failure restores both.
- [ ] **Step 4: Run it again.** Expected: PASS. Then run the design tools on the panel at 360 and 1280.
- [ ] **Step 5: Commit** `feat(web): choose how many stories each topic shows`

---

### Task 4: The popup

**Files:**
- Create: `apps/web/src/components/GuardianCredit.vue` (the linked logo pair and copyright line, moved from `NewsView.vue` with their styles)
- Modify: `packages/ui/src/components/Dialog.vue`, `packages/ui/src/components/Dialog.story.ts`, `apps/web/src/views/NewsView.vue`
- Test: `packages/ui/src/components/Dialog.test.ts`, `apps/web/src/views/NewsView.test.ts`

**Interfaces, produces:** `Dialog` gains `placement: 'popup'` (the `bottom` look below 1024px, the `center` look from 1024px, in CSS only) and `closable?: boolean`, a 44px button named "Close" beside the title.

- [ ] **Step 1: Write the failing tests**

```ts
// Dialog.test.ts
it('closable: a Close button emits close and takes the first focus', ...)
it('has no Close button unless asked', ...)
// NewsView.test.ts: headlines are now buttons, so `ol a` assertions become `ol button`
it('a headline opens a popup with its topic, byline, age, summary and article link', ...)
// dialog named 'Sales rise'; text has 'Business', 'Alex Example', '2h' and the summary;
// link 'Read on the Guardian (opens in a new tab)' has the story's href, target _blank, rel 'noopener noreferrer';
// the logo and '© Guardian News & Media Limited' are inside; getNews was called once
it('says "No summary for this story." when there is none', ...)
it('shows a summary containing <b> as text', ...)
it('leaves the byline out of the popup when it is null', ...)
it('a re-read that drops the story leaves the popup open, and closing it focuses main', ...)
it('closing returns focus to the headline', ...)
it('closes when the stories expire, and stays closed when they come back', ...)
```

- [ ] **Step 2: Run** `pnpm --filter @desk/ui test Dialog` and `pnpm --filter @desk/web test NewsView`. Expected: FAIL.

- [ ] **Step 3: Implement**

- `Dialog`: the two props above, and `overflow-wrap: anywhere` on the title.
- `NewsView`: keep the selected story object and its topic in one ref, not an index. Clear it whenever `error` becomes set. The dialog sits outside the `v-if` chain. `main` gets `tabindex="-1"` and takes focus on close only when the headline that opened the popup is gone.
- The headline is a `<button type="button">` with `aria-haspopup="dialog"`, today's text styles, left-aligned, without the arrow.
- Popup body: at most 28rem wide with its own bottom padding, in the spec's order. "Read on the Guardian" is an `<a>` with the accent pill look and the arrow.

- [ ] **Step 4: Run both suites again**, plus `pnpm lint` and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Design tools** on `/news` with the popup open and closed at 360 and 1280, light and dark, then `impeccable-finish-reviewer`. Fix or justify each finding.
- [ ] **Step 6: Commit** `feat(web): a headline opens its summary in a popup`, with the "Design tools" section.

---

### Task 5: End-to-end tests, visual entries and documents

**Files:** Modify `tests/e2e/tests/news.spec.ts`, `tests/e2e/tests/visual.spec.ts`, `docs/adr/ADR-0013-news-source.md`, `DESIGN.md` (News tab), `CHANGELOG.md` (the existing unreleased News line), `CLAUDE.md` (News state), `docs/runbooks/news.md` (daily calls), `docs/superpowers/specs/2026-12-23-news-tab-design.md` (a note that the headline now opens a popup).

- [ ] **Step 1: Write the e2e tests**

```ts
test('a headline opens its summary; Escape, Close and a tap outside close it', ...)
// focus is back on the headline each time; the article link has a theguardian.com href (never followed)
test('ten stories per topic, chosen in Settings, survive a reload', ...)  // 10 list items in every panel
// 'long headlines wrap at 320': links become buttons, 'main button' joins the overflow check, and with
// each long Culture story's popup open the dialog's scrollWidth is not over its clientWidth
// axe, both schemes: also with the popup open
```

- [ ] **Step 2: Visual entries.** `newsStory()` in the `NEWS` mock gets a `summary`. Add a `news-popup` screen on `/news` with `panels: ['[role="dialog"]']`, whose `afterLoad` opens the long Money headline.
- [ ] **Step 3: Run on the compose stack** `pnpm test:e2e --project=ci news.spec.ts reflow.spec.ts --workers=2`. Expected: PASS.
- [ ] **Step 4: Update the documents.** ADR-0013 records that the summary is shown too, that the terms on `trailText` are unchecked, and about 100 calls a day (216 at worst).
- [ ] **Step 5: Full local checks**, in parallel where the machine allows: `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, `pnpm test:api`, `pnpm worker:build`, and no diff after `generate:openapi`. Expected: all pass, coverage at least 85 %.
- [ ] **Step 6: Commit** `test(news): popup and ten stories end to end, and the docs`

## Then stop

Report the results and ask Rostom whether to push. Pushing updates PR #67, whose `visual` job will fail until the News, News topics and popup baselines are re-recorded with the update-snapshots workflow. Before the flag goes on for everyone, Rostom checks the Guardian's terms for limits on `trailText`.

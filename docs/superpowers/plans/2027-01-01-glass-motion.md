# Glass reflections and motion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Panels catch the light, and a figure, bar, widget or entry moves once when it changes and never otherwise.

**Architecture:** Still light is CSS in `surface.css` and `tokens.css`. Every movement goes through one helper, `play()`, which runs the Web Animations API with a duration token and does nothing when that token is 0 (reduced motion) or the API is missing. A Vue directive, `v-arrive`, decides when a figure has changed. It all rests on Month keeping its old figures on screen while it reloads.

**Tech Stack:** Vue 3, CSS, Web Animations API, Vitest (jsdom), Playwright.

**Spec:** `docs/superpowers/specs/2027-01-01-glass-motion-design.md`. Playable reference: https://claude.ai/artifact/WfSaYDCu82foX1fDMYYV9r

## Global Constraints

- CSS and Vue only: no new dependency, migration or flag. One request is added, the reload after a delete (see Changes to the spec).
- Only `transform`, `translate` and `opacity` animate; the hover shadow is the one exception.
- Durations are tokens: `--motion-fast` 120 ms, `--motion-base` 200 ms, `--motion-slow` 280 ms, `--motion-stagger` 40 ms. Nothing new loops.
- Under reduced motion values swap at once, nothing sweeps, and the still light stays.
- Never animate on first render, for an equal value, on a month change (bars excepted), on sort, filter or "View all".
- Resting text stays at 4.5:1 and bars at 3:1 for every theme, preset and tint.
- Commits are conventional and local only, with no Claude attribution. Do not push. Never stage `.gitignore` (Rostom's edit).
- UI work carries a "Design tools" section in the final commit (CLAUDE.md).

## Changes to the spec, for Rostom to confirm

1. **The sweep passes under AA for an instant.** At the approved strength the band's centre takes text on the dark filled tile from 5.0:1 to 2.7:1, and muted text on dark glass to 3.9:1, for a fraction of its 280 ms. Resting states pass. The approved strength is kept and recorded in `DESIGN.md` as an exception. The alternative is a much fainter band on the filled tile.
2. **The dark sheen is fainter than in the example.** At the example's 10 % white, red text falls to 4.0:1 over a white ground tint. 6 % is the most that passes; the plan starts at 5 %.
3. **Deleting an expense reloads the month.** Today the totals stay wrong after a delete until something else reloads them (`MonthView.vue` `onDelete`), so they could not turn over.
4. **A deleted entry disappears at once** and the others close the gap. A table row cannot leave the flow to fade without breaking the columns.
5. **The spend-pace track does not glide on a month change.** It always shows the current month, so it never changes then. Its figures still turn over when they change.
6. **The text changes at the start of the flip**, not halfway as in the example, so a test or screen reader never reads the old value.

## Review Focus

- Next then Previous before the first load finishes: the figures end unmuted on the right month. (Task 1)
- A month change that fails while an offline expense is queued: the old month's figures are gone, and the queue still shows. (Task 1)
- Adding an expense while another month is loading: no flip across months. (Task 3)
- Removing a widget by keyboard while the previous one is still leaving: focus lands on a widget that stays. (Task 5)
- Two figures in one widget change together: one sweep, not two. (Task 3)

## File structure

| File | Responsibility |
|---|---|
| `packages/ui/src/motion/play.ts` (new) | `play()`: one animation from a token |
| `packages/ui/src/motion/arrive.ts` (new) | `vArrive`: notice a changed figure, flip it, sweep its host |
| `packages/ui/src/motion/settle.ts` (new) | `settle()`: the once-per-load entrance |
| `packages/ui/src/surface.css`, `tokens.css` | Sheen, edge, sweep layer, lift |
| `packages/ui/src/glassyColours.ts` | `SHEEN`, so contrast maths matches the CSS |
| `packages/ui/src/components/{Tile,PanelFrame}.vue`, `charts/CategoryBars.vue` | Use the above |
| `apps/web/src/stores/expenses.ts`, `views/MonthView.vue` | Keep old figures; entry motion |
| `apps/web/src/components/widgets/*` | Frame sweep and lift, list motion, main figures |

---

### Task 1: Month keeps its old figures while it reloads

**Files:**
- Modify: `apps/web/src/stores/expenses.ts` (`loadMonth` catch), `apps/web/src/views/MonthView.vue` (script: `isThisMonth`, `greetingMonth`, `dailyAverage`, `onDelete`; template from the `<Skeleton>` down)
- Test: `apps/web/src/stores/expenses.test.ts` , `apps/web/src/views/MonthView.test.ts`

**Interfaces:**
- Produces, in `MonthView.vue`: `shownMonth: ComputedRef<string>` = `store.summary?.month ?? store.currentMonth`; `stale: ComputedRef<boolean>` = `store.loading && !!store.summary && store.summary.month !== store.currentMonth`. The figures sit in one `<div class="desk-month-view-figures">` carrying `:inert="stale"`, `:aria-busy="store.loading"` and `:data-stale="stale || undefined"`. The greeting, `WidgetStrip` and dialogs stay outside it.

- [ ] **Step 1: Write the failing tests.** In the store:

```ts
it('a failed load of another month drops the old month', async () => {
  await store.loadMonth('2026-10'); // resolves
  api.mockRejectedValueOnce(new Error('down'));
  await store.loadMonth('2026-11');
  expect(store.summary).toBeNull();
  expect(store.expenses).toEqual([]);
});
it('a failed reload of the same month keeps it', async () => {
  await store.loadMonth('2026-10');
  api.mockRejectedValueOnce(new Error('down'));
  await store.loadMonth();
  expect(store.summary?.month).toBe('2026-10');
});
```

In the view, with `apiFetch` held on a promise the test resolves and the mock's `summary.month` read from the requested URL:

```ts
it('same-month reload: figures stay, busy, not inert, no skeleton');
//   expect(el.querySelector('.desk-skeleton')).toBeNull();
//   expect(figures.getAttribute('aria-busy')).toBe('true');
//   expect(figures.hasAttribute('inert')).toBe(false);
it('another month: old figures stay, stale and inert, with the OLD month in the greeting and daily average');
//   expect(figures.dataset.stale).toBe('true'); expect(figures.hasAttribute('inert')).toBe(true);
//   switcher label reads the new month, the greeting still the old one
it('next then previous before either answers ends unmuted on the month asked for last');
it('a failed month change with a queued expense shows the queue and none of the old figures');
//   expect(el.querySelector('[data-testid="pending-row"]')).not.toBeNull();
//   expect(el.querySelector('[data-testid="tile-amount"]')).toBeNull();
it('deleting an expense reloads the month once, also for a bulk delete');
it('the first load still shows the skeleton');
```

- [ ] **Step 2: Run and see them fail.** `pnpm --filter @desk/web test -- MonthView expenses`
- [ ] **Step 3: Implement.** In the catch of `loadMonth`, after the sequence check: when `this.summary?.month !== this.currentMonth`, set `summary = null` and `expenses = []`. In the view, the skeleton condition becomes `(store.loading && !store.summary) || !settled`. `isThisMonth`, `greetingMonth` and `dailyAverage` read `shownMonth`; `monthLabel`, `shiftMonth` and `loadTrend` keep `currentMonth`. `onDelete` calls `void store.loadMonth()` once after any success.
- [ ] **Step 4: Mute without breaking the blur.** `opacity` on a wrapper switches off `backdrop-filter` inside it, so fade each surface: `.desk-month-view-figures[data-stale] :deep(.surface) { opacity: 0.55; }`, with no transition.
- [ ] **Step 5: Run the web suite, then the offline e2e, unchanged.** `pnpm --filter @desk/web test` and `pnpm test:e2e --project=ci offline` both pass.
- [ ] **Step 6: Commit** `feat(web): month keeps its figures while it reloads`

---

### Task 2: Still light, with its contrast proved

**Files:**
- Modify: `packages/ui/src/tokens.css` (all three theme blocks), `packages/ui/src/surface.css`, `packages/ui/src/glassyColours.ts`, `packages/ui/src/components/Tile.vue` (box-shadows)
- Test: `packages/ui/src/{tokens,surface,contrast,glassyColours}.test.ts`

**Interfaces:**
- Produces tokens: `--color-glass-sheen` (light `rgb(255 255 255 / 0.7)`, dark `rgb(255 255 255 / 0.05)`), `--color-glass-edge` (light `#ffffff`, dark `rgb(255 255 255 / 0.38)`), `--color-sweep` (light 0.95, dark 0.2 white), `--color-sweep-rim` (light `color-mix(in srgb, var(--ground-tint) 16%, transparent)`, dark 3 % white), `--color-sweep-filled` (`rgb(255 255 255 / 0.3)`, both).
- Produces `SHEEN = { light: 0.7, dark: 0.05 } as const` in `glassyColours.ts`. `glassOver(stop, dark)` returns the glass with the sheen on it; `strong` does not, because strong surfaces have no sheen. `safeAccent` picks this up through `glassOver`.
- Produces the custom property `--glass-edge`, set on `.surface`, for any rule that overrides `box-shadow`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tokens.test.ts: each of the five tokens exists in the bare, system-dark and explicit-dark blocks
// glassyColours.test.ts
expect(glassOver('#4d4d4d', true)).not.toBe(glassOver('#4d4d4d', true, true));
// contrast.test.ts: SHEEN equals the alpha parsed from --color-glass-sheen in both themes;
// the background-layer, Event horizon and converted-row matrices also composite the sheen;
// edge: fg on --color-accent mixed with the filled tile at rest stays >= 4.5
// surface.test.ts: the solid, no-backdrop-filter, forced-colors and reduced-transparency
// rules each set --glass-edge to `0 0 #0000`, and none of them mentions --color-glass-sheen
```

- [ ] **Step 2: Run and see them fail.** `pnpm --filter @desk/ui test`
- [ ] **Step 3: Implement.** The sheen is a first background layer on `.surface`, `linear-gradient(135deg, <sheen>, transparent 45%)`, with its colour mixed by `--panel-opacity` the way the fill already is. Use no pseudo-element and no `position` on `.surface`: the fallbacks and `.surface-strong` replace `background`, which already removes the sheen from both. The edge is `--glass-edge: inset 1px 1px 0 var(--color-glass-edge)`, appended to `box-shadow` in `.surface` and in Tile's three variants.
- [ ] **Step 4: Run.** If any pair fails, lower the dark sheen by 0.01 until it passes, in both places. Never raise a text colour.
- [ ] **Step 5: Commit** `feat(ui): still light on glass panels`

---

### Task 3: A changed figure turns over and the light sweeps once

**Files:**
- Create: `packages/ui/src/motion/play.ts`, `packages/ui/src/motion/arrive.ts`, and a test beside each
- Modify: `packages/ui/src/index.ts`, `surface.css` (sweep layer), `components/Tile.vue`; `apps/web/src/components/widgets/WidgetFrame.vue`, `CurrencyWidget.vue` (`desk-currency-rate`), `WeatherWidget.vue` (`desk-weather-temp`), `SpendPaceWidget.vue` (both spans in `desk-spend-pace-num`), `FixedCostsWidget.vue` (the total), `StockTile.vue` (`desk-tile-close`), `RainUvWidget.vue` (`desk-rain-index`), `AirQualityWidget.vue` (`desk-air-index`); `apps/web/src/views/MonthView.vue`

**Interfaces:**
- Produces `play(el: Element, frames: Keyframe[], token: '--motion-fast' | '--motion-base' | '--motion-slow', opts?: { easing?: string; delay?: number; fill?: FillMode }): Animation | undefined`. It reads the token from `getComputedStyle(el)`, accepts `ms` and `s` (a minifier may rewrite one as the other), defaults easing to `--ease-standard`, and returns `undefined` at 0 or without `el.animate`.
- Produces `vArrive: Directive<HTMLElement, string | { value: string; scope: string } | undefined>`. It acts in `updated` only: both old and new values are defined, the values differ and the scopes are equal. It then plays `rotateX(90deg)` to `rotateX(0)` over `--motion-base` on the element, and one sweep on the closest `[data-sweep]`.
- Produces the sweep markup, used by `Tile` and `WidgetFrame`: `<span class="surface-sweep" aria-hidden="true"><i /></span>` as the last child of an element with `data-sweep`.
- Produces a `Tile` prop `scope?: string`, default `''`.

- [ ] **Step 1: Write the failing tests** with `Element.prototype.animate = vi.fn(...)` and the tokens set on `documentElement`:

```ts
// play.test.ts
it('runs for the token: 280ms and .28s both give 280');
it('does nothing at 0ms, and nothing when animate is missing');
// arrive.test.ts
it('first render: no animation');
it('equal value: no animation');
it('changed value: one flip, one sweep; the new text is already in the DOM when it starts');
it('changed value and changed scope: nothing');
it('undefined to a value: nothing');
it('two figures in one host in the same tick: two flips, one sweep');
it('reduced motion (tokens 0ms): the text swaps, nothing plays');
// Tile.test.ts
it('has the sweep layer, hidden from assistive tech and the pointer, and the tile itself does not clip');
// MonthView.test.ts
it('a same-month reload with a new total flips Left and Spent but not an unchanged tile');
it('a month change flips nothing');
it('an expense added while another month is loading flips nothing');
it('an entry amount flips when its rate arrives, not when a home-currency row is saved');
// list-widgets.test.ts
it('a minute tick plays nothing for clocks, countdowns, sunrise and prayer times');
```

- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** `.surface-sweep` is `position: absolute; inset: 0; overflow: hidden; border-radius: inherit; pointer-events: none`, so `[data-sweep]` gets `position: relative`. Its `<i>` is 55 % wide, `inset-block: -20%`, resting at `opacity: 0`, and plays from `translateX(-110%) skewX(-18deg)` to `translateX(300%) skewX(-18deg)` at opacity 1, linear, `--motion-slow`. The filled tile uses `--color-sweep-filled`; everything else uses rim, sweep, rim. Hold one sweep per host in a `WeakSet` until it finishes. Flipped elements need `display: inline-block` where they are inline. Tiles in `MonthView` pass `:scope="shownMonth"`. The entry amount binds `{ value: isRatePending(e) ? 'pending' : 'known', scope: shownMonth }`, so only an arriving rate flips it. Clocks, countdown, sunrise, prayer times and headlines do not use the directive.
- [ ] **Step 4: Run** both suites: pass.
- [ ] **Step 5: Commit** `feat(ui): a changed figure turns over and the light sweeps once`

---

### Task 4: Bars glide on a month change

**Files:**
- Modify: `packages/ui/src/charts/CategoryBars.vue`, `apps/web/src/views/MonthView.vue`
- Test: `packages/ui/src/charts/CategoryBars.test.ts` (new)

**Interfaces:**
- Consumes: `play()`.
- Produces a `CategoryBars` prop `scope?: string`; `MonthView` passes `shownMonth` to both uses.

- [ ] **Step 1: Write the failing tests.**

```ts
it('first render plays nothing');
it('new data with the same scope plays nothing');
it('a new scope plays from the old share to the new one, also for a category that changes place');
//   expect(frames).toEqual([{ transform: 'scaleX(0.2)' }, { transform: 'scaleX(0.6)' }])
it('a category that was not there before plays nothing');
it('over budget: the red bar runs 0 to spent under an accent bar that runs 0 to budget');
```

- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** Both rects are `width="100"` with `transform: scaleX(share)` and `transform-origin: 0 0`; red is drawn first, accent over it, so neither needs a moving `x`. Keep the last shares in a `Map` by category id, and on a `scope` change play after the render (`flush: 'post'`). Do not use a CSS transition: rows are sorted by spend, and a row that Vue moves in the DOM loses its transition. `barPct`, `tickPct` and `isOverBudget` keep their meaning.
- [ ] **Step 4: Run**: pass. At rest the picture is unchanged.
- [ ] **Step 5: Commit** `feat(ui): category bars glide on a month change`

---

### Task 5: Widgets drop in, leave and glide

**Files:**
- Modify: `apps/web/src/components/widgets/WidgetStrip.vue` (grid, `focusAt`, `onDragMove`)
- Test: `apps/web/src/components/widgets/WidgetStrip.test.ts`

**Interfaces:**
- Produces the transition name `desk-list` on `<TransitionGroup tag="div" class="desk-widget-grid">`.

- [ ] **Step 1: Write the failing tests.**

```ts
it('the first list appears without an enter transition');
it('a leaving widget is inert and keeps its size');
it('focus after a removal goes to the next widget that stays, never the leaving one');
it('removing a second widget while the first is leaving focuses one that stays');
it('dragging over a widget that is still gliding does not swap the two back');
```

- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** No `appear`. `@before-leave` sets `inert` and inline `width`, `height`, `left` and `top` from the `offset*` values; `.desk-list-leave-active` is `position: absolute`, and the grid is `position: relative`. Enter: opacity 0 and `translateY(-8px)`, `--motion-base`. Leave: opacity 0, `--motion-fast`, `--ease-exit`. Move: `transform`, `--motion-base`. `focusAt` picks grips inside `.desk-widget-frame:not([inert])`. `onDragMove` hit-tests `offsetLeft/Top/Width/Height` against the pointer relative to the grid, because offsets ignore the glide's transform. Update the existing pointer-drag test, which stubs `getBoundingClientRect` on the frames, to stub offsets with the same numbers. `grid` is now a component instance: read its `$el`.
- [ ] **Step 4: Run** the unit suite, then `pnpm test:e2e --project=ci widgets --workers=2`: pass, with the focus tests unchanged.
- [ ] **Step 5: Commit** `feat(web): widgets drop in, leave and glide`

---

### Task 6: Entries drop in and glide

**Files:**
- Modify: `apps/web/src/views/MonthView.vue` (entry rows)
- Test: `apps/web/src/views/MonthView.test.ts`

**Interfaces:**
- Consumes: `play()`, `shownMonth`.
- Produces `data-entry="<id>"` on an entry's row and on its rate row.

- [ ] **Step 1: Write the failing tests.**

```ts
it('an added entry drops in and the rows below glide; its rate row moves with it');
it('a removed entry goes at once and the rows below glide up');
it('a month change, sort, filter and View all play nothing');
it('the saved answer replacing the optimistic row plays no second entrance');
```

- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** Watch `store.expenses` ids together with `store.summary?.month`. When the ids change and the month does not, record each `[data-entry]` row's top before the render (`flush: 'pre'`) and, after `nextTick`, play `translateY(old − new)` to none for rows that moved, and the 8 px drop with opacity for new ones, all `--motion-base`. Filter, sort and View all never touch `store.expenses`, so they stay instant.
- [ ] **Step 4: Run**: pass. Then look at it at 360 and 1280 wide with a converted entry. If the two-row entry tears, keep the entrance and drop the glide, as the spec allows, and say so in the commit.
- [ ] **Step 5: Commit** `feat(web): entries drop in and glide`

---

### Task 7: Settle-in and hover

**Files:**
- Create: `packages/ui/src/motion/settle.ts` and its test
- Modify: `packages/ui/src/components/{Tile,PanelFrame}.vue`, `apps/web/src/components/widgets/WidgetFrame.vue`, `packages/ui/src/surface.css`, `tokens.css`

**Interfaces:**
- Consumes: `play()`.
- Produces `settle(el: Element): void`, called from `onMounted` of the three components, and the class `surface-lift` on `Tile` and `WidgetFrame`. Produces `--shadow-lift`, one step deeper than `--shadow-raised`, in all three theme blocks.

- [ ] **Step 1: Write the failing tests.**

```ts
it('steps the delay 0, 40, 80, 120, 160, 200 and stays at 200');
it('plays with fill "backwards"');
it('plays nothing for a panel mounted more than 1s after the first one');
it('surface-lift moves only under (hover: hover), by `translate`, 1px');
```

- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** A module-level counter gives each panel its step; the first call starts a 1 s timer that ends settling for the life of the page, so later navigation never repeats it. Opacity 0 and `translateY(8px)` to rest, `--motion-base`. Use `backwards`, never `both`, which would hold the transform and block the list glide. Hover uses the `translate` property, so it never fights the glide's `transform`; `.surface-lift.desk-list-move` restates the move transition so hover's does not replace it. The hover shadow keeps `--glass-edge`.
- [ ] **Step 4: Run** both suites: pass.
- [ ] **Step 5: Commit** `feat(ui): panels settle in once and lift under a pointer`

---

### Task 8: Prove it in the browser, and the docs

**Files:**
- Create: `tests/e2e/tests/glass-motion.spec.ts`
- Modify: `DESIGN.md`, `docs/adr/ADR-0008-glassy-v2-identity.md`, `CHANGELOG.md`, the spec (the six changes above, once confirmed), `CLAUDE.md` current state

- [ ] **Step 1: Write the e2e tests** (project `ci`):

```ts
test('adding an expense changes Left without a skeleton in between');
test('next, next, previous quickly ends on the right month, not muted');
test('removing a widget by keyboard leaves focus on a widget');
test('deleting an expense updates Spent');
test('under reduced motion document.getAnimations() stays empty through add, month change and remove');
test('no animation started by these actions lasts over 280 ms or repeats');
test('axe passes on Month at rest, light and dark');
```

- [ ] **Step 2: Run the suites at the same time in separate shells where they don't share Docker**: `pnpm lint`, `pnpm -r typecheck`, the `@desk/ui` and `@desk/web` unit suites, `pnpm worker:build`. Then `pnpm test:e2e --project=ci --workers=2`.
- [ ] **Step 3: Lighthouse.** Median of three runs on `/`, `/settings` and `/stocks`, on `main` and on this branch, same machine. If the median on `/` falls by more than 2 points, the filled tile settles without fading (`settle(el, { fade: false })`), then measure again. Put both sets of numbers in the commit.
- [ ] **Step 4: Design tools.** `npx -y impeccable@4.1.0 detect` on the changed files and on `/` at 360 and 1280, then the `impeccable-finish-reviewer` agent. Fix or justify each finding.
- [ ] **Step 5: Docs.** `DESIGN.md`: a Reflections section with the final values, the sweep's AA exception, a Do's and Don'ts line ("the light sweeps only when a figure changes"), and Motion corrected for entries and spend pace. ADR-0008: an "As built" note. One CHANGELOG line.
- [ ] **Step 6: Commit** `test(e2e): glass motion, and the docs`. Visual baselines are re-recorded in CI (`update-snapshots.yml`) only after Rostom asks for a push.

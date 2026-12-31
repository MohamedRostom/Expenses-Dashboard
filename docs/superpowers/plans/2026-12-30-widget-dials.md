# Widgets at a glance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nine widgets lead with one figure and one small drawing, so a glance says how things stand.

**Architecture:** Bands, scale positions and advice are pure functions in `packages/core`. Two small SVG/CSS components in the web app, `ScaleDial` and `RangeBar`, do all the drawing. Each widget keeps its props; only its template and styles change. One optional field, `daysInMonth`, joins the spend pace figures.

**Tech Stack:** Vue 3, TypeScript, Vitest, Playwright, zod. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-30-widget-dials-design.md`

## Global Constraints

- Branch `feature/012-widget-dials`. Commit locally; never push or open a PR unless Rostom asks. No Claude attribution lines. `.gitignore` has an uncommitted edit of Rostom's: never stage it.
- Frames stay 12rem high; the narrowest column is 14rem (200 px of content). Text is never under 12 px (`--text-xs`).
- Figures: `var(--font-mono)` with `tabular-nums`. Words: the UI face.
- Colours come from tokens only, never a hex value in a component. Scale colours: the two dials only. Weather colours: Weather, Sunrise, Rain and UV, World clock only. Never on text.
- A missing value is never 0: a drawn dash plus the words "not available" for screen readers.
- Drawings are `aria-hidden="true"`; the figures and words beside them are real text. Exception: weather icons keep `role="img"` and their condition as `aria-label`.
- Phone summary lines (`summary()` in `widget-summary.ts`), settings, flags, `data-testid` values and the attribution lines do not change.
- No animation on first load. The dial marker slides over `--motion-base` only when its value changes, and not under `prefers-reduced-motion: reduce`.
- Unit tests: `pnpm --filter @desk/web exec vitest run <path>`, `pnpm --filter @desk/core exec vitest run <path>`. Build core or contracts first if the web app reads their built output.

## Review Focus

1. The temperature now lies outside today's low and high (it often does): the marker stays on the bar. Task 7.
2. A budget of 0, or spending below 0 after refunds: no `NaN`, no negative bar. Task 5.
3. Fewer than four forecast days, because passed days are dropped after midnight: the columns still line up. Tasks 3 and 7.
4. UV exactly on a band edge (2.5, 5.5, 7.5, 10.5): the word and the marker agree. Task 1.
5. Six cities or six dates with 80-character names: the body scrolls down, never sideways. Task 10.

## Files

| File | Responsibility |
| --- | --- |
| `packages/ui/src/tokens.css` | scale, weather and marker tokens |
| `packages/core/src/widgets/health-scale.ts` (new) | scale positions and advice |
| `packages/core/src/widgets/spend-pace.ts`, `packages/contracts/src/widgets.ts` | `daysInMonth` |
| `apps/web/src/components/widgets/ScaleDial.vue` (new) | half-circle of coloured segments with a marker |
| `apps/web/src/components/widgets/RangeBar.vue` (new) | track, filled stretch, optional knob or tick |
| `apps/web/src/components/widgets/WeatherIcon.vue` (new) | the eight icons in colour |
| the nine `*Widget.vue` files, `widget-summary.ts` | layout; `at` and `dayFraction` |

---

### Task 1: Tokens, scale positions and advice

**Files:** Modify `packages/ui/src/tokens.css`, `packages/core/src/widgets/index.ts`. Create `packages/core/src/widgets/health-scale.ts`, `health-scale.test.ts`. Test `packages/ui/src/tokens.test.ts`.

**Produces:**

```ts
export const UV_STOPS: readonly number[]; // [2.5, 5.5, 7.5, 10.5, 12] / 12
export const AQI_STOPS: readonly number[]; // [20, 40, 60, 80, 100, 120] / 120
export function uvPosition(index: number): number; // 0..1, clamped
export function aqiPosition(index: number): number; // 0..1, clamped
export function uvAdvice(index: number): string;
export function aqiAdvice(index: number): string;
```

Tokens in bare `:root`, same in both themes: `--scale-1: #3aa6a0; --scale-2: #4fa657; --scale-3: #e8c22e; --scale-4: #e87f33; --scale-5: #cf3d45; --scale-6: #8a56b8; --weather-sun: #e8c22e; --weather-water: #3b7fc4; --marker-fill: #ffffff; --marker-ring: #14171b`. Per theme: `--weather-cloud: #c9d1d8` light, `#8b949c` in both dark blocks. Cloud outlines use `--color-fg-muted`.

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  [0, 'Low'], [2.4, 'Low'], [2.5, 'Moderate'], [5.4, 'Moderate'], [5.5, 'High'],
  [7.5, 'Very high'], [10.5, 'Extreme'], [14, 'Extreme'],
])('UV %d: the marker stands in the segment its word names', (index, band) => {
  const words = ['Low', 'Moderate', 'High', 'Very high', 'Extreme'];
  const at = uvPosition(index);
  const segment = Math.min(UV_STOPS.filter((s) => s <= at).length, 4);
  expect(uvBand(index)).toBe(band);
  expect(words[segment]).toBe(band);
});
it('clamps both scales', () => {
  expect([uvPosition(-1), uvPosition(13), aqiPosition(-3), aqiPosition(134)]).toEqual([0, 1, 0, 1]);
  expect(aqiPosition(60)).toBe(0.5);
});
it('gives the advice of each band', () => {
  expect(uvAdvice(2)).toBe('No sun protection needed.');
  expect(uvAdvice(3)).toBe('Seek shade at midday. Wear a hat, shirt and sun cream.');
  expect(uvAdvice(7)).toBe(uvAdvice(3));
  expect(uvAdvice(8)).toBe('Avoid the midday sun. Shade, shirt, hat and sun cream are a must.');
  expect(uvAdvice(11)).toBe(uvAdvice(8));
  expect([20, 40, 60, 80, 100, 101].map(aqiAdvice)).toEqual([
    'Enjoy your usual outdoor activities.',
    'Enjoy your usual outdoor activities.',
    "Fine for most. If you're sensitive and have symptoms, ease off.",
    'Ease off hard exercise outdoors if you have symptoms.',
    'Ease off if you have symptoms. Sensitive people: do less outdoors.',
    'Do less outdoors. Sensitive people: avoid activity outdoors.',
  ]);
});
```

In `tokens.test.ts`: every token above exists, `--weather-cloud` has a value in each theme block, and no scale or weather token equals `--color-warn` or `--color-critical` in either theme.

- [ ] **Step 2:** Run both test files. Expected: FAIL, module and tokens missing.
- [ ] **Step 3:** Implement. Advice is a `Record<UvBand, string>` and a `Record<AqiBand, string>` looked up through `uvBand` and `aqiBand`, so the band edges live in one place. Export all six names from `index.ts`.
- [ ] **Step 4:** Run both again, plus `packages/ui/src/design-doc.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(core): UV and air quality scale positions and advice`.

### Task 2: ScaleDial and RangeBar

**Files:** Create `ScaleDial.vue`, `RangeBar.vue`, `drawings.test.ts` in `apps/web/src/components/widgets/`.

**Produces:**

```ts
// ScaleDial: default slot = the figure and word, centred in the arc (real text, outside the svg)
defineProps<{ segments: { to: number; color: string }[]; at: number | null }>(); // to, at: 0..1
// RangeBar
defineProps<{ from: number; to: number; color: string; at?: number | null; mark?: 'knob' | 'tick' }>(); // 0..1; mark defaults to 'knob'
```

`color` is a CSS value such as `var(--scale-1)`. The dial is `viewBox="4 0 92 50"`, radius 40 about (50, 46), stroke 7, a gap of 0.008 between segments. A segment with no length is not drawn. The marker is a circle at (10, 46) with `data-testid="dial-marker"`, turned by `transform: rotate(<180 * at>deg)` about (50, 46), so a CSS transition slides it along the arc; `overflow: visible` on the svg. The track is `--color-fg` at 16 %. A filled stretch is at least 4px wide when `to > from` or when both are equal inside 0..1, and absent when `to` is 0. In `forced-colors`, segments, stretches and marks keep their shape with `forced-color-adjust: none`.

- [ ] **Step 1: Write the failing tests** (mount helper as in `list-widgets.test.ts`)
  - `turns the marker by the value`: `at` 0, 0.5, 1 give `rotate(0deg)`, `rotate(90deg)`, `rotate(180deg)`.
  - `draws no marker without a value`: `at: null` gives no `dial-marker`.
  - `skips a segment with no length`: segments to 0 and to 1 draw one path.
  - `hides the drawing and keeps the words`: the svg has `aria-hidden="true"`; the slot text is outside it.
  - `places the stretch and the mark`: `RangeBar` with from 0.25, to 0.75, at 0.5 has `left: 25%`, `right: 25%` and a mark at `left: 50%`.
  - `draws nothing filled at zero`: from 0, to 0 has no stretch.
- [ ] **Step 2:** Run. Expected: FAIL, components missing.
- [ ] **Step 3:** Implement both.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(web): dial and range bar drawings for widgets`.

### Task 3: Rain and UV

**Files:** Modify `RainUvWidget.vue`; its tests in `list-widgets.test.ts`.

**Consumes:** `ScaleDial`, `uvReading`, `UV_STOPS`, `uvPosition`, `uvAdvice`.

Two columns, `5.5rem 1fr`, gap `--space-2`. Left: the dial with `--scale-2` to `--scale-6`; the figure at `--text-2xl`; under it `<band> UV` in weight 600. Right: caption "Rain %", then `ul.desk-rain-days`, today first, up to four equal columns: figure, upright bar 7px by 34px in `--weather-water` (a decorative `span`, height = the percent), weekday. Below: `p.desk-rain-advice` at `--text-xs`. The position uses the raw `uvIndex`, the figure the rounded one.

- [ ] **Step 1: Replace the widget's tests**

```ts
it('leads with today on the dial, its word and advice', async () => {
  const el = await mount(RainUvWidget, { figures: RAIN });
  expect(text(el)).toContain('2 Low UV');
  expect(text(el)).toContain('No sun protection needed.');
});
it('reads each day as a sentence, today first', async () => {
  const days = rows(await mount(RainUvWidget, { figures: RAIN }));
  expect(days).toHaveLength(4);
  expect(days[0]).toMatch(/^\w+, 70% chance of rain$/);
  expect(days[2]).toMatch(/^\w+, rain not available$/);
});
it('has no marker and no advice without an index', async () => {
  const days = [{ date: '2026-12-30', rainChancePct: 70, uvIndex: null }];
  const el = await mount(RainUvWidget, { figures: { ...RAIN, days } });
  expect(text(el)).toContain('UV not available');
  expect(el.querySelector('[data-testid="dial-marker"], .desk-rain-advice')).toBeNull();
});
```

  `text(el)` collapses whitespace. Each `li` holds one visually hidden sentence and the drawn parts marked `aria-hidden`; `rows()` reads the hidden sentence. Keep "says so when there are no days". Add: with two days there are two columns in a four-column grid.
- [ ] **Step 2:** Run `list-widgets.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3:** Rewrite the template and styles.
- [ ] **Step 4:** Run it with `widget-summary.test.ts`. Expected: PASS, summary tests untouched.
- [ ] **Step 5:** Commit `feat(web): UV dial and rain bars`.

### Task 4: Air quality

**Files:** Modify `AirQualityWidget.vue`, `AirQualityWidget.test.ts`.

**Consumes:** `ScaleDial`, `aqiBand`, `AQI_STOPS`, `aqiPosition`, `aqiAdvice`.

Two columns, `6.5rem 1fr`. Left: the dial with `--scale-1` to `--scale-6`, the index at `--text-2xl`, the band in weight 600, "European AQI" muted at `--text-xs`. Right: a drawn "µg/m³" heading, then the four pollutants, name left and figure right. Each row carries its unit in visually hidden text, so it still reads "PM2.5 3.3 µg/m³". Below: `p.desk-air-advice`.

- [ ] **Step 1: Change the tests.** With index 25: text contains `25 Fair European AQI` and `Enjoy your usual outdoor activities.`; the four rows read exactly as today. With index 134: `134 Extremely poor` and the marker at `rotate(180deg)`. With index null: `Not available`, no marker, no advice, and no "0". With `pm10` null: its row reads `PM10 not available`. The mono test and the phone line test stay.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Rewrite the template and styles.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(web): air quality dial`.

### Task 5: Spend pace

**Files:** Modify `packages/core/src/widgets/spend-pace.ts` and its test, `packages/contracts/src/widgets.ts`, `packages/contracts/openapi.json` (generated), `SpendPaceWidget.vue` and its test.

**Produces:** `SpendPace.daysInMonth: number` in core; `SpendPaceFigures.daysInMonth: z.number().int().optional()`.

Layout: `p.desk-spend-pace-num` with the amount at `--text-lg`, weight 600, and the percent at the right; `RangeBar` from 0 to `pct / 100` clamped to 0..1, in `--color-accent`, or `--color-critical` when over, with `mark="tick"` at `day / daysInMonth` where `day = daysInMonth - daysLeft + 1`; then "of $1,500.00 USD · 12 days left"; then the daily line, or "Over budget by $342.10 USD" when over. "Day 19 of 30" is visually hidden text beside the bar.

- [ ] **Step 1: Write the failing tests**
  - Core: 2028-02-10 in `Europe/London` gives `daysInMonth` 29. `2026-12-31T23:30:00Z` gives 31 in both `Europe/London` and `Asia/Tokyo` with `daysLeft` 1 and 31. Property test: `1 <= daysLeft <= daysInMonth`.
  - Web, on `BASE` plus `daysInMonth: 30`: contains `62%`, `of £1,000.00 GBP · 9 days left`, `£42.22 GBP a day to stay on budget`, `Day 22 of 30`.
  - Without `daysInMonth`: no tick, no "Day".
  - Spent 120000 of 100000: `Over budget by £200.00 GBP`, `.desk-over` present, the stretch ends at `right: 0%`.
  - Budget 0 with `pct: null`, `overBudget: true`: a full critical bar, no "%", no "null" or "NaN" in the text.
  - Spent -5000 with `pct: -5`: no filled stretch.
  - No budget: the amount and the link, and no bar.
- [ ] **Step 2:** Run the core and web files. Expected: FAIL.
- [ ] **Step 3:** Implement; then `pnpm --filter @desk/contracts generate:openapi`.
- [ ] **Step 4:** Run core, contracts and web tests, then the API's widget figure tests. Expected: PASS, and `git diff --stat` shows `openapi.json` changed by this field only.
- [ ] **Step 5:** Commit `feat: spend pace bar with today's mark`.

### Task 6: Fixed costs and Countdown

**Files:** Modify `FixedCostsWidget.vue` and its test, `CountdownWidget.vue` and its tests in `list-widgets.test.ts`.

Fixed costs: the total at `--text-lg`, weight 600; "still to pay this month" muted at `--text-xs`; the list. All in: "All fixed costs are in" and the total as today. Countdown: the first row of `upcoming()` leads with its count at `--text-2xl`, then its name in weight 600, then its date; the rest are a `ul` under a hairline, each with name, count and date as today. "Today", "Tomorrow" and "not available" lead in the UI face at `--text-lg`, not in mono.

- [ ] **Step 1: Write the failing tests**
  - Fixed costs: text contains `£930.00 GBP still to pay this month` and no "Expected:"; row tests stay.
  - Countdown with `DATES`: `.desk-countdown-lead` contains `Tomorrow`, `Party` and its date; `rows(el)` starts with `Lisbon` then `Broken`; "Gone" is absent.
  - One date only: no `ul`.
  - Only an unreadable date: the lead reads `not available` with its name.
  - Tokyo zone: the lead says `Today`. The empty state test stays.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(web): lead figures for fixed costs and countdown`.

### Task 7: Weather and its icons

**Files:** Create `WeatherIcon.vue`. Modify `WeatherWidget.vue`, `WeatherWidget.test.ts`.

**Produces:** `WeatherIcon` with `defineProps<{ icon: string; label: string; size: number }>()`, rendering `svg[role=img][data-icon][aria-label]`. The eight names and the cloud fallback stay as in `ICONS` today; the sun and cloud paths too. Fills and strokes: sun and lightning `--weather-sun`, rain, drizzle and snow `--weather-water`, clouds `--weather-cloud` with a `--color-fg-muted` outline, fog lines `--color-fg-muted`. Partly cloudy is a small sun behind the cloud; thunder is a filled bolt over the cloud.

Layout: icon 36, temperature at `--text-2xl`, condition muted. The icon may shrink to 16px so a long condition never overflows. Then `ul.desk-weather-outlook`, a grid of day, icon 18, low, `RangeBar`, high; "Today" first (the current icon), then the outlook days, which alone keep `data-testid="outlook-day"`. All bars share one scale from the lowest to the highest value among every low, high and the temperature now. Positions use Celsius; figures use the chosen unit. Low and high carry visually hidden "low" and "high".

- [ ] **Step 1: Write the failing tests**
  - `today leads the days`: the first row reads `Today`, `low 10°`, `high 22°`; three `outlook-day` rows follow.
  - `the marker stands at the temperature now`: with the fixture (scale -5 to 25, now 20) the mark is at `left: 83.33%` within 0.01.
  - `the temperature now above today's high stays on the bar`: 27 with a high of 22 puts the mark at 100 %.
  - `one flat reading`: every value 10 and an empty outlook gives a visible stretch and no `NaN`.
  - Labels are `Partly cloudy`, `Partly cloudy`, `Rain`, `Snow`, `Clear`; the Fahrenheit test expects `72°` and `50°`; an unknown icon falls back to the cloud.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run with `WidgetStrip.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(web): weather range bars and coloured icons`.

### Task 8: Sunrise and World clock

**Files:** Modify `widget-summary.ts` and its test, `SunriseWidget.vue` and its test, `WorldClockWidget.vue` and its tests in `list-widgets.test.ts`.

**Produces:** `nextSunEvent(...)` returns `{ label: string; at: string; in: string } | null`, `at` being "HH:MM"; `CityRow.dayFraction: number | null`, minutes since the city's midnight / 1440, from `clockIn`.

Sunrise: columns as Air quality. `ScaleDial` with two segments: to the sun in `--weather-sun`, to 1 in the track colour, `at` = `daylightFraction`. Inside: the next event's time and word; after sunset, the sunset time and "Sunset". Right: "Rise" and "Set" with times. Below: "Sunset in 2 h 50 min" when there is a next event, then "Day length 7 h 29 min". Zone line and both polar wordings stay, without a dial.

World clock: per city, name (600) with the difference and day muted beside it, the time at the right, and under them a `RangeBar` from 0.25 to 0.75 in `--weather-sun` with a knob at `dayFraction`. No bar when it is null. A long name wraps; the time does not.

- [ ] **Step 1: Write the failing tests**
  - `nextSunEvent(BASE, '2026-10-03T05:00')` equals `{ label: 'Sunrise', at: '06:58', in: '1 h 58 min' }`.
  - Sunrise at 12:39: marker `rotate(90deg)` within 1 degree, svg `aria-hidden`. At 20:00: `18:21 Sunset`, no " in ". Polar: no svg. The figures in mono are the lead time, both times, the time left and the day length.
  - `cityRows(CITIES, NOW)`: Tokyo (07:24) has `dayFraction` close to 0.3083; Nowhere has null.
  - World clock: four bars for five cities; the row text tests stay, with the time last.
- [ ] **Step 2:** Run the three files. Expected: FAIL.
- [ ] **Step 3:** Implement. `--color-warn` no longer appears in `SunriseWidget.vue`.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(web): sunrise arc and world clock day bars`.

### Task 9: Currency

**Files:** Modify `CurrencyWidget.vue`, `CurrencyWidget.test.ts`.

Per currency: "1 EUR =" muted, then `1.1842 USD` at `--text-lg`, weight 600, on one line; "Rate of Mar 13" (`formatTradingDay(rateDate)`); then two columns, "Day" and "30 days", each with its glyph, word and percent. The converter comes after the list, labelled "Convert". With an amount entered the lead becomes "10 EUR =" and the converted amount, and the date line "Rate 1.1842, Mar 13", so nothing moves. The inset tile and the pill chips go. Default currency, "rate not available yet", "not available yet" and the hidden "since" text stay.

- [ ] **Step 1: Change the tests:** `1 EUR = 1.1634 USD` with default USD; the date line; both changes with arrow and word; entering 10 gives `10 EUR = 11.63 USD` and `Rate 1.1634, `; clearing it restores the lead; the input follows the list in the DOM and is named "Convert"; the row count and height classes are the same with and without an amount. Without a default code the lead is the bare rate. Drop only the assertions about the chip and code badge styles.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(web): currency leads with the rate`.

### Task 10: End to end, docs and checks

**Files:** Modify `tests/e2e/tests/widgets-new-kinds.spec.ts`, `widgets.spec.ts`, `visual.spec.ts` (add `daysInMonth: 30` to the fixture), `CHANGELOG.md`, `DESIGN.md` (a component entry for each new drawing), `CLAUDE.md` (one line under the current state).

- [ ] **Step 1:** Update the assertions that name old wording:
  - Rain and UV: `Low UV`, the hidden `70% chance of rain`; four aligned columns with equal tops at 360.
  - Air quality: `25`, `Fair`, `European AQI`.
  - Spend pace: `/\d+%/` and `/\d+ days? left/` separately; keep the budget regex and the critical colour check.
  - Weather: read today's low and high from the Today row; convert as before.
- [ ] **Step 2:** Add one test, `no widget overflows its frame`: at 360 and 1280 with every kind added, six cities and six dates with 80-character names, each `.desk-widget-body` and its descendants have `scrollWidth <= clientWidth + 1`; axe is clean in both themes.
- [ ] **Step 3:** With the compose stack up and the flags set as in CI, run the two spec files: `pnpm test:e2e --project=ci --workers=1 widgets-new-kinds widgets.spec`. Expected: PASS. The PC is short of memory, so run nothing else beside it.
- [ ] **Step 4:** Design tools as CLAUDE.md asks: `npx -y impeccable@4.1.0 detect` on the changed components and on `/today` at 360 and 1280, then the `impeccable-finish-reviewer` agent. Fix or justify each finding.
- [ ] **Step 5:** Write the docs and changelog lines. Run `pnpm exec eslint apps packages tests`, `pnpm typecheck`, `pnpm test:unit`, `pnpm test:api`, `pnpm worker:build`. Expected: all pass; coverage of core and api at or above 85 %.
- [ ] **Step 6:** Commit `test(e2e): widgets at a glance, and docs`. Stop there: baselines are recorded by `update-snapshots.yml` in CI, which needs Rostom's word to push.

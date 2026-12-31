# Prayer times: plan

Spec: `docs/superpowers/specs/2026-12-31-prayer-times-design.md`. Branch `feature/013-prayer-times`. One implementer at a time (shared tree, the commit hook typechecks everything). One commit per task.

## Global constraints

- Failing test first, then the least code. Conventional Commits, no Claude attribution.
- Stage explicit paths. `.gitignore` holds an edit of Rostom's: never stage, revert or stash it. Never push.
- Frames stay 12rem high; the narrowest column is 14rem (198 px of content). Text is never under 12 px.
- Figures in `var(--font-mono)` with `tabular-nums`. Colours, sizes and spacing from tokens only.
- Controls are pills, at least `--target-min` high. Status never by colour alone. Works in forced colours.
- Never `NaN` or "Invalid Date" on screen.

## Task 1: the kind, from core to API

- `packages/core/src/widgets/settings.ts` (+ test): add `prayer_times` last in `WIDGET_KINDS`; requires a place; fields `method`, `asr`, `shortNights`, `offsets`; validation per the spec's table; export the types, `PRAYER_DEFAULTS` and `prayerSettings(stored: unknown)`, which fills missing keys (also inside `offsets`). `{}` is valid.
- `packages/contracts/src/widgets.ts`: the enum, `PrayerTimesFigures`, the union. Regenerate `openapi.json`.
- `packages/db`: `migrations/0030_prayer_times_flag.sql` like 0028, its `meta/_journal.json` entry, `src/seed.ts`.
- `apps/api`: `TYPE_INFO` ("Prayer times", "The next prayer and the day's times for a place."), the builder (state `ready`; zone from `widget.place.timeZone`; `error` with `place_not_found` without a place), and `refreshReadings` leaving out places that only `prayer_times` widgets use. A weather widget added later at the same place must still get its first reading.
- `apps/web`: only what the typecheck needs (`TITLES` in `WidgetFrame.vue`, `PREVIEW` in `AddWidgetSheet.vue`: "Asr 13:44 · in 1 h 5 min").
- Tests: `ownership.test.ts`, `seed.test.ts`, and a new `widgets-prayer-times.test.ts` covering the spec's API line.

## Task 2: the times and the widget

- `adhan` 4.4.6, exact, in `apps/web`.
- `apps/web/src/components/widgets/prayer-times.ts` (+ test), pure: `timesOn(figures, date)` and `prayerNow(figures, now)`, which returns `{ next, previous, fraction, day, tomorrow }`. The spec's seven rules, one test each, and the property test.
- `PrayerTimesWidget.vue` (+ test) with `ScaleDial`, laid out as the spec's B: dial column 5.75rem, list `minmax(0, 12rem)`, both `--text-xs`.
- `WidgetStrip.vue`; `summary()`; `WidgetFrame.vue` (`noReading`); `AddWidgetSheet.vue` (the list of kinds that need a place, and `ORDER` after `sunrise`); the sheet's place list.

## Task 3: Settings

- `PrayerSettings.vue` (+ test), used by `WidgetSettingsSheet.vue` and the Prayer times tab. PATCH replaces the whole `settings` object, so always send all four keys, one request at a time, the newest state next (`NewsTopics.vue` shows the pattern).
- `WidgetsSettings.vue` (+ test): the rows and their Change buttons, the sheet, the temperature unit.
- `SettingsView.vue` (+ test): a computed list of tabs, shared by the tab row, the arrow keys and the hash lookup; the two new panels; the active tab scrolled into view sideways only. `#st-widgets` and `#st-news` still resolve. Keep the `widget-place` test id.

## Task 4: e2e, visual cases, docs

- e2e: flag list in `fixtures/index.ts`, `fixtures/widgets-all.ts`, `widgets-prayer-times.spec.ts`, `reflow.spec.ts`, `news.spec.ts`, `visual.spec.ts` (the widget; both tabs).
- Docs: CHANGELOG, ROADMAP, DESIGN.md (the dial's new use; six tabs), DEVELOPMENT and DEPLOYMENT where flags are listed, CLAUDE.md (011 and 012 merged on 2026-12-31 in PR #69; this feature).

## Review focus

1. Now is exactly the minute of a prayer.
2. 00:30 in a northern summer, with yesterday's Isha still ahead.
3. Offsets that move a prayer over midnight or past its neighbour.
4. Pressing plus ten times quickly, and a save that fails in the middle.
5. The flag off, for someone who already has the widget.

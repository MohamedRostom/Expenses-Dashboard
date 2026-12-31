# Widgets that show a reading at a glance

Date: 2026-12-30. Rostom asked for "any indication like the weather apps", chose option B (the dial) from mock-ups, approved its colours as an exception in `DESIGN.md`, and approved the Spend pace and Fixed costs proposals. Lines marked *(call)* are Claude's.

## Goal

A glance at the tile says whether today's UV or air is good or bad, and whether spending is ahead of the month. The widgets keep their size (12rem), place, settings, flags and phone summary lines. No new source, request, dependency or migration.

Not in this version: an hourly UV curve, a pollutant rating, changes to Stocks or Top headlines.

## Approaches

For Rain and UV and Air quality:

- **A. Colour bar with a marker.** Kept every figure on screen; closest to a phone weather app. Recommended by Claude, not chosen.
- **B. Dial. Chosen.** The same colours on a half-circle, like the Sunrise arc. Its cost: UV for the next three days leaves the tile, because rain takes the space beside the dial.
- **C. Bar without colour.** Needed no exception, but good and bad look alike.

## Rain and UV

- Left: the dial, today's highest UV as the large figure, and under it the word: "High UV".
- Right: "Rain %", then up to four days, today first: figure, small upright bar, weekday.
- Below: one line of advice.
- Dial from 0 to 12, five segments meeting at 2.5, 5.5, 7.5 and 10.5, where the rounded index changes band. Above 12 the marker rests at the end; the figure stays true.

| Band | Advice (after WHO's UV index table) |
| --- | --- |
| Low | No sun protection needed. |
| Moderate, High | Seek shade at midday. Wear a hat, shirt and sun cream. |
| Very high, Extreme | Avoid the midday sun. Shade, shirt, hat and sun cream are a must. |

## Air quality

- Left: the dial, the index, its word, and "European AQI".
- Right: PM2.5, PM10, NO₂ and ozone under one "µg/m³" heading.
- Below: one line of advice.
- Dial from 0 to 120, six equal segments. Above 120 the marker rests at the end.

| Band | Advice (after the European Environment Agency's table) |
| --- | --- |
| Good, Fair | Enjoy your usual outdoor activities. |
| Moderate | Fine for most. If you're sensitive and have symptoms, ease off. |
| Poor | Ease off hard exercise outdoors if you have symptoms. |
| Very poor | Ease off if you have symptoms. Sensitive people: do less outdoors. |
| Extremely poor | Do less outdoors. Sensitive people: avoid activity outdoors. |

## Both dials

- One small component, `ScaleDial.vue`, hand-written SVG, beside the widgets *(call)*. Bands, words and advice live with `uvBand` and `aqiBand` in `packages/core`.
- One palette of six fixed colours in `tokens.css`, the same in both themes: teal, green, yellow, orange, red, purple. UV uses the last five. The marker is white with a dark ring. Text never takes a scale colour.
- The dial is hidden from screen readers; the figure, word and advice beside it are real text. Each rain day reads as "Wed, 70% chance of rain".
- Nothing animates on first load. The marker slides when the figure changes, as `DESIGN.md` allows for gauges, and not under reduced motion.
- Missing is never 0. No index: the dial without a marker, "UV not available" or "Not available", and no advice. A missing rain or pollutant figure is a dash, read out as "not available". No forecast days at all stays "Forecast not available".
- Text is never under 12 px. On the narrowest tile (14rem) nothing touches or clips, with 100% rain on all four days.

## Spend pace

- The amount spent as the lead figure, the percent at the right, a budget bar, "of $1,500.00 USD · 12 days left", then "$73.96 USD a day to stay on budget".
- A mark on the bar shows today's place in the month: a fill past the mark is ahead of the month. Its text for screen readers: "Day 19 of 30".
- Over budget: the figure and a full bar in Cancel Red, and "Over budget by $342.10 USD".
- No budget: the amount and the link to set one, no bar.
- The mark needs the month's length, which the figures lack: `daysInMonth` is added to the spend pace figures as an optional number. An answer saved by an older version has none, and the bar then has no mark.

## Fixed costs

- The total still to pay as the lead figure, "still to pay this month" under it, then the list as now.
- When everything is recorded: "All fixed costs are in", as now.

## The older widgets

Asked for by Rostom on 2026-12-30, after he approved everything above. He then asked for livelier weather icons and chose Desk's own icons in colour over emoji, which look different on every device. The same pattern for all: one lead figure, one small drawing, then the details. No new data.

- **Weather:** the icon, the temperature at the dial's figure size and the condition. Then today and up to three days, one per line: day, icon, low, a bar from low to high, high. All the bars share one scale, and a marker on today's shows the temperature now. The unit setting still applies. The eight icons stay inline SVG and gain colour: yellow sun and lightning, grey clouds and fog, blue rain and snow. Each keeps its name for screen readers, and the condition stays in words beside the large one.
- **Sunrise:** the arc takes the dial's size and stroke and fills up to the sun. The time of the next sunrise or sunset stands inside, with its word; sunrise and sunset beside it; "Sunset in 2 h 50 min" and the day length below. The time zone line and the all-day and all-night wording stay.
- **Currency:** "1 EUR = 1.1842 USD" leads, then the rate's date, then the day and 30-day changes side by side with arrow and word. The converter moves under the rates. Several currencies still scroll, and "not available yet" stays. No graph: the figures hold no history.
- **Countdown:** the nearest date leads ("12 days", its name, its date); the rest are a list under a hairline. "Today" and "Tomorrow" lead as words. The empty state stays.
- **World clock:** each city keeps one line with its difference and time, over a 24-hour bar with a marker. The coloured stretch is 6 am to 6 pm on that city's clock, not its real daylight. "Tomorrow" and "Yesterday" stay beside the difference.
- **Stocks and Top headlines** do not change. A stock tile already leads with its close, arrow and word; headlines are text, and the Guardian's terms fix where the credit stands.

Colour: this widens the exception below by three uses. The scale yellow marks sun and daytime (Sunrise, World clock); today the sun dot is Delay Amber, which should only mean pending. One fixed blue draws rain, snow and temperature bars. A grey, one value per theme, draws clouds and fog. None is used on text or elsewhere.

Drawings are hidden from screen readers; the figures beside them are text. The phone summary lines do not change.

Tests: unit tests for each widget's lead figure and drawing, with equal highs and lows, temperatures below zero, before sunrise, after sunset, polar days, one and several currencies, one and several dates, and a city on another day. The existing e2e and baselines follow.

## Colour rule

Approved by Rostom on 2026-12-30 and written into `DESIGN.md` (The Health Scale Exception) and ADR-0008. The six scale colours together appear on these two dials only; the weather colours appear in the weather family's drawings only. Amber still means pending and red still means over or broken everywhere else.

## Tests

- Core: every band edge for the marker position and the advice; `daysInMonth` in a leap February and across time zones.
- Web unit: both dials with a figure, at the end of the scale and with figures missing; spend pace on track, over, with no budget and with no `daysInMonth`; fixed costs with some left and all in.
- API: the new field; `openapi.json` regenerated.
- e2e `ci`: `widgets-new-kinds.spec.ts` and `widgets.spec.ts` follow the new wording; nothing overflows at 360 and 1280; axe.
- Visual baselines re-recorded in CI. Design tools as CLAUDE.md asks.

## Delivery

Branch `feature/012-widget-dials`, from `feature/011-today-widgets`. These commits ship inside PR #69, not as their own PR (Rostom, 2026-12-31). No flag: this changes the look of existing widgets (constitution 1.1.1).

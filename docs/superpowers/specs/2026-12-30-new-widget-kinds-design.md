# Rain and UV, Countdown and World clock widgets

Date: 2026-12-30. Rostom asked for all three, built in PR #69. The details below are the recommended choices, approved by Rostom the same day.

## Goal

Three more kinds of widget on the pattern the existing ones follow. Each kind can be added once, shows on Today and, when starred, on Month, and has its own flag, on by default (Rostom asked for every widget on by default, 2026-12-30).

Not in this version: rainfall in mm, hourly rain, yearly repeating dates, more than one widget of any of these kinds.

## Approaches

- **Rain and UV** reads the forecast Desk already stores per place, with two more daily fields. A separate request would double the calls. Open-Meteo counts a request for more than ten variables as more than one call (pricing page, read 2026-12-30); these two bring ours to exactly ten, which is why rainfall in mm is left out.
- **World clock** finds cities through the existing place search. The browser's own time zone list needs no network but has no Mumbai, Beijing or San Francisco.
- **Countdown and World clock** keep their list in `widgets.settings`. Their own tables would add a migration and ownership rules for at most six small rows.
- Days left and the time in each city are worked out in the browser from the list, so both stay right offline and after midnight. Figures computed by the server would go stale.

## Contracts

Kinds, in this order after `stocks`: `rain_uv`, `countdown`, `world_clock`. Flags `widgets.rain_uv`, `widgets.countdown`, `widgets.world_clock`.

| Kind | Settings | Figures |
| --- | --- | --- |
| `rain_uv` | none; needs a place, like `sunrise` | `{ place, days: [{ date, rainChancePct: int or null, uvIndex: number or null }] (today first, up to 4), observedAt, staleSince?, attribution }` |
| `countdown` | `{ dates: [{ name, date }] }` | `{ dates: [{ name, date }], timeZone }`, `timeZone` being the person's |
| `world_clock` | `{ cities: [{ name, timeZone }] }` | `{ cities: [{ name, timeZone }], timeZone }` |

Rules, checked in `packages/core/src/widgets/settings.ts`:

- `dates`: 1 to 6. `name` is 1 to 40 characters after trimming, with no control characters. `date` is a real `YYYY-MM-DD` between 1900 and 2199. A past date is accepted, or changing another date would fail once one had passed. The same name and date twice is refused.
- `cities`: 1 to 6. `name` is 1 to 80 characters after trimming, with no control characters. `timeZone` is one `Intl.DateTimeFormat` accepts. The same name and time zone twice is refused.
- Unknown keys are refused, inside the list items too. Coordinates are never sent or stored for a city.

`rain_uv` with no place borrows the first weather widget's place, as `sunrise` does. Place, reading, staleness, pause and causes all work as for `sunrise`. A stored reading from before this change lacks the two fields: it counts as due for a refresh and the widget is `empty` until it arrives. A null value shows as "not available", never as 0.

## What people see

- **Rain and UV:** the place, "70% chance of rain", "UV 2 · Low", then the next three days with both values. UV words follow the WHO bands on the rounded index: 0–2 Low, 3–5 Moderate, 6–7 High, 8–10 Very high, 11 and over Extreme. The word is always shown; colour never carries it. Phone line: "Rain 70% · UV 2 Low". It carries the Open-Meteo credit.
- **Countdown:** soonest first; "Today", "Tomorrow" or "12 days", and the date. Past dates leave the tile and stay in its settings, marked "Passed", until deleted. When all have passed: "No dates coming up", with a way into settings. Phone line: "Lisbon trip · 12 days".
- **World clock:** city, time as in the rest of the app, and the difference from the person's own time zone: "+9 h", "−5 h", "+5 h 30 min" or "Same time", with "tomorrow" or "yesterday" when the date there differs. It ticks on the minute, and stops while the tab is hidden. Screen readers are not told about each tick. Phone line: "Tokyo 22:24 · New York 08:24".
- Neither Countdown nor World clock shows "as of", since neither reads a source.

Settings for the last two list the entries, each with a Remove button naming it, and a form to add one: a name and a native date field, or the place search. Six entries hides the form and says why. The last entry can't be removed; the widget itself can be. Changes save at once, as in the other widgets' settings.

## Release

Migration 0028 inserts the three flags, on. An older copy of the web app that meets a kind it doesn't know must not break the rest of the strip.

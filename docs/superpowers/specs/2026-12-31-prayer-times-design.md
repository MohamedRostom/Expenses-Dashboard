# Prayer times widget, and widget settings in Settings

Date: 2026-12-31. "Rostom" marks his answers of 2026-12-30 and 2026-12-31. The rest are Claude's calls, made under his instruction to find the best view and build it without stopping for approval.

## Goal

A glance says which prayer is next, when it is and how long is left, and the whole day is there to check. Every option can be changed from Settings, not only from a widget's menu (Rostom).

Not included: congregation (iqamah) times, notifications, the Hijri date, more calculation methods.

## Approaches: the view

Three layouts were drawn with the real tokens at the real frame size (12rem high, 14rem at the narrowest).

- **A. A large time, the day in a grid of six.** The biggest lead figure. The day reads across and then down, which is not how a timetable is read.
- **B. A dial with the next prayer, the day in a list beside it. Chosen.** The same shape as Sunrise, and the dial Rostom chose for spec 012. The day reads top to bottom. Its cost: the lead figure is smaller than in A.
- **C. A plain timetable.** Isha is cut off in a 12rem frame and nothing leads.

## Approaches: the options

- **Every widget's settings form open on one page.** Up to four place searches on one screen, very long at 360 px.
- **One row per widget with its current value and a Change button, which opens the widget's own settings sheet. Chosen** for the other widgets: nothing is built twice and the page stays short.
- **Prayer times gets its own tab with every option open** (Rostom asked for the tab), beside today's times, so the effect of each change shows at once.

## The widget (kind `prayer_times`, flag `widgets.prayer_times`)

- One per person, like every kind but weather. It needs a place; without one it takes the first weather widget's.
- The flag is on for everyone through migration 0030, like the other widgets (Rostom's decision of 2026-12-30 for widgets).
- Times are worked out in the browser by `adhan` 4.4.6 (MIT, no dependencies), a dependency of `apps/web` only. No API, no key; it works offline.
- Left: `ScaleDial`, filled in the text colour from the previous prayer to the next, with the next time, its name and "in 1 h 5 min". No scale or weather colour: `DESIGN.md` keeps those for other widgets.
- Right: Fajr, Sunrise, Dhuhr, Asr, Maghrib, Isha with their times in the place's zone, 24-hour like Sunrise. The next prayer's row is marked by the selection colour, by weight, and by `aria-current="time"`. The list is at most 12rem wide.
- Below, only when needed: "Tomorrow" when the next prayer is on the place's next calendar day, and the zone by its city ("Buenos Aires time") when the place's zone is not the person's.
- Phone line: "Asr 13:44 · in 1 h 5 min".
- No "as of", no stale or offline note: nothing here is a reading.

### Rules for the times

1. All arithmetic is on instants, never on wall times, so clock changes don't matter.
2. The day is the place's calendar day. The library can answer for the day after (Samoa); if Dhuhr falls on another date, ask again one day earlier or later.
3. The next prayer is the first one after now over yesterday, today and tomorrow. In a northern summer yesterday's Isha can still be ahead at 00:30.
4. Sunrise is listed but is never the next prayer.
5. The list shows the day that owns the next prayer, so the dial and the list always agree. After Isha that is tomorrow.
6. The short-nights rule is always passed. The library's own default is the middle of the night, which gives Manchester 01:11 for Isha on 21 June instead of 23:40.
7. In polar places some times do not exist. Each missing time is a dash read out as "not available"; the others stay. With no next prayer at all: "Prayer times can't be worked out here today." Near polar night the library also gives nonsense Asr values, so Asr is kept only between Dhuhr and Maghrib (offsets aside), or with no Maghrib only in polar day.

### Settings, in `widgets.settings`

| Key | Values | Default |
| --- | --- | --- |
| `method` | `muslim_world_league`, `moonsighting_committee` | `muslim_world_league` (Rostom) |
| `asr` | `standard` (Shafi'i, Maliki, Hanbali), `hanafi` | `standard` (Rostom) |
| `shortNights` | `twilight_angle`, `seventh_of_the_night`, `middle_of_the_night` | `twilight_angle` |
| `offsets` | whole minutes, -60 to 60, for `fajr`, `dhuhr`, `asr`, `maghrib`, `isha` | 0 each (Rostom: per prayer) |

Every key may be left out; the server fills the defaults when it builds the figures. An unknown key or value is refused with 422. Moonsighting Committee has its own rule for short nights, so that option is hidden for it.

Figures: `place`, `lat`, `lon`, `placeTimeZone`, `showZone`, and the four settings with their defaults filled in. The browser needs nothing else.

### No weather calls

The forecast refresh covers every saved place. A place that only a prayer times widget uses is left out, or each one would spend Open-Meteo quota for nothing.

## Settings

Six tabs: Account, Preferences, **Widgets**, **Prayer times**, Look and feel, Your data. The row scrolls sideways at 360 px and the selected tab is scrolled into view.

- **Widgets** (`#sg-widgets`): the panel `#st-widgets`, with one row per widget the person has: its name, its current value (places, currencies, dates, cities) and "Change", which opens the same sheet as the widget's menu. Stocks links to its tab, Prayer times to its Settings tab, Spend pace and Fixed costs to Categories, Top headlines to News topics below. Then the temperature unit, once. The News topics panel (`#st-news`) moves here. Loading, error and empty states; empty links to Today.
- **Prayer times** (`#sg-prayer`, panel `#st-prayer`): shown while the flag is on. Place, method, Asr, short nights, and a table of today's six times with minus and plus buttons for each prayer's minutes. Buttons, because a phone's number pad has no minus key. Each change saves by itself; quick presses are sent together. A failed save returns to the saved value and says so.
- Without the widget: one line, and Add. With a weather widget, "Add for Manchester"; otherwise the place search.
- The widget's own Settings menu item opens the same component in the sheet.

## Tests

- Core: every setting valid, invalid, unknown and left out.
- Web unit: fixed times for Manchester (31 December and 21 June, each method and short-nights rule), Cairo and Apia; Reykjavik's Isha after midnight; both London clock-change days; a place in another zone; Tromsø in June and December; offsets; Hanafi. A property test: for any place up to 48° and any instant, the next prayer is ahead by less than 24 hours and Dhuhr is on the asked date.
- API: create, patch, borrowed place, defaults, refusals, ownership, export, and no forecast call for a prayer-only place.
- e2e `ci`: add, change every option from the tab, reload, and the widget agrees; Change from the Widgets tab; phone line; axe; no sideways overflow at 360 and 1280.
- Visual: baselines re-recorded in CI.

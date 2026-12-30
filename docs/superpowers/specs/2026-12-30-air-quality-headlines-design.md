# Air quality and Top headlines widgets, Today on for everyone, and the after-midnight fix

Date: 2026-12-30. Rostom asked for all four, built in PR #69. The details below are Claude's recommended choices.

## Goal

Two more widget kinds on the pattern of `2026-12-30-new-widget-kinds-design.md`: one per person, on Today and, when starred, on Month, each with its own flag, on by default. The Today page goes on for everyone with the release. Weather and Sunrise stop showing yesterday's figures after midnight.

Not in this version: pollen, an air quality forecast, a choice of index, several places for one person, ranked or picked headlines, a story popup in the widget.

## Approaches

- **Air quality source:** Open-Meteo's air quality API, the same free and keyless provider as the weather (ADR-0005). It is another host and another request, so it is made only for places that have an `air_quality` widget. A second provider would need a key and its own terms.
- **Air quality storage:** a small table, `air_readings`. Extra columns on `weather_readings` would mix two refresh clocks: a row made for air alone would look like a fresh forecast.
- **Headlines:** the browser reads `GET /news/stories` itself. Putting stories in `GET /widgets` would be less code, but the installed app keeps that answer for offline use with no age limit, and the Guardian allows 24 hours (ADR-0013).

## Contracts

Kinds, in this order after `world_clock`: `air_quality`, `headlines`. Flags `widgets.air_quality`, `widgets.headlines`.

| Kind | Settings | Figures |
| --- | --- | --- |
| `air_quality` | none; needs a place, like `sunrise` | `{ place, index: int or null, pm25, pm10, no2, o3: number or null (µg/m³), observedAt, staleSince?, attribution }` |
| `headlines` | none | `{}`: never a story |

- `index` is the European AQI, everywhere in the world, rounded. Bands: up to 20 Good, 40 Fair, 60 Moderate, 80 Poor, 100 Very poor, above that Extremely poor.
- With no place, `air_quality` borrows the first weather widget's, as `sunrise` does.
- The request is `current=european_aqi,pm2_5,pm10,nitrogen_dioxide,ozone&timezone=auto`, to `https://air-quality-api.open-meteo.com/v1/air-quality`. Calls are counted as `open_meteo.air_quality`, with their own failure streak and their own pause (`widgets.air_paused_until`), so a refusal there never stops the weather. Refreshed hourly for people active in the last 24 hours, on create, on a change of place, and by the Refresh button. Purged after 7 days idle, like weather readings.
- Without `GUARDIAN_API_KEY` the `headlines` kind is off, as `news` is. `GET /news/stories` answers when `news` or `widgets.headlines` is on for the person. The `news` flag itself does not change: the News tab stays off.

## What people see

- **Air quality:** the place, "European AQI 25 · Fair", then PM2.5, PM10, NO₂ and ozone in µg/m³. The word is always shown; colour never carries it. A null reads "not available", never 0. Phone line: "AQI 25 Fair". The strip's credit adds "Air quality by CAMS ENSEMBLE data provider, via Open-Meteo.com", which the source requires.
- **Top headlines:** the five newest stories from the topics the person chose, newest first, each story once. "Top" is newest, not an editor's pick: the Guardian's search has no ranking. Full headline as a link to the article in a new tab, topic, byline and age, then the "Powered by The Guardian" credit. The number of stories per topic set for the News tab limits what is there to pick from.
  - Phone line, closed: "The newest from your topics". No headline there, because the credit has to stand beside every story.
  - It re-reads as the News tab does, and hourly while the page stays open. Stories go after 4 hours without a successful read. No as-of chip and no "last reading" note; offline it says so in its own words.
  - Its settings link to News topics in Settings, which now show when either flag is on. No topics chosen: a line and the same link.

## Today for everyone

Migration 0029 sets `panels.today` on. The provider flags stay off, so in production Calendar would offer a link to an empty Connections page and Inbox would say mail can't be connected. Each panel therefore shows only where a provider flag that can fill it is on (calendar: Google Calendar, Microsoft, standards; mail: Google Mail, Microsoft, standards), and the Connections link in Settings only where any is. With neither panel, Today is the widgets, and doesn't ask for the panels' data. With no widgets either, it says so beside Add widget.

## After midnight

A stored forecast outlives its first day. Dropping the days before today, in the place's own time zone, moves into the one function Weather, Sunrise and Rain and UV all read through. When no day is left the widget is empty, or an error when the cause is known.

## Release

Migration 0029: the table, the two widget flags on, `panels.today` on. The rollback note in `docs/DEPLOYMENT.md` covers the two new kinds as well.

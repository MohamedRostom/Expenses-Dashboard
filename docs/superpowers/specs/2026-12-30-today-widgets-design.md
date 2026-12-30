# Widgets on Month and Today: design

Date: 2026-12-30. Status: approved by Rostom 2026-12-30. Branch: `feature/011-today-widgets`.

## Why

Rostom wants at most 8 widgets on the main page (Month) and no limit on Today. Month stays a short glance; Today is where a person keeps everything they check each day.

## Goals

- One collection of widgets. Today shows all of it; Month shows the starred ones, at most 8.
- Each page keeps its own order. A widget is set up once, and changing it changes both pages.
- Nobody's Month page changes on release: every existing widget starts starred, in its current order.

## Not in this version

New kinds of widget (the next piece: Rain and UV, Countdown and World clock are proposed, not agreed), a third page, more than one widget of a kind other than Weather, and switching Today on in production.

**It has failed if** a widget disappears from someone's Month page, a full Today page slows Month down, or someone has a widget they can neither see nor bring back.

## How it works today

Both pages mount the same `WidgetStrip.vue` over the same list from `GET /widgets`, in one order (`widgets.position`). `WIDGET_LIMIT` (8) covers the whole list. Every kind except Weather is limited to one. Today is behind `panels.today`.

This replaces two rules in spec 003: the same arrangement on both pages (FR-001) and eight widgets per user (FR-002).

## Approaches

| | Trade-off |
|---|---|
| **1. A Month position on each widget (picked by Rostom)** | One nullable column. Smallest change, and existing widgets move over in one statement. A third page would need another column. |
| 2. A table of page, widget and position | Ready for more pages, but more code for something nobody has asked for. |
| 3. A plain on/off star | Ruled out: both pages would have to share one order. |

## What people see

```
TODAY   [+ Add widget]                      ↻
 ┌ Weather ★ ┐ ┌ Stocks ★ ┐ ┌ Sunrise ☆ ┐
 └───────────┘ └──────────┘ └───────────┘   every widget, wrapping

MONTH   [+ Add widget (5 of 8)]             ↻
 ┌ Weather ┐ ┌ Stocks ┐ ...                 starred only
```

| Action | On Today | On Month |
|---|---|---|
| Add | Added, not starred | Added and starred |
| Duplicate (Weather) | The copy is not starred | The copy is starred |
| Star | Toggles; a new star goes last on Month | No star control |
| Remove | Deletes, after the usual confirmation | Takes the star off, with no confirmation; a toast offers Undo |
| Move | Changes Today's order | Changes Month's order |

- **Month full:** starring a ninth is refused with "Month is full (8 of 8). Unstar one first." On Month, Add and Duplicate are disabled at 8, as now.
- **Add on Month lists hidden widgets first.** Widgets that aren't starred appear at the top of the sheet with "Show on Month". Without this, someone with an unstarred Sunrise couldn't add Sunrise on Month, because they already have one.
- **Today switched off for someone:** there are no stars, and Remove on Month deletes after confirmation, as now. Unstarred widgets are kept and can be brought back from the Add sheet.
- **The star** is a toggle button of at least 44px, named "Show on Month", with `aria-pressed`. Its state is never shown by colour alone, and changes are announced in the strip's live region.

## Data

Migration 0026, hand-written like 0012 onwards:

- add `month_position integer null` to `widgets`; null means not starred
- set `month_position = position` on every existing row
- add a deferrable, initially deferred unique constraint on `(user_id, month_position)`, like the one on `position`

## API

- `GET /widgets?page=month|today`. `month` returns starred widgets in Month order, and works out figures for those only. `today`, the default, returns all of them.
- Each widget gains `starred: boolean`. The response's `limit` is 8 for `month` and 50 for `today`.
- `POST /widgets` takes an optional `starred`. Left out, the widget is starred while Month has room (changed while planning: an old cached app adding on Month would otherwise see its widget vanish after the update). The new app always sends it. `PATCH /widgets/:id` takes `starred`; starring twice changes nothing.
- `PUT /widgets/order` takes an optional `page` (default `today`) and must list every widget on that page exactly once.
- A ninth star is `409 month_full`. A fifty-first widget is `409 limit_reached`.
- The Add sheet on Month needs the unstarred widgets' kinds and places without their figures, so `GET /widgets?page=month` also returns `hidden: [{ id, kind, place }]`.
- Starring and unstarring are written to the audit trail. The data export includes `monthPosition`.

The defaults keep an old cached copy of the app working: it asks for no page and gets every widget.

## Constraints

- **The safety cap of 50** isn't shown until someone reaches it. Desk is public and every weather place uses a shared free allowance.
- The installed app must still show the last widgets offline. Its cache rule matches `/widgets` exactly and keeps one entry, so it has to accept `?page=` and keep one entry per page.
- No new feature flag: the stars appear only where `panels.today` is on. Without it, Month looks and works as before.
- Month must keep its load budget (SC-004 in spec 003), and the strip must still not delay Today's calendar and inbox panels.

## Tests

- **Core and API:** 8 stars pass and the ninth fails; 50 widgets pass and the next fails; each page's order is independent; Month works out no figures for unstarred widgets; the migration keeps order and stars everything; the ownership matrix covers every changed route.
- **Web:** the actions table above, on each page, with Today on and off.
- **e2e:** add on Today, star it and see it on Month; remove it from Month and find it still on Today; Month full; an unstarred widget brought back from the Add sheet with Today off; keyboard only, and axe.
- **Visual:** Today with 12 widgets, and Month, at 360 and 1280 in both themes.

## Calls made while writing, for Rostom to check

1. The safety cap is 50.
2. Removing on Month needs no confirmation, because nothing is deleted, and it can be undone.
3. The Add sheet on Month offers unstarred widgets first.
4. A copy made on Today is not starred; a copy made on Month is.

## Left to the builder

The star's icon and position in the widget header, how the store switches between pages, and test file layout. UI work follows the design-tool steps in `CLAUDE.md`.

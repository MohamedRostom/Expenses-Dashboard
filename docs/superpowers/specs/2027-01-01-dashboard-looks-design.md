# Dashboard looks: sixteen designs and twelve backgrounds to choose from

Date: 2027-01-01. Rostom chose every design and background himself, from the examples at https://claude.ai/artifact/KE1PGRSbqXK8M2JzUcmTta, and added the five newer ideas the same day. Build order agreed: the shared switch and the backgrounds first, then designs two or three at a time. Lines marked *(call)* are Claude's.

## Goal

A person picks how Desk looks in Settings › Appearance: a **design** (how panels, type and the Month layout are drawn), a **background**, **corners** and **spacing**. The choice is saved to the account and applies to every screen.

It fails if any design hides or changes a figure, if text falls under AA anywhere, if a screen overlaps or scrolls sideways at 360, if the wrong design flashes on load, or if someone who never opens the picker downloads any of it.

Not in this version: designs made by users, a design per device, new fonts to download, and designs for the landing page or signed-out pages.

## Choices

- **Designs:** `glassy` (default, what ships today), `departures`, `ledger`, `focus`, `mosaic`, `newspaper`, `terminal`, `receipt`, `poster`, `instruments`, `blocks`, `calendar`, `transit`, `blueprint`, `ticket`, `chalkboard`.
- **Backgrounds:** the six that exist plus `daylight`, `dunes`, `tide`, `city-lights`, `contours`, `drizzle`.
- **Corners:** `own` (default), `square`, `round`. Round dials and rings stay round.
- **Spacing:** `comfortable` (default), `compact`.

## How it works

- **Saved** in `users.design`, `users.corners`, `users.spacing` and the existing `users.motion_preset`, through `PATCH /me`, with CHECK constraints equal to the contract lists.
- **Flag** `appearance.looks` *(call)*: off by default, like Event horizon, until Rostom has looked at it on a phone and a laptop. With it off, the saved values stay but show as Glassy, `own`, `comfortable`, and a new background shows as `none`.
- **One HTML, one stylesheet per design.** `<html data-design="ledger">` and every rule in `packages/ui/src/designs/ledger.css` starts with `:root[data-design='ledger']`. Glassy has no attribute and no file. A stylesheet loads only when its design is chosen, and the attribute is set only after it has loaded. Markup is added only where CSS cannot do it: a ring (Focus, Instruments) and a month calendar (Calendar).
- **Tokens first.** A design mostly changes the middle level of tokens (surface, border, radius, shadow, type). Component rules come after, for what tokens can't say.
- **Opaque designs use the solid panel path** *(call)*. A design that isn't glass sets `data-panels="solid"` in effect, so the existing fallback, which already drops blur, sheen and edge, does the work. The translucency and opacity controls say they don't apply.
- **Always-dark designs** (Departures, Terminal, Blueprint, Chalkboard) set the effective theme to dark, whatever the saved theme. Event horizon already does the same.
- **The user's own choices win.** A chosen accent, font, corner or spacing beats the design's. The accent is still nudged until it shows, against the design's own surfaces.
- **No flash.** The last look is kept in localStorage and its stylesheet is awaited before the app mounts, for at most 1 s. Signing out clears it. Offline, the service worker serves the stylesheet.

## Each design

The eleven in the example page follow it. The colours, grids and type there are the reference; the app's real markup, tokens and tint caps win where they differ. The five new ones:

- **Calendar.** The month as a grid of days, each with its total and a fill that deepens with spend, at the top beside what is left. Shows which days cost the most. Picking a day scrolls to nothing and filters nothing in this version *(call)*. Days with no spend read as zero, days ahead are blank. A list view for screen readers is the same table.
- **Transit map.** A route: entries are stops on a thick line in the accent, category budgets are lines with a terminus at the budget, tiles are station signs with a roundel. White or near-black ground.
- **Blueprint.** Always dark: blueprint blue, a fine drawing grid, white hairline boxes with corner ticks, dimension lines under figures, mono capitals.
- **Ticket.** Boarding-pass cards: each tile and panel has a perforated edge with half-round notches, and a coloured stub carries the label.
- **Chalkboard.** Always dark: slate green, chalk-white dashed and slightly uneven strokes, hatched bars, a wooden frame. Words stay in the system font, because nothing is downloaded.

Every design covers every signed-in screen: Month, Year, Today, News, Stocks, Settings and its sub-screens, Import, Bin, a category, the dialogs, sheets, menus, toasts and the navigation. Only Month (and Today's widgets) get a layout of their own. Elsewhere the design restyles what is there.

## Backgrounds

CSS and inline SVG only, drawn in the ground's tint at no more than the existing cap, so a stop is never stronger than today's warm ground. `transform` and `opacity` animate; nothing else. All the existing stop rules apply: reduced motion, reduced data, pause, hidden tab. Only the chosen background's elements are in the page. Daylight uses fixed skies by local time, refreshed each minute, and its dark skies stay under mid grey. Drawings are seeded, so a background looks the same on each visit. The hairlines of Contours and Drizzle may carry up to 43 % of the tint in dark, because lines this thin average away under the panels, with `--color-fg` held at 4.5:1 on the line itself. Under Daylight and City lights, muted text is mixed towards the text colour.

## Accessibility

- Text 4.5:1, bars and control edges 3:1, in both themes, for every design, and for text that sits on the bare ground. Status never relies on colour alone.
- Reading and tab order follow the HTML. A design may move a block visually only when nothing focusable jumps past something else a sighted keyboard user would reach first *(call)*: Receipt, which puts entries above totals, is allowed because totals hold no controls apart from "Set a budget".
- Targets stay 44 px on phones, also in compact. Focus is always visible. Forced colours fall back to system colours.

## Tests

- **Unit:** the lists equal the migration's; flag off; the effective theme and panels; stylesheet before attribute; a failed stylesheet keeps the current look; boot from the cache; each CSS file's rules all start with its own selector.
- **API:** save, reject an unknown id, ownership.
- **e2e `ci`:** one audit, run for each design over each main screen, both themes, 360 and 1280: no overlap, no sideways scroll, no text outside its panel, contrast, axe. Picking a design survives a reload without a flash.
- **Visual:** as built, Month for each design under the light colour scheme (always-dark designs draw dark), Glassy Month for each new background in both themes, and the picker, at 360 and 1280.
- **Lighthouse:** unchanged for the default; no design stylesheet is requested.

## Docs

ADR-0015 (selectable looks, amending ADR-0008), constitution Principle VI to 1.5.0 (the identity is a family of designs over shared tokens and rules), `DESIGN.md` Designs section, CHANGELOG, `CLAUDE.md`.

# Glass that catches the light, and the motion we already approved

Date: 2027-01-01. Rostom asked for a better design through "motion and reflections", chose option B ("light that answers") from three, and approved this design the same day. Lines marked *(call)* are Claude's.

## Goal

The app should feel alive when something happens and stay still when nothing does. Light on the glass says "this just changed". It also builds the motion `DESIGN.md` has specified since T027a, which exists only in the mock-ups: in the app, little moves beyond dialogs, toasts, buttons, tabs and navigation colours.

Not in this version: light that follows the pointer, phone tilt, route transitions, and three separate fixes found in the same review (the greeting is always "Good morning", over-budget bars can look empty on the shared scale, and widgets push "Left this month" down the page).

It fails if the figures are harder to read, if anything moves without a cause, or if a page gets measurably slower.

## Approaches

- **A. Still light.** A brighter edge and a soft sheen that never move. Cheapest, but the reflections don't respond to anything.
- **B. Light that answers (chosen).** A, plus one sweep when a figure changes and a brighter edge on hover. The light carries meaning, and the sweep works on phones.
- **C. Light that follows the pointer.** The most striking, but it redraws over blurred panels, does nothing on a phone, competes with the figures and needs an ADR-0008 amendment.

## Reflections

- **Still light.** `.surface` (`packages/ui/src/surface.css`) gets a brighter top-left edge and a soft sheen behind its content. Values are tokens in all three theme states. As built: dark panels have the bright edge but no sheen (0), because even 1 % takes red text under 4.5:1 over the palest Aurora (set during the build; Rostom had approved a 5 % sheen, and accepted the change on 2027-01-01). Off for solid panels, no `backdrop-filter` support, forced colours and reduced transparency. The sheen scales with `--panel-opacity`, and Event horizon keeps its firmer glass. *(call)* The sidebar and bars get the edge but not the sheen, because they sit over scrolling content.
- **Filled departure tile.** It has no glass, so it takes the edge and the sweep only *(call)*. Its edge is white at 38 %. Its resting text must still pass AA on any chosen accent.
- **Sweep.** One diagonal band of light crosses a tile or widget once, within `--motion-slow` (280 ms), when a figure on it changes. It moves by `transform` inside its own clipped, `aria-hidden` layer with no pointer events. The frame itself must not clip: a widget's menu is taller than its frame. In the light theme white light barely shows on white glass, so the band has faint edges in the ground's tint (Rostom, 2027-01-01, from the playable examples: https://claude.ai/artifact/WfSaYDCu82foX1fDMYYV9r). Its strength there is approved as shown: light band white at 95 % with 16 % tint edges, dark band white at 20 %, filled tile white at 30 %. At that strength the band passes under AA for an instant (the filled tile's text from 5.0:1 to 2.7:1, muted text on dark glass to 3.9:1); resting states pass, and `DESIGN.md` records the exception.
- **Hover.** Under `@media (hover: hover)` a tile or widget rises 1 px, its shadow deepens and its edge brightens, over `--motion-fast`.

## Motion

- **Old figures stay during a reload.** This comes first, because the rest depends on it. Today `store.loading` goes true on every `loadMonth()` (month change, add, back online) and `MonthView.vue` swaps the figures for a skeleton, which removes the elements that should animate. After this change the skeleton shows only when there is nothing to show yet.
  - Same month: the figures stay as they are, with `aria-busy`. Deleting an expense now reloads the month, so its totals turn over.
  - Another month *(call)*: the old figures stay but muted, `aria-busy` and `inert`, until the new ones arrive, so they can't be read or edited as the new month's. If the load fails, the error state replaces them, as now.
- **Arrival flip.** A figure turns over once (`rotateX`, `--motion-base`) when new data changes it, together with the sweep. Never on first render, on a month change, or when the value is the same. The text changes at the start of the flip, not halfway, so a test or screen reader never reads the old value. Applies to `Tile` values, an entry's amount when its rate arrives, and widget figures. Clocks and countdowns that tick each minute don't count as new data *(call)*.
- **Settle-in.** Panels and tiles rise 8 px and fade in once per page load, staggered by `--motion-stagger`, at most six steps. Not repeated on navigation within the app *(call)*.
- **Lists.** An added widget or entry drops in, a removed one leaves, and the others glide (FLIP), including widget moves by drag and keyboard. Sorting, filtering, "View all" and a month change stay instant. Row height never animates; an entry and its rate row move together, and row divider lines move with them (`border-collapse: separate`). A deleted entry disappears at once and the others close the gap, because a table row cannot leave the flow without breaking the columns. The entry motion starts as the add sheet closes, however late the save answers.
- **Bars.** On a month change, category bars go from the old length to the new one over `--motion-slow`, by `transform`. Never on first render or on a background refresh. The spend-pace track does not glide: it always shows the current month. Its figures still turn over.
- **Reduced motion.** All of it is off: values swap at once, nothing sweeps, and the still light stays.

## Constraints

- CSS and Vue only, no new dependency, migration or flag; the one added request is the reload after a delete (a change to the look of existing screens needs none).
- Only `transform` and `opacity` animate (the hover shadow excepted, as `DESIGN.md` already allows). Every duration is a token; none passes 280 ms. Nothing new loops.
- Focus is never lost when a list animates. The widget strip's focus handling (`focusAt`, `followBack`) must keep working while a removed widget is leaving.

## Risks

- **Settle-in and LCP.** An element that starts transparent can delay LCP. Measure Lighthouse medians on `/` before and after; if the median falls, the departure tile doesn't fade.
- **Entries table.** `TransitionGroup` needs keyed `<tr>`s, and an entry can be two rows passed through a `DataTable` slot. If that gets complicated, animate only enter and leave there and keep FLIP for widgets.
- **Keeping old figures** touches the offline path (`store.error` with a pending queue). The existing offline e2e must pass unchanged.

## Tests

- **Unit:** the flip and sweep run on a changed value, and not on first render, an equal value or a month change; old figures stay during a reload; a failed month change shows the error and never old figures; bars animate only on a month change; tokens exist in all three theme states.
- **Contrast:** the composite test adds the sheen at its brightest under text (resting states; the moving sweep is the recorded exception), for both themes, every preset and a black or white tint, and the edge and sweep on the filled tile.
- **e2e `ci`:** adding an expense changes the tile without a skeleton; switching month quickly ends on the right figures; removing a widget keeps focus where it is today; under reduced motion nothing animates; axe passes.
- **Visual:** baselines re-recorded in CI (`update-snapshots.yml`). Most screens change, because the still light is on every panel.
- **Lighthouse:** medians on `/`, Settings and Stocks compared with `main`.

## Docs

`DESIGN.md`: a "Reflections" section, a line in Do's and Don'ts (the light sweeps only when a figure changes), and the calls above. An "As built" note in ADR-0008, and a CHANGELOG line. The commit carries a "Design tools" section per CLAUDE.md.

## Left to the builder

Exact sheen and edge values (bounded by the contrast test), the sweep's angle and width, and how a change is detected, as long as `Tile` and the widgets share one piece of logic.

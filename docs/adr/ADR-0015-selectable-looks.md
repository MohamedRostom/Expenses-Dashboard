# ADR-0015: Selectable looks

**Status:** Accepted
**Date:** 2027-01-01 (direction approved by Rostom)
**Deciders:** Rostom (owner)
**Relates to:** ADR-0008 (amended), ADR-0009 (background layer), constitution VI, `docs/superpowers/specs/2027-01-01-dashboard-looks-design.md`

## Context

ADR-0008 gave Desk one identity, Glassy V2. A person could change its colours, font and background, not how it is drawn. Rostom looked at a page of examples (https://claude.ai/artifact/KE1PGRSbqXK8M2JzUcmTta), chose every design and background on it, and added five newer ideas the same day.

## Decision

A person picks a look in Settings › Appearance. It is saved to the account and applies to every signed-in screen. A look has four parts.

- **A design**, one of sixteen: how panels, type and the Month layout are drawn. Glassy is the default and is unchanged. The other fifteen are Departures, Ledger, Focus, Mosaic, Newspaper, Terminal, Receipt, Poster, Instruments, Blocks, Calendar, Transit map, Blueprint, Ticket and Chalkboard.
- **A background**, one of twelve: the six that existed and Daylight, Dunes, Tide, City lights, Contours and Drizzle.
- **Corners:** the design's own, square or round.
- **Spacing:** comfortable or compact.

Each design is one stylesheet in `packages/ui/src/designs`, and every rule in it starts `:root[data-design='<id>']`. Markup is added only where CSS cannot do the job: a budget ring and a month calendar. A stylesheet is fetched only when its design is picked. The service worker then keeps it, so it works offline. A design changes tokens first and components second. The person's own accent, font, corners and spacing beat the design's.

The choice is stored in `users.design`, `users.corners`, `users.spacing` and `users.motion_preset` (migration 0031), and is behind the flag `appearance.looks`, on for everyone since migration 0032 (Rostom, 2027-01-01).

Every design passes one shared audit (`tests/e2e/tests/looks.spec.ts`) over the main screens, both themes, at 360 and 1280. It checks for overlap, sideways scroll, text outside its panel, contrast, hidden figures or controls, target sizes, long sums, forced colours and axe.

## Amendment to ADR-0008

ADR-0008's identity becomes the default of a family. Its surfaces, shapes, month layout and colour rules describe Glassy. Another design may draw them differently. What holds for every design: the shared tokens, figures that are never hidden or changed, AA contrast, 44 px targets on phones, visible focus, status never by colour alone, the stop rules for motion, no downloaded fonts and no chart library.

## Calls made while designing

These were Claude's, marked *(call)* in the design, and built as written.

1. The flag is `appearance.looks`. It was built off by default; on 2027-01-01 Rostom asked for it on with the release, so migration 0032 switches it on in every environment, and his look on a phone and a laptop comes before the release. With it off, saved choices are kept but show as Glassy with its own corners and comfortable spacing, and a new background shows as none.
2. A design that is not glass takes the existing solid panel path. Translucency and opacity then say they do not apply.
3. Picking a day in the Calendar design does nothing in this version.
4. A design may move a block visually only when nothing focusable jumps past something a sighted keyboard user would reach first. Receipt, which puts entries above totals, is allowed because totals hold no controls apart from "Set a budget".

Two more were made during the build.

5. Panels are never made more opaque for any of the six new backgrounds. Under Daylight and City lights the accent is nudged until bars reach 3:1, and muted text is mixed towards the text colour.
6. The hairlines of Contours and Drizzle may carry up to 43 % of the ground tint in dark, above the usual cap, with text held at 4.5:1 on the line itself.

## Consequences

Any change to a screen now has sixteen looks to hold. A renamed class can break a design, so `packages/ui/src/designs/README.md` lists the names designs rely on. The audit takes about 80 s a design, so CI runs it in its own job, in four groups, on pull requests only; `looks-ok` sums them up as the one check to require. Visual baselines grow by the new Month pictures, the new backgrounds and the picker.

Someone who never opens the picker downloads no design. Glassy's own shortfalls that the audit found are listed in the spec file as `KNOWN_GLASSY`. This work does not change them.

## Rejected

- **Designs made by users.** No way to hold them to the rules.
- **A design per device.** One choice per account is simpler, and nothing asked for more.
- **New fonts to download.** Every design uses the system faces.
- **Designs for the landing page and signed-out pages.** Out of this version.
- **One stylesheet for all designs.** Everyone would download all of them.
- **Firmer panels behind the new backgrounds.** It needed up to 99 % opacity, which is no longer glass.
- **On for everyone at once.** Nobody has yet seen the designs on a real phone.

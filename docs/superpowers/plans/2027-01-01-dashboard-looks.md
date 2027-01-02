# Dashboard looks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development.

**Goal:** Sixteen designs, twelve backgrounds, corners and spacing, chosen in Settings and applied to every signed-in screen.

**Architecture:** One HTML; `data-design`, `data-corners`, `data-spacing` on `<html>`; one lazily loaded stylesheet per design in `packages/ui/src/designs/`; opaque designs reuse `data-panels="solid"`, always-dark ones reuse `data-theme="dark"`.

**Spec:** `docs/superpowers/specs/2027-01-01-dashboard-looks-design.md`. Visual reference for 11 designs and all backgrounds: `.claude/sessions/2027-01-01-looks-examples/looks.html` (git-ignored; open it in a browser or read its CSS).

## Global Constraints

- No new dependency, no downloaded font, no image file. One migration, `0031`, hand-written like 0012–0030, with its journal entry. One flag, `appearance.looks`, `default_on = false`.
- With the flag off or on Glassy with defaults, every existing screen is pixel-identical and no design stylesheet is requested.
- Every rule in `designs/<id>.css` starts with `:root[data-design='<id>']`. Opaque designs never set `backdrop-filter`. No `!important` except to beat an inline style, with a comment.
- Design CSS must not hide any figure, control, status word or error. `display: none` is allowed only on decoration.
- User choices win: `data-font`, `data-accent`, inline accent, `data-corners`, `data-spacing`, `forced-colors`.
- Text 4.5:1, bars and control edges 3:1, both themes; targets 44 px below 1024; no sideways page scroll at 360; focus visible. Only `transform`, `translate`, `opacity` animate. Nothing new loops except the chosen background.
- Status colours never used as decoration. Figures keep `tabular-nums`.
- Commits conventional, local, no Claude attribution. Never stage `.gitignore`. UI commits carry a "Design tools" section.

## Review Focus

- Pick A then B before A's stylesheet arrives: B shows, A never flashes. (Task 2)
- Always-dark design with light theme and a custom accent: bars still reach 3:1. (Tasks 2, 5)
- Sign out: the next person's login page shows no design from the last one. (Task 2)
- A dialog opened in Receipt or Ticket is not clipped by a mask. (Tasks 9)
- Compact never brings a phone target under 44 px. (Task 5)

---

### Task 1: Contracts, database and API

**Files:** `packages/contracts/src/{look,motion,me,auth,index}.ts`, `packages/contracts/openapi.json` (generated), `packages/db/src/schema.ts`, `packages/db/migrations/0031_looks.sql` and `meta/_journal.json`, `apps/api/src/routes/{me,auth}.ts`, tests beside each and `apps/api/test/me-appearance.test.ts`.

**Interfaces — produces:**
- `look.ts`: `DESIGN_IDS` (the 16 in spec order), `CORNER_IDS = ['own','square','round']`, `SPACING_IDS = ['comfortable','compact']`, and the types `DesignId`, `CornerId`, `SpacingId`.
- `MOTION_PRESET_IDS` gains `'daylight','dunes','tide','city-lights','contours','drizzle'` after `'event-horizon'`.
- User and PATCH fields `design`, `corners`, `spacing`; columns `design text not null default 'glassy'`, `corners text not null default 'own'`, `spacing text not null default 'comfortable'`, each with a CHECK; the motion CHECK dropped and re-added; flag `appearance.looks` off.

- [ ] Failing tests: contract lists equal the migration's CHECK lists (extend the pattern used for motion); PATCH saves and returns each; an unknown id gives 400 `validation_failed`; a new account has the defaults; user B cannot see or change A's.
- [ ] Implement, regenerate OpenAPI (`pnpm --filter @desk/contracts generate:openapi`), run contracts, db and the touched API tests.
- [ ] Commit `feat(api): save a design, corners and spacing`

### Task 2: The switch

**Files:** create `apps/web/src/looks/registry.ts`, `apps/web/src/looks/boot.ts`, tests beside; `packages/ui/src/designs/ledger.css` (a stub with only the radius token, filled in Task 5), `packages/ui/src/designs/options.css` (corners, spacing); modify `packages/ui/package.json` exports, `apps/web/src/views/theme.ts`, `App.vue`, `main.ts`, `stores/session.ts` (sign-out).

**Interfaces — produces:**
- `DESIGNS: Record<DesignId, { label: string; blurb: string; dark: boolean; glass: boolean; ring: boolean; surfaces?: { light: string[]; dark: string[] }; load?: () => Promise<unknown> }>`. `dark` true for departures, terminal, blueprint, chalkboard. `glass` true for glassy, focus. `ring` true for focus, instruments. A design without `load` (not built yet) is left out of `availableDesigns()`, which the picker uses.
- `applyLook(prefs: { design?, corners?, spacing?, theme? } | null, enabled: boolean): Promise<void>`: loads, then sets or removes `data-design`, `data-corners` (`square|round`), `data-spacing` (`compact`). Last call wins. A failed load keeps the current look.
- `effectiveDesign: Readonly<Ref<DesignId>>`, set together with the attribute; `applyTheme`, `applyMotion` and `applyFreeColours` read it, so dark designs force `data-theme="dark"`, opaque ones force `data-panels="solid"` with no `--panel-opacity`, and `safeAccent` takes the design's `surfaces` when given.
- `bootLook(): Promise<void>` awaited in `main.ts` before mount, at most 1 s, from `localStorage['desk-look']` = `{design,corners,spacing,theme}`; written by `applyLook` when signed in and enabled, removed on sign-out and when the flag is off.
- A saved new background shows as `none` while the flag is off (`applyMotion` opts gain `looks: boolean`).

- [ ] Failing tests for each line above, plus: pick A then B with A slower; the signed-out pages have no `data-design`; a test over every `designs/*.css` that each selector starts with its own `:root[data-design='…']`.
- [ ] `options.css`: `data-corners='square'` sets every radius token to 0 except `--radius-round` uses; `'round'` sets `--radius-xl` 28px and fields 14px. `data-spacing='compact'` lowers panel padding, grid gaps and row padding through new tokens `--panel-pad`, `--grid-gap`, `--row-pad` that default to today's exact values; controls keep `--target-min`.
- [ ] Prove the lazy import in a production build: `pnpm --filter @desk/web build`, each design is its own CSS asset, none is referenced by `index.html`, all are in the PWA precache. Record sizes.
- [ ] Commit `feat(web): switch between designs, corners and spacing`

### Task 3: Six backgrounds

**Files:** create `packages/ui/src/motion/scenes.ts` (seeded path builders and `skyAt(hours)`), `packages/ui/src/components/BackgroundScene.vue`; modify `BackgroundMotion.vue`, `contrast.test.ts`, story; tests beside.

**Interfaces — produces:** `SCENE_IDS` (the six), `<BackgroundScene :id :thumb?>`, rendered by `BackgroundMotion` only for the chosen id and by the Settings thumbnails (still when `thumb`). `skyAt(hours: number)` returns the three sky stops and the sun colour for light and dark, and the sun position; it is pure.

- [ ] Port the drawings from `looks.html` (`const B`, `skies`, `wave`, `dune`, `ring`, `drops`) with these changes: every tinted fill uses `--ground-s1`…`--ground-s5` (capped), never the example's 42 % or 54 % mixes; move the `--ground-s*` declarations so scenes can read them; units are the element's own container (`cqw`), so a thumbnail draws correctly.
- [ ] Failing tests first: only the chosen scene is in the DOM; the same picture twice; `skyAt` at 0, 6, 12, 18, 23.99 and across midnight; contrast matrix for text on glass and on the bare ground over each scene's darkest and lightest paint, both themes, black, white and default tint; no keyframes touch anything but `transform` and `opacity`; still under `data-motion-paused` and reduced motion.
- [ ] Daylight updates each minute through the app's existing minute tick pattern, and stops when hidden.
- [ ] Commit `feat(ui): six new backgrounds`

### Task 4: The picker

**Files:** create `apps/web/src/components/appearance/LookPicker.vue` and test, `apps/web/src/looks/thumbs.ts` (the 16 small SVG drawings, from `const D` in `looks.html`; five new ones); modify `AppearanceSettings.vue`, `SettingsView.vue`.

- [ ] Shown when `appearance.looks` is on. Radio groups in the style of the existing ones: Design (name, one-line blurb, drawing), Corners, Spacing. New backgrounds join the existing background group. All save through the existing `queue()`.
- [ ] When the chosen design is opaque: the translucency switch and the opacity slider are replaced by "This design has solid panels." When it is always dark: a hint by the theme control, "This design is always dark."
- [ ] Motion colour stays hidden for backgrounds that take their colour from the background colour. Say so in one line.
- [ ] Failing tests first: picking previews at once and saves once; keyboard arrows; each thumbnail is decorative; hints; flag off shows none of it.
- [ ] Commit `feat(web): choose a design in Settings`

### Task 5: Pilot design, Ledger, and the audit

**Files:** `packages/ui/src/designs/ledger.css`; `apps/web/src/views/MonthView.vue` (layout hooks only); create `tests/e2e/fixtures/look-audit.ts`, `tests/e2e/tests/looks.spec.ts`.

**Interfaces — produces:**
- Layout hooks: the Month figures' wrappers can be flattened with `display: contents` by a design. Stable class names a design may use are listed in a comment at the top of `packages/ui/src/designs/README.md`, with the cascade rules learned here.
- `auditLook(page): Promise<string[]>`: port of `audit` in `check-looks.mjs`, for the real app: panels that overlap, text outside its panel or the viewport, sideways scroll, text contrast under 4.5 including text on the bare ground (worst ground stop), targets under 44 px below 1024, hidden figures compared with Glassy.
- `looks.spec.ts`: for each available design × Month, Year, Today, News, Stocks, Settings, Categories, an open Add dialog and an open menu × light and dark × 360 and 1280: `auditLook` is empty. axe once per design and theme on Month and Settings. One `LOOK=<id>` environment filter so a task can run only its designs.

- [ ] Write the audit, see it fail on a deliberately broken rule, then build Ledger to the reference on every screen until it is empty.
- [ ] Fix in the foundation (Task 2 files) whatever Ledger shows is missing, here rather than in later designs.
- [ ] Commit `feat(ui): the Ledger design, and an audit every design must pass`

### Task 6: Departures and Terminal
### Task 7: Newspaper and Poster
### Task 8: Focus and Instruments
Adds the ring: a decorative SVG in the primary Tile, shown only where `DESIGNS[id].ring`, with its value from spent over budget; over budget it is full and red, and the words still say so.
### Task 9: Receipt and Ticket
Masks go on a pseudo-element or on the sheet itself, never on an ancestor of a dialog, menu or toast.
### Task 10: Mosaic and Blocks
Tile colours are the design's own; the filled tile follows the accent in Mosaic.
### Task 11: Transit map and Blueprint
### Task 12: Chalkboard and Calendar
Calendar adds `apps/web/src/components/MonthCalendar.vue` (rendered only when `effectiveDesign` is `calendar`) and a pure `dailyTotals(expenses, month)` with unit tests: home-currency amounts, rate-pending entries left out and said so, week starting Monday, five fill steps of the accent at 3:1 or with the figure always shown.

**Each of Tasks 6–12:**
- [ ] Before building: `redesign-existing-projects` on Month under the new attribute. While building: `impeccable` and `design-taste-frontend`. Spec and constraints win over their advice.
- [ ] Write `designs/<id>.css`, its registry entry (`load`, `surfaces`), and let the audit fail first.
- [ ] `LOOK=<id> pnpm test:e2e --project=ci-looks` empty for both designs; read the screenshots at 360 and 1280, both themes, next to the reference; fix what looks wrong even when the audit passes.
- [ ] `npx -y impeccable@4.1.0 detect` on the stylesheet and on `/` at 360 and 1280: zero non-advisory findings or each justified.
- [ ] Commit `feat(ui): the <A> and <B> designs`

### Task 13: Docs, baselines and the full run

- [ ] ADR-0015, constitution 1.5.0, `DESIGN.md` Designs section, CHANGELOG, `CLAUDE.md`, `docs/runbooks/announce-looks.md` (the one command that turns the flag on).
- [ ] Visual tests per the spec's list. Baselines are recorded in CI.
- [ ] Every local gate on the final commit: lint, format check, typecheck, unit, API, `worker:build`, OpenAPI not stale, e2e `ci` and `ci-stocks-failures` at 1–2 workers, Lighthouse against `main`.
- [ ] `impeccable-finish-reviewer` over all designs; fix or justify each finding.
- [ ] Commit `docs: selectable looks`

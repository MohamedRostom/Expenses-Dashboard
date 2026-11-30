# Tasks: Event horizon background

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [research.md](./research.md). Regenerated 2026-11-30 after the amendment (trace once, FR-013, migration 0018); nothing had been built.

Every test is written first and seen to fail before the code it covers. Visual baselines come only from the Playwright container at `--workers=2`.

## Phase 1: Setup

Files: `docs/adr/ADR-0009-webgl-background-preset.md`, `tests/e2e/playwright.config.ts`

**Wave 1 — independent (different files):**

- [ ] **T001** [P] Write ADR-0009 "WebGL background preset" (Accepted by Rostom 2026-11-26), amending DESIGN.md's Background layer rule to allow one lazily loaded WebGL 2 preset under the same stop rules; signed-out pages keep their AuthBackdrop and the landing site its own background; record the 2026-11-30 amendment (light traced once into a table, two cross-faded disc copies) (R2, R10, R11) · docs/adr/ADR-0009-webgl-background-preset.md
- [ ] **T002** [P] Spike: draw a fixed WebGL 2 frame in the `visual` project inside the Playwright container, screenshot it twice and in two runs, and pin `--use-angle=swiftshader` in the visual project's launch arguments if the shots differ (R9) · tests/e2e/playwright.config.ts

## Phase 2: Foundational

Files: `packages/db/migrations/0018_event_horizon.sql`, `packages/db/migrations/meta/_journal.json`, `packages/db/src/flags.ts`, `packages/db/src/seed.ts`, `apps/api/test/user-motion-migration.test.ts`, `apps/api/test/all-flags.test.ts`, `packages/ui/src/motion/lens.ts`, `packages/ui/src/motion/lens.test.ts`, `packages/ui/src/motion/loop.ts`, `packages/ui/src/motion/loop.test.ts`

The stored value, the flag, the physics table and the loop controller block every story: the renderer cannot run without the table and the controller, and the controller carries the stop conditions (FR-008) and tiers (FR-010) that US2 and US3 prove end to end.

**Wave 1 — independent (different files), tests first:**

- [ ] **T003** [P] Migration test: after 0018, `users_motion_preset_check` accepts `event-horizon` and still rejects an unknown id, existing rows keep their value, and flag `appearance.event_horizon` exists with `default_on = false` and stays off when the migration's insert runs again; point the CHECK-lists-every-id assertion at 0018 instead of 0012 · apps/api/test/user-motion-migration.test.ts
- [ ] **T004** [P] Expect `appearance.event_horizon` in the all-flags check · apps/api/test/all-flags.test.ts
- [ ] **T005** [P] Lens unit tests (FR-003, FR-013, SC-004): `buildLensTable()` captures every ray with b < 3√3/2 and none just above it; a ray's least r on the table satisfies b² = r³/(r - 1) within 0.5 %; at b = 200 the escape angle exceeds π by 2/b within 5 %; values stay in [0, 1]. `epochs(t)`: both phases stay in [0, 1) and the two weights sum to 1 at any t up to one week; weights are continuous as t crosses a restart; a copy restarts only while its weight is 0; the offsets change at each restart and repeat for the same t · packages/ui/src/motion/lens.test.ts
- [ ] **T006** [P] Loop unit tests with a fake clock and fake rAF: draws at most 30 frames a second with time-based `t`; under each of the user's pause (`data-motion-paused`), reduced motion, reduced data and a hidden tab it draws exactly one frame and then none; it resumes when all clear; it drops from scale 0.5 to 0.35 when more than 10 % of frames miss 33 ms over 2 s and holds still after 0.35 is late; while still, a resize or a restored context redraws the still frame once; `release()` removes every listener and observer (FR-008, FR-010) · packages/ui/src/motion/loop.test.ts

**⟶ Wait for Wave 1 to finish, then:**

**Wave 2 — independent (different files):**

- [ ] **T007** [P] Write migration 0018: drop and re-add `users_motion_preset_check` with the six ids, insert `appearance.event_horizon` with `default_on = false` and `ON CONFLICT ("key") DO NOTHING`, and add journal entry 18 (hand-written like 0012 to 0017) · packages/db/migrations/0018_event_horizon.sql, packages/db/migrations/meta/_journal.json
- [ ] **T008** [P] Add `appearance.event_horizon` to `ALL_FLAGS` and the seed · packages/db/src/flags.ts, packages/db/src/seed.ts
- [ ] **T009** [P] Write `lens.ts`: `buildLensTable()` integrates u'' = -u + 1.5u² by RK4 in double precision for 1024 values of b in [0, 16] and 512 angles in [0, 3π], u clamped to [0, 1]; `epochs(t)` returns two phases, weights and offsets for a 20 s cycle with the second copy half a cycle behind; no DOM (R2, R11) · packages/ui/src/motion/lens.ts
- [ ] **T010** [P] Write the loop controller: 30 fps rAF driver, the four stop conditions (MutationObserver on `<html>`, two `matchMedia` queries, `visibilitychange`), a ResizeObserver, resolution tiers 0.5 and 0.35 then still, still-frame redraw after resize or restore, `release()` (R4 to R6) · packages/ui/src/motion/loop.ts

## Phase 3: User Story 1 - Choose a moving black hole as the background (P1, MVP)

Files: `packages/contracts/src/motion.ts`, `packages/contracts/src/motion.test.ts`, `packages/contracts/openapi.json`, `packages/ui/src/motion/eventHorizon.glsl.ts`, `packages/ui/src/motion/eventHorizon.ts`, `packages/ui/src/motion/eventHorizon.test.ts`, `packages/ui/src/components/BackgroundMotion.vue`, `packages/ui/src/components/BackgroundMotion.story.ts`, `packages/ui/src/tokens.css`, `packages/ui/src/contrast.test.ts`, `apps/web/src/views/theme.ts`, `apps/web/src/views/theme.test.ts`, `apps/web/src/App.vue`, `apps/web/src/views/SettingsView.vue`, `apps/web/src/components/appearance/AppearanceSettings.vue`, `apps/web/src/components/appearance/AppearanceSettings.test.ts`, `tests/e2e/tests/event-horizon-settings.spec.ts`, `tests/e2e/tests/event-horizon-physics.spec.ts`, `tests/e2e/tests/event-horizon-motion.spec.ts`, `tests/e2e/tests/event-horizon-epochs.spec.ts`

**Goal**: picking "Event horizon" in Settings shows a moving, physically lensed black hole that is saved on the account and never winds itself up.
**Independent Test**: with the flag on, pick the preset in Chromium and see the shadow, disc and lensed arc move over ten seconds.

### Tests

**Wave 1 — independent (different files):**

- [ ] **T011** [P] [US1] Expect `MOTION_PRESET_IDS` to be the six ids ending in `event-horizon` · packages/contracts/src/motion.test.ts
- [ ] **T012** [P] [US1] e2e: with the flag on, picking "Event horizon" in Settings sets `data-motion="event-horizon"` and shows the canvas; after a reload and in a second browser context signed in as the same user it is still chosen (FR-001, FR-002) · tests/e2e/tests/event-horizon-settings.spec.ts
- [ ] **T013** [P] [US1] e2e: in a still frame under reduced motion, read back the canvas pixels: the shadow's measured radius is within 3 % of 3√3/2 times the fixed framing's pixels per unit, a lensed arc appears above the shadow, and the approaching side is brighter than the receding side (FR-003, FR-004, SC-004) · tests/e2e/tests/event-horizon-physics.spec.ts
- [ ] **T014** [P] [US1] e2e: two canvas readbacks 2 s apart differ inside the disc and match outside it (FR-005) · tests/e2e/tests/event-horizon-motion.spec.ts
- [ ] **T015** [P] [US1] e2e with Playwright's clock: still frames after one minute, one hour and one week have the same fine detail inside the disc (mean absolute difference between neighbouring pixels within 10 %), and frames either side of a copy's restart differ no more than any two frames 33 ms apart (FR-013, SC-008) · tests/e2e/tests/event-horizon-epochs.spec.ts
- [ ] **T016** [P] [US1] Unit: `applyMotion` writes `none` for `event-horizon` while `appearance.event_horizon` is off (not Particles) and keeps the saved value; with the flag on it writes `event-horizon` (Edge Cases) · apps/web/src/views/theme.test.ts
- [ ] **T017** [P] [US1] Unit: update the exact preset-id list; Settings hides "Event horizon" while its flag prop is off and shows it with the label `Event horizon` and the line `A black hole bending the light of its own disc` while on; with the flag off and the preset saved, None shows as checked (FR-001) · apps/web/src/components/appearance/AppearanceSettings.test.ts
- [ ] **T018** [P] [US1] Contrast: composite the preset's worst pixels (the brightest disc pixel and the darkest shadow pixel at `--motion-alpha-event-horizon`) under every text pair, in all three theme states and both panel modes, for every swatch plus `#ffffff` and `#000000` (FR-006, FR-007, SC-005) · packages/ui/src/contrast.test.ts
- [ ] **T019** [P] [US1] Unit with a fake WebGL 2 context: no `webgl2` context or a compile failure leads to the fallback; the table is uploaded once as R16F; a lost context not restored in 3 s leads to the fallback; a restored context recompiles and reuses the traced table; changing `data-motion` releases the context and the loop (FR-009, Edge Cases) · packages/ui/src/motion/eventHorizon.test.ts

### Implementation

**Wave 1 — independent (different files):**

- [ ] **T020** [P] [US1] Add `event-horizon` to `MOTION_PRESET_IDS` and point the comment at migration 0018 · packages/contracts/src/motion.ts
- [ ] **T021** [P] [US1] Write the shader sources (GLSL ES 3.00): full-screen triangle; per pixel b and α from the fixed framing; closed-form crossings ψ₀ = atan2(sin 8°, -sin α cos 8°), ψ₀ + π, ψ₀ + 2π; table reads; first hit with 3 ≤ r ≤ 12; shadow for no hit and b < 3√3/2; redshift and beaming from r, b and α; Keplerian pattern with a 40 s inner period drawn as two copies weighted by the epoch uniforms; colour from white-hot to the tint uniform (R1 to R3, R11) · packages/ui/src/motion/eventHorizon.glsl.ts
- [ ] **T022** [P] [US1] Make `applyMotion` take the new flag and write `none` for `event-horizon` while it is off · apps/web/src/views/theme.ts
- [ ] **T023** [P] [US1] Add the label and line to `PRESETS`, take the flag as a prop, hide the option while it is off, and check None when the saved preset is hidden · apps/web/src/components/appearance/AppearanceSettings.vue
- [ ] **T024** [P] [US1] Add `--motion-alpha-event-horizon` for light, dark and explicit dark, at the values T018 settles (R3) · packages/ui/src/tokens.css

**⟶ Wait for Wave 1 to finish, then:**

**Wave 2 — independent (different files):**

- [ ] **T025** [P] [US1] Write the renderer: `webgl2` context or fallback, compile, upload the `buildLensTable()` result once as an R16F texture with linear filtering, uniforms (epochs from `epochs(t)`, resolution, tint read from `--motion-tint`), half-resolution sizing that keeps the shadow round, draw through `loop.ts`, context loss and restore, fallback signal (R2, R5, R7) · packages/ui/src/motion/eventHorizon.ts
- [ ] **T026** [P] [US1] Regenerate the OpenAPI document (`pnpm --filter @desk/contracts generate:openapi`) · packages/contracts/openapi.json
- [ ] **T027** [P] [US1] Pass `flags.isOn('appearance.event_horizon')` to `AppearanceSettings` · apps/web/src/views/SettingsView.vue
- [ ] **T028** [P] [US1] Pass `flags.isOn('appearance.event_horizon')` into the motion watch and `applyMotion` · apps/web/src/App.vue

**⟶ Wait for Wave 2 to finish, then:**

- [ ] **T029** [US1] Mount a canvas and dynamically import the renderer only while `data-motion="event-horizon"`; add the CSS still drawing used as fallback and as `.motion-thumb[data-preset='event-horizon']`; apply `--motion-alpha-event-horizon` to the canvas; add the preset to the catalogue story if it lists presets (R3, R7, FR-011, FR-012) · packages/ui/src/components/BackgroundMotion.vue, packages/ui/src/components/BackgroundMotion.story.ts

**Checkpoint**: User Story 1 is independently functional and testable.

## Phase 4: User Story 2 - It stops whenever the person or the device asks (P1)

Files: `tests/e2e/tests/event-horizon-stops.spec.ts`

**Goal**: the preset holds a still frame and draws nothing under each stop condition.
**Independent Test**: toggle each condition in Chromium and count draw calls.

### Tests

- [ ] **T030** [US2] e2e: wrap `drawArrays` in an init script to count frames; with the preset moving, count zero frames over 5 s under the user's pause, under emulated reduced motion, under save-data (an init script sets `navigator.connection.saveData = true`, since Chromium lacks `prefers-reduced-data`), and while the page is hidden, then count frames again once each clears (FR-008, SC-006) · tests/e2e/tests/event-horizon-stops.spec.ts

### Implementation

The stop logic is T010 (Foundational) and its wiring is T025. This phase proves it end to end and adds no code.

**Checkpoint**: User Story 2 is independently testable.

## Phase 5: User Story 3 - Devices that cannot draw it still get a good background (P2)

Files: `tests/e2e/tests/event-horizon-fallback.spec.ts`, `tests/e2e/tests/event-horizon-detail.spec.ts`, `tests/e2e/tests/event-horizon-loading.spec.ts`

**Goal**: weak or WebGL-less devices get a calm still image and an unslowed app.
**Independent Test**: disable WebGL 2, lose the context and throttle the CPU in Chromium.

### Tests

**Wave 1 — independent (different files):**

- [ ] **T031** [P] [US3] e2e: with `getContext('webgl2')` returning null, the CSS still drawing shows and the console has no errors; after `WEBGL_lose_context.loseContext()` the still drawing shows within 3 s, and after `restoreContext()` frames resume (FR-009) · tests/e2e/tests/event-horizon-fallback.spec.ts
- [ ] **T032** [P] [US3] e2e: under CDP CPU throttling the canvas drops from scale 0.5 to 0.35, and at the heaviest throttle it holds a still frame (FR-010) · tests/e2e/tests/event-horizon-detail.spec.ts
- [ ] **T033** [P] [US3] e2e: with any other preset, no request for the event-horizon chunk is made and the month view's transferred bytes match the run before the feature (FR-011, SC-003) · tests/e2e/tests/event-horizon-loading.spec.ts

### Implementation

Fallback and tiers are built in T010, T025 and T029. This phase proves them on throttled and WebGL-less browsers.

**Checkpoint**: User Story 3 is independently testable.

## Phase 6: User Story 4 - A preview in Settings (P3)

Files: `packages/ui/src/components/BackgroundMotion.test.ts`

### Tests

- [ ] **T034** [US4] Add `event-horizon` to the preset list: its thumbnail rule exists, uses no `url()` and no animation; the canvas sits inside the `aria-hidden` layer with `pointer-events: none` and is hidden under forced colours and print (FR-001, FR-012) · packages/ui/src/components/BackgroundMotion.test.ts

### Implementation

The thumbnail is the CSS still drawing from T029.

**Checkpoint**: User Story 4 is independently testable.

## Phase 7: Polish

Files: `DESIGN.md`, `CLAUDE.md`, `CHANGELOG.md`, `tests/e2e/tests/visual.spec.ts`, `.github/workflows/ci.yml`, `specs/007-lensed-black-hole-backdrop/verification.md`

**Wave 1 — independent (different files):**

- [ ] **T035** [P] DESIGN.md: add the Event horizon row to the preset table with its caps, amend the Technique line per ADR-0009, and update the Settings preset count · DESIGN.md
- [ ] **T036** [P] CLAUDE.md: note the sixth preset, ADR-0009, and that `appearance.event_horizon` is off by default, unlike the accent and motion flags · CLAUDE.md
- [ ] **T037** [P] CHANGELOG line under Unreleased · CHANGELOG.md
- [ ] **T038** [P] Visual baselines of the still frame at 360 and 1280 in light and dark, plus the Settings thumbnail, generated in the container · tests/e2e/tests/visual.spec.ts
- [ ] **T039** [P] CI: switch `appearance.event_horizon` off globally beside the other appearance flags; in the Lighthouse job switch it on and add `event-horizon` to the preset loop, holding performance at 0.9 and accessibility at 0.95 on the month view (SC-002) · .github/workflows/ci.yml
- [ ] **T040** [P] One-hour soak in Chromium recording heap size and frame time at minute 1 and minute 60, within 10 % (SC-007), written up with the numbers · specs/007-lensed-black-hole-backdrop/verification.md

**⟶ Wait for Wave 1 to finish, then:**

- [ ] **T041** Design tools: `npx -y impeccable@4.1.0 detect` on the changed files and the routes at 360 and 1280, then the `impeccable-finish-reviewer` agent; the commit carries a "Design tools" section
- [ ] **T042** Validate against Success Criteria: lint, typecheck, unit, API, `worker:build`, OpenAPI not stale, e2e `ci` and `visual` at `--workers=2`
- [ ] **T043** `needs-rostom`: view it on a real phone and laptop (SC-001, verification step 6) and decide when to turn the flag on

## Dependencies & Execution Order

- **Setup → Foundational → US1 → US2, US3, US4 → Polish.** US2, US3 and US4 own only their test files, so they can run in parallel once US1 is done.
- **Setup**: one wave (T001, T002).
- **Foundational**: Wave 1 tests (T003 to T006) block Wave 2 code (T007 to T010).
- **US1**: the test wave (T011 to T019) comes first. Then Wave 1 (T020 to T024), then Wave 2 (T025 to T028), then T029.
- **US2, US3, US4**: T030; T031 to T033 in parallel; T034.
- **Polish**: Wave 1 (T035 to T040), then T041, T042 and the owner's T043.

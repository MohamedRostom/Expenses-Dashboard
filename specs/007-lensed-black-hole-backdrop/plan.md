# Implementation Plan: Event horizon background

**Spec**: [spec.md](./spec.md) · **Research**: [research.md](./research.md) · Re-planned 2026-11-30 after the amendment (trace once, FR-013, migration 0018).

## Summary

Add a sixth motion preset, `event-horizon`, that draws a physically lensed, non-rotating black hole with WebGL 2. The light paths are traced once in TypeScript when the preset starts, into a table of inverse radius by impact parameter and angle (R2, after `ebruneton/black_hole_shader`); every frame the fragment shader finds each pixel's disc crossings in closed form and reads the table, with Doppler beaming and redshift on (R1). The disc pattern is two cross-faded copies so Keplerian shear never winds it up (R11, FR-013). A small controller runs it at 30 frames a second at half resolution, drops to a lower resolution when frames run late, and holds a still frame under the same four stop conditions as the CSS presets (R4 to R6). Everything is one lazily imported module mounted by `BackgroundMotion.vue` only when `data-motion="event-horizon"`; a CSS still drawing doubles as thumbnail and fallback (R7). The value is stored like the other presets through migration 0018, behind flag `appearance.event_horizon`, off by default (R8). No new dependency.

## Project Structure

```text
packages/contracts/src/motion.ts                  ~ add 'event-horizon' to MOTION_PRESET_IDS
packages/contracts/openapi.json                   ~ regenerated
packages/db/migrations/0018_event_horizon.sql     + widen users_motion_preset_check, insert flag (off, DO NOTHING)
packages/db/migrations/meta/_journal.json         ~ entry 18
packages/db/src/flags.ts, seed.ts                 ~ appearance.event_horizon
packages/ui/src/motion/lens.ts                    + table of u(b, ψ) by RK4, epoch phases and weights (pure, no DOM)
packages/ui/src/motion/loop.ts                    + controller: 30 fps, stop conditions, resolution tiers, release
packages/ui/src/motion/eventHorizon.ts            + renderer: WebGL 2 setup, table texture, uniforms, context loss, fallback
packages/ui/src/motion/eventHorizon.glsl.ts       + vertex and fragment shader sources
packages/ui/src/components/BackgroundMotion.vue   ~ canvas mount, dynamic import, CSS still drawing, thumbnail
packages/ui/src/tokens.css                        ~ --motion-alpha-event-horizon per theme
apps/web/src/views/theme.ts                       ~ applyMotion writes none for event-horizon while its flag is off
apps/web/src/App.vue                              ~ pass the new flag to applyMotion
apps/web/src/views/SettingsView.vue               ~ pass the new flag to AppearanceSettings
apps/web/src/components/appearance/AppearanceSettings.vue  ~ label, line, flag filter, None when hidden
.github/workflows/ci.yml                          ~ flag off globally; Lighthouse loop gains event-horizon
tests/e2e/tests/event-horizon-*.spec.ts           + settings, physics, motion, stops, fallback, detail, loading
tests/e2e/tests/visual.spec.ts                    ~ still-frame baselines
docs/adr/ADR-0009-webgl-background-preset.md      + amends DESIGN.md Background layer
DESIGN.md, CLAUDE.md, CHANGELOG.md                ~ preset table, technique line, flag note
```

**Structure Decision**: The renderer lives in `packages/ui/src/motion/` beside `BackgroundMotion.vue`, which owns the background layer. The physics and epoch arithmetic sit in `lens.ts` with no DOM so Vitest can prove them; the web app only writes attributes on `<html>`, as it does today.

## Call paths

```calls choosing the preset
  App.vue motion watch @ apps/web/src/App.vue:75
~   applyMotion() writes data-motion @ apps/web/src/views/theme.ts:77
~   BackgroundMotion.vue mounts the canvas @ packages/ui/src/components/BackgroundMotion.vue:8
+     startEventHorizon(canvas) **new** @ packages/ui/src/motion/eventHorizon.ts
+       buildLensTable() **new** @ packages/ui/src/motion/lens.ts
+       createLoop(draw) **new** @ packages/ui/src/motion/loop.ts
```
note: Nothing past `BackgroundMotion.vue` loads unless the attribute names the preset (FR-011).

```calls drawing a frame
+ loop tick at 30 fps **new** @ packages/ui/src/motion/loop.ts
+   epochs(t) phases, weights, offsets **new** @ packages/ui/src/motion/lens.ts
+   draw(): uniforms, one triangle **new** @ packages/ui/src/motion/eventHorizon.ts
+     fragment: crossings, table read, beaming, two pattern copies **new** @ packages/ui/src/motion/eventHorizon.glsl.ts
```
note: The table is uploaded once; a frame sends only time-derived uniforms.

```calls stopping and resuming
  applyMotion() toggles data-motion-paused @ apps/web/src/views/theme.ts:77
+   MutationObserver(html), loop.update() **new** @ packages/ui/src/motion/loop.ts
+   matchMedia(reduced motion, reduced data), loop.update() **new** @ packages/ui/src/motion/loop.ts
+   visibilitychange, ResizeObserver, loop.update() **new** @ packages/ui/src/motion/loop.ts
```

## States

```states renderer lifecycle
Loading: Module imported, table traced, shader compiled. (start)
Moving: Drawing at 30 frames a second. shows settings
Still: One frame drawn and kept, redrawn after a resize.
Fallback: CSS still drawing shown. (final)
Gone: Preset changed, everything released. (final)
Loading -> Moving: ready, no stop condition
Loading -> Still: ready, a stop condition holds
Loading -> Fallback: no WebGL 2 or compile fails
Moving -> Still: paused, reduced motion or data, hidden, or lowest tier late
Still -> Moving: every stop condition cleared
Moving -> Fallback: context lost over 3 s
Moving -> Gone: data-motion changes
grid:
Loading | Moving | Gone
.       | Still  | Fallback
```
note: From every state, a change of `data-motion` releases the context and listeners and goes to Gone; a restored context returns to Loading, reusing the traced table.

## Screens

```screen settings Settings, Appearance, Background motion
title: Background motion
list: None | Aurora drift | Board grid | Particles | Grain | Event horizon (new) (1)
text: A black hole bending the light of its own disc (new) (2)
```
1: **Behind its flag.** The option shows only while `appearance.event_horizon` is on; if a saved choice is hidden, None shows as checked.
2: **CSS thumbnail.** The same still drawing as the fallback, so Settings loads no WebGL.

## Constitution Check

| Principle | Assessment |
|---|---|
| I to V (product, isolation, testing, data, security) | PASS: one more allowed value in an existing column; ownership unchanged; tests before code at every layer, now including unit-level physics; no secrets, no new route. |
| VI Simplicity and Finished Surfaces | PASS with an ADR: still exactly one opt-in, pausable background loop; no dependency; behind a flag until announced. DESIGN.md's "No script loop, canvas, WebGL" line is amended by ADR-0009 (see Complexity Tracking). |
| Platform (Workers compatibility) | PASS: browser-only code; the API and worker build are untouched apart from the shared contract list. |

### Complexity Tracking

| Violation | Why needed | Simpler alternative rejected |
|---|---|---|
| A script loop and WebGL in the background layer, which DESIGN.md forbids | Real light bending must be computed per pixel (FR-003) | The plain CSS version cannot bend light, which is the request |
| Four small modules in `packages/ui/src/motion/` | Keeps the shader out of every bundle until chosen (FR-011) and the physics testable without a GPU | One file in `BackgroundMotion.vue` ships it to everyone and hides the maths from Vitest |

Re-checked after Phase 1: no design document changed a gate.

# ADR-0009: One WebGL background preset

**Status:** Accepted
**Date:** 2026-11-26 (accepted by Rostom); amended 2026-11-30
**Deciders:** Rostom (owner)
**Relates to:** ADR-0007 (background layer), ADR-0008 (Glassy V2, warm ground), constitution VI, `specs/007-lensed-black-hole-backdrop/`

## Context

DESIGN.md's Background layer allows exactly one opt-in loop and draws every preset with CSS
`@keyframes`: "No script loop, canvas, WebGL or dependency." Spec 007 adds "Event horizon", a
black hole whose shadow, disc and lensed far-side arc come from bending light around it. CSS
cannot bend light; the image has to be computed per pixel, which needs a canvas and WebGL.

## Decision

The Background layer may hold **one** WebGL preset, `event-horizon`, under these rules:

- **Still one loop.** It replaces the CSS loop when chosen; nothing else loops beside it.
- **Same stop rules.** It holds one still frame, drawing nothing further, under the user's pause,
  a hidden tab, `prefers-reduced-motion`, `prefers-reduced-data` and save-data. A small
  controller reads these itself, because the CSS rules cannot stop a script.
- **Loaded only when chosen.** One dynamic import, mounted only while
  `data-motion="event-horizon"`. Every other preset, Settings and the signed-out pages load none of it.
- **No dependency.** Raw WebGL 2. Without it, or after a lost context that does not return
  within 3 s, a CSS still drawing shows, which is also the Settings thumbnail.
- **Behind a flag.** `appearance.event_horizon`, off by default until announced.
- **Contrast first.** Its opacity cap per theme is set by the composite contrast test, like the
  other presets' alphas.

Signed-out pages keep their AuthBackdrop and the landing site its own background.

### Amendment, 2026-11-30

An open-source check before building changed how the image is computed, not what it looks like:

- **Light is traced once, not every frame.** The view never moves, so each pixel's light path
  never changes. A TypeScript function traces the paths once when the preset starts, into a
  table of inverse radius by impact parameter and angle (the method of
  `ebruneton/black_hole_shader`), and the shader reads it each frame. A frame becomes a lookup,
  and the physics is proven in unit tests.
- **The disc never winds itself up.** Differential rotation would wind the disc's pattern into
  sub-pixel rings within an hour. Two copies of the pattern take turns, each fading in while the
  other restarts (Valve's flow maps; the same fix as the Gargantua WebGL portfolio).

## Alternatives Considered

- **A CSS-only black hole.** Draws a ring and an arc but bends no light, which is the request.
- **three.js or another library.** A new runtime dependency for one full-screen triangle;
  rejected by constitution VI.
- **Tracing every pixel every frame.** The first plan. It works, but pays the full trace 30 times
  a second for an image that never changes, and its precision depends on the phone's GPU.

## Consequences

- DESIGN.md's Technique line names this exception; the preset table gains a row.
- Browsers without WebGL 2 (a few percent) see the still drawing.
- The e2e suite gains WebGL pixel readback; visual baselines come from the pinned Playwright
  image, as for every other baseline.

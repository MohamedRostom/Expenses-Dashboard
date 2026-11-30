# Research: Event horizon background

Each open question was searched and settled design first, then performance. The 2026-11-30 amendment re-checked the plan against open-source renderers and changed R2, R5, R6, R8, R9 and R10, and added R11. Sources are listed at the end.

## R1. What the black hole looks like

**Decision**: A non-rotating (Schwarzschild) black hole with a thin disc from r = 3 to r = 12 (units where the Schwarzschild radius is 1; 3 is the innermost stable orbit), seen from a distant observer 8 degrees above the disc plane. The lensed far side of the disc arches over and under the shadow. Doppler beaming and gravitational redshift are on, so the side moving toward the viewer is brighter and the inner disc dims.

**Rationale**: The bending is what makes the image, and it falls out of the physics with no drawn shapes (FR-003). The film's renderers switched Doppler beaming off for looks, which made their disc symmetric. Keeping it on is both more accurate and visibly not the film's frame (Non-goals). The Event Horizon Telescope notes that real discs look lopsided for this reason.

**Alternatives considered**: A spinning (Kerr) black hole needs a far heavier integrator, and the difference is invisible at background size. A symmetric disc with no beaming looks like the film.

## R2. How light paths are traced (amended)

**Decision**: Trace once, read every frame. Because the observer never moves, every pixel's light path is the same in every frame. Each path lies in a plane through the hole, and in that plane its inverse radius u = 1/r obeys u'' = -u + 1.5u² with u(0) = 0 and u'(0) = 1/b for impact parameter b. A TypeScript function integrates this with fourth-order Runge-Kutta in double precision when the preset starts, for 1024 values of b in [0, 16] and 512 angles ψ in [0, 3π], and stores u clamped to [0, 1] (1 once captured, 0 once escaped). The table goes to the GPU as one filterable half-float (R16F) WebGL 2 texture. Per pixel, the shader takes b and the image-plane angle α from the pixel's position, finds where its path crosses the disc plane in closed form (ψ₀ = atan2(sin 8°, -sin α cos 8°), then ψ₀ + π and ψ₀ + 2π), reads u at each crossing, and keeps the first with 3 ≤ r ≤ 12. A path with no hit and b < 3√3/2 is the shadow. The redshift factor comes in closed form from r, b and α.

**Rationale**: This is the method of `ebruneton/black_hole_shader` (a precomputed table of inverse radius by ray parameter and angle, BSD licence), specialised to one fixed observer. The ODE is the one `oseiskar/black-hole` integrates per pixel. Design: double precision on the CPU means no step-budget artefacts and no fragment-precision trouble on phones, so the photon ring and the higher images are as sharp as the table allows. Performance: a frame costs three texture reads and some trigonometry per pixel instead of about 96 integration steps, so the steady-state GPU cost falls by more than an order of magnitude. The table takes about 2 million RK4 steps, around 15 ms once on a laptop. Testing: the integrator is plain TypeScript, so Vitest proves the capture edge at b = 3√3/2 ≈ 2.598, the periapsis relation b² = r³/(r - 1) and the weak-field bend of 2/b.

**Alternatives considered**: Per-pixel Verlet integration every frame (the first plan) works but pays the full trace 30 times a second for an image that never changes. Baking the per-pixel result into a screen-sized texture on the GPU also works, but it keeps the precision risk and must be redone on every resize. The first plan rejected lookup tables for needing "binary assets and a build step"; a table computed at runtime needs neither. A library (three.js) is a new dependency and is rejected by constitution VI.

## R3. Colour and how it sits over the warm ground

**Decision**: The canvas is transparent everywhere except the shadow and the disc, so the warm ground shows through as space. The shadow is black at a capped alpha. The disc's colour runs from near-white at the hot inner edge to `--motion-tint` at the outer edge, with brightness from the beaming and redshift. The canvas has a per-theme opacity cap, `--motion-alpha-event-horizon` in `tokens.css`, set by the composite contrast test, never by eye. In dark theme the tint is `MOTION_DARK_TINT`, as for every preset.

**Rationale**: It keeps the person's motion colour (FR-006) and the rule that the ground is the backdrop. The cap keeps text AA over the brightest disc pixel and the darkest shadow pixel (FR-007).

**Alternatives considered**: A fixed blackbody orange disc ignores the person's colour and breaks the preset rule in DESIGN.md. An opaque black space background would fight the warm ground and hurt the light theme.

## R4. Frame rate and smoothness

**Decision**: Target 30 frames a second, with time-based motion so a dropped frame never makes the disc jump. The inner disc takes 40 seconds per turn, and outer parts slow down Keplerian-fashion (period ∝ r^1.5).

**Rationale**: At this speed, 30 frames a second looks the same as 60 and halves the work. The searched guidance says to cap the loop for decorative visuals.

**Alternatives considered**: An uncapped 60 frames a second doubles battery cost for no visible gain.

## R5. Resolution and detail tiers (amended)

**Decision**: The canvas draws at 0.5 of CSS pixel size, ignoring device pixel ratio, and CSS stretches it to the screen. With the trace moved out of the frame (R2), the only detail left to lower is resolution: scale 0.5, then 0.35. If a tier misses the 33 ms budget on more than 10 % of frames over 2 seconds, the next is tried; below the last it holds a still frame (FR-010).

**Rationale**: Cost tracks pixel count, and the panels blur the background by 24 px, so half resolution cannot be seen through the glass.

**Alternatives considered**: Full device pixel ratio costs 4 to 9 times as much for nothing visible. An OffscreenCanvas worker moves no GPU work and adds a module.

## R6. Stopping and still frames (amended)

**Decision**: A small controller owns the loop. It draws one frame and stops when any of these holds: `data-motion-paused` on `<html>` (watched with a MutationObserver; `applyMotion` sets it for the user's pause, a hidden tab and the browser's save-data signal), `matchMedia('(prefers-reduced-motion: reduce)')`, `matchMedia('(prefers-reduced-data: reduce)')`, or `document.visibilityState === 'hidden'`. The still frame is the image at time 0, so two screenshots match, the same rule as the CSS presets. A resize or a restored context clears a canvas, so while still the controller redraws that one frame rather than leave it blank.

**Rationale**: The CSS rules that stop the other presets cannot stop a script loop. `applyMotion` reads only save-data and the user's pause, so the controller reads the media queries itself (FR-008).

**Alternatives considered**: Adding the media queries to `applyMotion` would change the five CSS presets' behaviour for no gain.

## R7. Fallback, thumbnail and loading

**Decision**: One CSS still drawing (radial gradients: a dark disc, a thin bright ring and an arc) serves as the Settings thumbnail, as the fallback without WebGL 2, and as the fallback after a lost context that does not return within 3 seconds. The WebGL module and the table code are one dynamic import, loaded only when `data-motion="event-horizon"`.

**Rationale**: The thumbnails are CSS by convention (R12 of spec 006), and a static image would be a download (FR-011). One drawing serves three purposes.

**Alternatives considered**: A WebGL thumbnail would load the module in Settings. A pre-rendered PNG adds a binary asset.

## R8. Flag gating and stored value (amended)

**Decision**: Migration 0018 (0016 and 0017 are taken by spec 005) drops and re-adds `users_motion_preset_check` with the six ids, and inserts flag `appearance.event_horizon` with `default_on = false` and `ON CONFLICT DO NOTHING`, so a re-run never turns it on. The contract adds the id; the zod enums in `auth.ts` and `me.ts` follow it. `applyMotion` takes the new flag and writes `none` for `event-horizon` while it is off, keeping the saved value; it must not reuse its unknown-id fallback, which is Particles. Settings receives the flag as a prop, hides the option while it is off, and shows None as checked if the saved preset is hidden. The API accepts the value for everyone (the flag is a rollout switch, not a permission). Migrations apply on start, so the CHECK is widened before the new API serves.

**Rationale**: It follows the 0012 and 0015 precedent and keeps every existing value valid. Postgres cannot edit a CHECK in place.

**Alternatives considered**: A server-side flag check on PATCH /me adds a route branch for a cosmetic choice.

## R9. Testing WebGL in CI (amended)

**Decision**: Vitest proves the physics in the table code (capture edge, periapsis, weak-field bend) and the epoch arithmetic (R11). Unit tests (jsdom) cover the controller with a fake clock and the renderer with a fake WebGL 2 context. Chromium proves the shader end to end: a test reads back pixels from a still frame and measures the shadow radius (SC-004). Chromium 148 does not implement `prefers-reduced-data` (`motion-a11y.spec.ts` keeps it as `fixme`), so the end-to-end reduced-data check stubs `navigator.connection.saveData`, and the controller's own media-query check is proven in unit tests. Visual baselines use the still frame under reduced motion. Repeat-run stability of the WebGL screenshot in the Playwright container is checked before the baselines are trusted; if SwiftShader output drifts, `--use-angle=swiftshader` is pinned in the visual project.

**Rationale**: Headless Chromium draws WebGL through SwiftShader in the container, and output can differ across environments, so baselines come from the same container, as the project already requires.

**Alternatives considered**: The first plan had no unit-level physics test because the integrator lived only in GLSL; moving it to TypeScript (R2) removed that gap.

## R10. Design record (amended)

**Decision**: Write ADR-0009 "WebGL background preset", which amends DESIGN.md's Background layer rule ("No script loop, canvas, WebGL or dependency") to allow one lazily loaded WebGL 2 preset under the same stop rules. Accepted by Rostom on 2026-11-26. Signed-out pages keep their AuthBackdrop and the landing site its own background.

**Rationale**: DESIGN.md is normative and currently forbids WebGL. Constitution VI allows one opt-in pausable loop, which this still is.

## R11. The disc never winds itself up (new, FR-013)

**Decision**: The disc pattern is drawn twice and blended. Each copy runs for one 20-second cycle; copy B is half a cycle behind copy A. Each copy's weight is a triangle wave of its phase (0 at the start and end of its cycle, 1 in the middle), so the two weights always sum to 1 and each copy restarts while it is invisible. At each restart the copy takes a new angular offset from a hash of its cycle number, so the pattern never repeats visibly. TypeScript computes both phases, weights and offsets from the clock and passes them as uniforms, so the shader only ever sees times below one cycle; precision holds however long the tab stays open.

**Rationale**: Differential (Keplerian) rotation winds any pattern into ever tighter spirals: after an hour the inner disc has turned about 90 times and the outer about 11, so the streaks shrink below a pixel and shimmer. The two-copy blend bounds the winding to one cycle's worth. It is the flow-map technique from Valve's water in Portal 2 (SIGGRAPH 2010), and the Gargantua WebGL portfolio (three.js forum, 2026) uses two cross-faded epochs on its Keplerian disc for exactly this. Valve's notes say a per-restart offset hides the repetition and a soft pattern hides the pulsing.

**Alternatives considered**: Rotating rings as rigid bands avoids the shear but draws visible ring seams. Letting the shear run is the bug.

## Sources

- [ebruneton/black_hole_shader: precomputed deflection and inverse-radius tables (GitHub, BSD)](https://github.com/ebruneton/black_hole_shader) and [its functions.glsl notes](https://ebruneton.github.io/black_hole_shader/black_hole/functions.glsl.html)
- [Real-time high-quality rendering of non-rotating black holes (arXiv 2010.08735)](https://arxiv.org/abs/2010.08735)
- [oseiskar/black-hole: physics notes, u'' = -u(1 - 1.5u²) per pixel](https://oseiskar.github.io/black-hole/docs/physics.html)
- [Gargantua in WebGL, one draw call, two cross-faded disc epochs (three.js forum)](https://discourse.threejs.org/t/gargantua-a-ray-traced-black-hole-in-my-portfolio-webgl-one-draw-call/94960)
- [Vlachos, Water Flow in Portal 2 (SIGGRAPH 2010)](https://www.advances.realtimerendering.com/s2010/Vlachos-Waterflow(SIGGRAPH%202010%20Advanced%20RealTime%20Rendering%20Course).pdf)
- [James et al. 2015, Gravitational lensing by spinning black holes in astrophysics and in Interstellar (arXiv)](https://arxiv.org/abs/1502.03808v1)
- [EHT FAQ: how realistic are movie black holes](https://eventhorizontelescope.org/faq/how-realistic-are-movie-depictions-black-holes-eg-interstellar)
- [Paper shaders performance notes](https://www.mintlify.com/paper-design/shaders/concepts/performance)
- [MDN WebGL best practices](https://developer.mozilla.org/docs/Web/API/WebGL_API/WebGL_best_practices)
- [WebGL without a GPU (Microlink)](https://microlink.io/blog/webgl-without-a-gpu)
- [Playwright visual determinism across environments](https://camoa.github.io/dev-guides/testing/visual-regression/playwright/pw-vr-determinism/)

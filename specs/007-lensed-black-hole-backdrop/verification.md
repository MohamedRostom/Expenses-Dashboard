# Verification: Event horizon background

Measured results for the success criteria that need a run rather than a unit test. Each run is on Rostom's Windows laptop against the local compose stack unless it says otherwise.

## SC-007: one hour open (T040)

**Method.** A throwaway Playwright spec (project `ci`, Edge, 1280×800, one worker) signed up a user with `appearance.motion` and `appearance.event_horizon` on, chose Event horizon and left the month view moving for an hour. At minute 1 and minute 60 it forced a garbage collection through CDP (`HeapProfiler.collectGarbage`), read `JSHeapUsedSize` (`Performance.getMetrics`), and timed 10 seconds of `drawArrays` calls. Run 2026-11-30 23:55 to 2026-12-01 00:55.

| | Minute 1 | Minute 60 | Ratio |
|---|---|---|---|
| JS heap after GC | 6.52 MB | 6.36 MB | 0.975 |
| Draws in 10 s | 300 | 293 | |
| Mean gap between draws | 33.31 ms | 34.14 ms | 1.025 |
| 95th percentile gap | 34.00 ms | 38.80 ms | |
| Drawing-buffer scale | 0.50 | 0.35 | |

**Result: passes.** Heap and frame time at minute 60 are within 10 % of minute 1 (−2.5 % and +2.5 %). Nothing grows over the hour: the table is uploaded once and a frame allocates nothing.

**Note.** The scale stepped down from 0.5 to 0.35 during the hour. Between minutes 24 and 31 the full unit and API suites ran on the same machine (several Postgres containers and Vitest workers), frames ran late, and the controller lowered the resolution as FR-010 asks. It never steps back up in a session, so a transient load spike costs the rest of the visit a slightly softer image. Behind 24 px of panel blur the difference is hard to see; raising it again after a quiet window is a possible follow-up, not a requirement.

## SC-004 and SC-008 (end to end, T013 and T015)

From `tests/e2e/tests/event-horizon-physics.spec.ts` and `event-horizon-epochs.spec.ts`, two runs, no flakes:

- Shadow radius at 1600×1000: 82 px left, 81 px right, predicted 82.27 px (3√3/2 times the framing): 0.9 % off, limit 3 %.
- Approaching (left) side at 7 units: luma 169.2; receding (right): 37.4. Lensed arc above the shadow: 43.0 against a far corner's 13.0.
- Disc fine detail at 1 minute, 1 hour and 1 week (Playwright clock): 0.4262, 0.4306, 0.4227, within about 1 % (limit 10 %).
- Frame difference across a copy's restart: 0.00959, against 0.00946 for two ordinary frames 33 ms apart (ratio 1.01, limit 1.5).

## PR #55 preview on Fly.io (2026-12-01)

Preview `https://ros-desk-pr-55.fly.dev` (app `ros-desk-pr-55`, one shared vCPU, 256 MB, `lhr`, auto-stop when idle).

- **Smoke:** `smoke.spec.ts --project=local` against the preview: 7 passed (sign-up, sign-in, expenses, currency; accounts deleted).
- **FR-011 on the deployed build:** the live `sw.js` precaches `index.html` and never the `eventHorizon` chunk; `index.html` does not reference it.
- **Fly metrics** (Prometheus API, last 30 minutes, smoke run included): memory used about 119 MB of 210 MB usable; CPU busy 7.6 % over 10 minutes; edge response time p50 10 ms, p95 94 ms, p99 239 ms; 447 × 200 and no 5xx (2 × 401 from unauthenticated probes, 1 × 404).
- **Cold start:** the machine auto-stops when idle. The first request after a stop took 4.3 s (the proxy logs "instance refused connection" until Node listens about 3 s after boot, then retries); later requests 120 to 135 ms. This is the preview's scale-to-zero, unrelated to this feature.

## Owner checks still open

- SC-001 and verification step 6 (T043): the look and smoothness on a real mid-range phone and laptop, and when to turn `appearance.event_horizon` on.

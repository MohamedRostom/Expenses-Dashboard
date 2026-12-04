import { expect, test } from '@playwright/test';
import {
  analyse,
  CANVAS,
  framing,
  grabCanvas,
  isolateCanvas,
  setPrefs,
  signUpWithFlags,
} from '../fixtures/event-horizon.js';

/**
 * T015 (spec 007 US1, FR-013, SC-008): the disc neither winds up nor jumps. Time is driven with
 * Playwright's clock (installed after sign-in so the app's own dates stay real, before the page
 * loads the preset). Targets are measured from the moment the canvas appeared, in multiples of 20 s
 * so both disc copies sit at the same phase.
 */

const W = 1600;
const H = 1000;

test.use({ viewport: { width: W, height: H } });

type Fr = { cx: number; cy: number; u: number };

test('fine detail holds after an hour and a week; a copy restart does not jump', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signUpWithFlags(page, 'epochs');
  await page.clock.install();
  await setPrefs(page, { motionPreset: 'event-horizon' });
  await expect(page.locator(CANVAS)).toBeVisible({ timeout: 15_000 });
  await isolateCanvas(page);
  const start = await page.evaluate(() => Date.now());
  const { cx, cy, u } = framing(W, H);
  const fr: Fr = { cx, cy, u };

  /** Jumps to start + `ms` (paused), runs two frames, reads the canvas back. */
  const frameAt = async (ms: number, extraRun = 40): Promise<Buffer> => {
    await page.clock.pauseAt(start + ms);
    await page.clock.runFor(extraRun);
    return grabCanvas(page);
  };

  const detail = (png: Buffer) =>
    analyse(page, [png], fr, ([img], f) => {
      let s = 0;
      let n = 0;
      for (let y = Math.round(f.cy - f.u); y <= f.cy + f.u; y++)
        for (const [x0, x1] of [
          [f.cx - 11 * f.u, f.cx - 3.5 * f.u],
          [f.cx + 3.5 * f.u, f.cx + 11 * f.u],
        ] as [number, number][])
          for (let x = Math.round(x0); x < x1; x++) {
            const i = (y * img!.w + x) * 4;
            const j = i + 4;
            const d = img!.data;
            s += Math.abs(
              0.2126 * d[i]! +
                0.7152 * d[i + 1]! +
                0.0722 * d[i + 2]! -
                (0.2126 * d[j]! + 0.7152 * d[j + 1]! + 0.0722 * d[j + 2]!),
            );
            n++;
          }
      return s / n;
    });
  const mad = (a: Buffer, b: Buffer) =>
    analyse(page, [a, b], null, ([p, q]) => {
      let s = 0;
      for (let i = 0; i < p!.data.length; i++)
        if (i % 4 !== 3) s += Math.abs(p!.data[i]! - q!.data[i]!);
      return s / ((p!.data.length / 4) * 3);
    });

  // Ordinary frame-to-frame difference (33 ms apart), early on.
  await page.clock.pauseAt(start + 10_000);
  await page.clock.runFor(20);
  const o1 = await grabCanvas(page);
  await page.clock.runFor(33);
  const ordinary = await mad(o1, await grabCanvas(page));
  // Proves the fake clock really drives the page's frames: two frames 33 ms apart must differ.
  expect(ordinary, 'the clock must advance the animation').toBeGreaterThan(0);

  // Either side of the first copy restart at t = 20 s.
  const before = await frameAt(19_960, 20);
  await page.clock.runFor(40);
  const restart = await mad(before, await grabCanvas(page));
  expect(restart, 'a copy restart must not show as a jump').toBeLessThanOrEqual(1.5 * ordinary);

  const minute = await detail(await frameAt(60_000));
  const hour = await detail(await frameAt(3_600_000));
  const week = await detail(await frameAt(604_800_000));
  expect(minute).toBeGreaterThan(0);
  console.log('MEASURED', JSON.stringify({ ordinary, restart, minute, hour, week }));
  expect(Math.abs(hour - minute) / minute, 'after one hour').toBeLessThan(0.1);
  expect(Math.abs(week - minute) / minute, 'after one week').toBeLessThan(0.1);
});

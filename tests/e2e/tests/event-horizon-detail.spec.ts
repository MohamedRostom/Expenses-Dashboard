import { expect, test } from '@playwright/test';
import {
  addFrameCounter,
  bufferScale,
  frameCount,
  signedInEventHorizon,
} from '../fixtures/event-horizon.js';

/**
 * T032 (spec 007 US3, FR-010): the preset lowers its own detail when frames run late and holds a
 * still image when even the lowest detail runs late. CDP CPU throttling slows the page's main
 * thread, and the controller measures frame time on it.
 *
 * Rates are a first guess for SwiftShader at 800x500 (the viewport is small so the unthrottled
 * run holds scale 0.5): 6x should push frames past the budget, 25x past what 0.35 can recover.
 * Tune MID and HEAVY from the first real run.
 */

// Rates tried in order; the first that drops the scale / holds still is what the run used.
const LADDER = [30, 45, 60, 80, 100, 130];

test.use({ viewport: { width: 800, height: 500 } });

test('heavy CPU throttling drops the buffer scale to 0.35; the heaviest holds a still frame', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await addFrameCounter(page);
  await signedInEventHorizon(page, 'detail');
  await expect.poll(() => bufferScale(page), { timeout: 10_000 }).toBeCloseTo(0.5, 1);

  const cdp = await page.context().newCDPSession(page);
  const settled = async (done: () => Promise<boolean>, label: string) => {
    for (const rate of LADDER) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate });
      for (let i = 0; i < 4; i++) {
        if (await done()) {
          console.log(`${label} at ${rate}x`);
          return;
        }
        await page.waitForTimeout(3000);
      }
    }
    throw new Error(`${label}: not reached by ${LADDER.at(-1)}x`);
  };
  await settled(async () => Math.abs((await bufferScale(page)) - 0.35) < 0.02, 'scale 0.35');
  await settled(async () => {
    const a = await frameCount(page);
    await page.waitForTimeout(3000);
    return (await frameCount(page)) === a;
  }, 'still');
  await expect(
    page
      .locator('[data-testid="event-horizon-canvas"], [data-testid="event-horizon-still"]')
      .first(),
  ).toBeVisible();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
});

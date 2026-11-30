import { expect, test } from '@playwright/test';
import {
  analyse,
  framing,
  grabCanvas,
  isolateCanvas,
  signedInEventHorizon,
} from '../fixtures/event-horizon.js';

/** T014 (spec 007 US1, FR-005): the disc moves, the sky does not. */

const W = 1600;
const H = 1000;

test.use({ viewport: { width: W, height: H } });

test('two readbacks 2 s apart differ inside the disc band and match in a far corner', async ({
  page,
}) => {
  await signedInEventHorizon(page, 'motion');
  await isolateCanvas(page);
  const a = await grabCanvas(page);
  await page.waitForTimeout(2000);
  const b = await grabCanvas(page);
  const { cx, cy, u } = framing(W, H);

  const d = await analyse(page, [a, b], { cx, cy, u }, ([p, q], f) => {
    const mad = (x0: number, x1: number, y0: number, y1: number) => {
      let s = 0;
      let n = 0;
      for (let y = Math.round(y0); y < y1; y++)
        for (let x = Math.round(x0); x < x1; x++) {
          const i = (y * p!.w + x) * 4;
          for (let c = 0; c < 3; c++) s += Math.abs(p!.data[i + c]! - q!.data[i + c]!);
          n += 3;
        }
      return s / n;
    };
    // Disc band: either side of the shadow, within one unit of the plane through the centre.
    return {
      disc:
        (mad(f.cx - 11 * f.u, f.cx - 3.5 * f.u, f.cy - f.u, f.cy + f.u) +
          mad(f.cx + 3.5 * f.u, f.cx + 11 * f.u, f.cy - f.u, f.cy + f.u)) /
        2,
      corner: mad(0, 80, 0, 80),
    };
  });
  console.log('MEASURED', JSON.stringify(d));
  expect(d.disc, 'disc band should change').toBeGreaterThan(0.3);
  expect(d.corner, 'far corner should not change').toBeLessThan(0.05);
});

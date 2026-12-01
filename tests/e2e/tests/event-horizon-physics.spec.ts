import { expect, test } from '@playwright/test';
import {
  analyse,
  framing,
  grabCanvas,
  isolateCanvas,
  signedInEventHorizon,
} from '../fixtures/event-horizon.js';

/**
 * T013 (spec 007 US1, FR-003, FR-004, SC-004): the still frame (reduced motion, t = 0) read back
 * from the canvas. Framing: hole at 50 % / 42 %, shadow radius 2.598 units, 1 unit = 0.38*min/12 px.
 * The approaching side of the disc is on the left.
 */

const W = 1600;
const H = 1000;

test.use({ viewport: { width: W, height: H } });

test('shadow radius, lensed arc and Doppler side match the physics in a still frame', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await signedInEventHorizon(page, 'physics');
  await isolateCanvas(page);
  // The shadow is opaque black and the sky around it transparent. Event horizon's own ground is black
  // too, so a grey sky goes behind the canvas here, or the dark run would carry on past the edge.
  await page.addStyleTag({ content: '.desk-motion__ground { background: #222 !important; }' });
  await page.waitForTimeout(500); // the still frame is drawn once; let it land
  const { cx, cy, u, shadow } = framing(W, H);

  const m = await analyse(page, [await grabCanvas(page)], { cx, cy, u, shadow }, ([img], f) => {
    const lum = (x: number, y: number) => {
      const i = (Math.round(y) * img!.w + Math.round(x)) * 4;
      const d = img!.data;
      return 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
    };
    const box = (x: number, y: number, r: number) => {
      let s = 0;
      let n = 0;
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          s += lum(x + dx, y + dy);
          n++;
        }
      return s / n;
    };
    // Dark run along the horizontal through the centre: the shadow is pure black (luma 0), so the
    // run ends at the first pixel above 1.5. (A relative threshold lands on the ring's soft ramp.)
    const run = (dir: number) => {
      const reach = Math.round(f.shadow * 4);
      for (let r = 0; r < reach; r++) if (lum(f.cx + dir * r, f.cy) > 1.5) return r;
      return reach;
    };
    return {
      left: run(-1),
      right: run(1),
      arc: box(f.cx, f.cy - 5 * f.u, 3),
      corner: box(12, 12, 8),
      discLeft: box(f.cx - 7 * f.u, f.cy, 3),
      discRight: box(f.cx + 7 * f.u, f.cy, 3),
    };
  });

  console.log('MEASURED', JSON.stringify({ ...m, shadow }));
  // SC-004: the mean dark radius is within 3 % of the expected shadow radius.
  const measured = (m.left + m.right) / 2;
  expect(Math.abs(measured - shadow) / shadow, `radius ${measured} vs ${shadow}`).toBeLessThan(
    0.03,
  );
  // FR-003: a lensed arc above the shadow is brighter than empty sky.
  expect(m.arc).toBeGreaterThan(m.corner + 5);
  // FR-004: the approaching (left) side is brighter than the receding (right) side.
  expect(m.discLeft).toBeGreaterThan(m.discRight);
});

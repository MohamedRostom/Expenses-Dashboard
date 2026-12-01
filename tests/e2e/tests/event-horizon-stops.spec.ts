import { expect, test, type Page } from '@playwright/test';
import {
  frameCount,
  addFrameCounter,
  framesOver,
  setHidden,
  setPrefs,
  signedInEventHorizon,
} from '../fixtures/event-horizon.js';

/**
 * T030 (spec 007 US2, FR-008, SC-006): the loop stops under the user's pause, reduced motion,
 * save-data and a hidden page (zero drawArrays over 5 s) and resumes once each clears.
 */

async function running(page: Page): Promise<void> {
  await expect.poll(() => framesOver(page, 1000, 0), { timeout: 15_000 }).toBeGreaterThan(5);
}
const resumes = (page: Page) =>
  expect.poll(() => framesOver(page, 1000, 0), { timeout: 10_000 }).toBeGreaterThan(5);

test.beforeEach(async ({ page }) => {
  await addFrameCounter(page);
});

test("the user's pause stops the loop and clearing it resumes", async ({ page }) => {
  await signedInEventHorizon(page, 'stop-pause');
  await running(page);
  await setPrefs(page, { motionPaused: true });
  await expect(page.locator('html')).toHaveAttribute('data-motion-paused', '');
  expect(await framesOver(page, 5000)).toBe(0);
  await setPrefs(page, { motionPaused: false });
  await resumes(page);
});

test('reduced motion stops the loop and clearing it resumes', async ({ page }) => {
  await signedInEventHorizon(page, 'stop-reduced');
  await running(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await framesOver(page, 5000)).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await resumes(page);
});

test('save-data stops the loop and clearing it resumes', async ({ page }) => {
  // Chromium lacks prefers-reduced-data, so navigator.connection.saveData is stubbed; the stub
  // reads localStorage so the same page can clear it with a reload.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: { saveData: localStorage.getItem('__saveData') === '1', addEventListener() {} },
    });
  });
  await signedInEventHorizon(page, 'stop-save');
  await running(page);
  await page.evaluate(() => localStorage.setItem('__saveData', '1'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-motion-paused', '');
  // A fresh renderer under a stop condition draws its one still frame (FR-008) once its table is
  // ready; count from then on.
  await expect.poll(() => frameCount(page), { timeout: 15_000 }).toBeGreaterThan(0);
  expect(await framesOver(page, 5000)).toBe(0);
  await page.evaluate(() => localStorage.removeItem('__saveData'));
  await page.reload();
  await resumes(page);
});

test('a hidden page stops the loop and showing it resumes', async ({ page }) => {
  await signedInEventHorizon(page, 'stop-hidden');
  await running(page);
  await setHidden(page, true);
  expect(await framesOver(page, 5000)).toBe(0);
  await setHidden(page, false);
  await resumes(page);
});

import { expect, test, type Page } from '@playwright/test';
import {
  addFrameCounter,
  CANVAS,
  framesOver,
  signedInEventHorizon,
  STILL,
} from '../fixtures/event-horizon.js';

/** T031 (spec 007 US3, FR-009): no WebGL 2, or a lost context, gives the CSS still drawing. */

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  // The Notion connection probe 404s while Notion is off in CI; that is not this feature's error.
  page.on(
    'console',
    (m) =>
      m.type() === 'error' &&
      !m.location().url.includes('/notion/connection') &&
      errors.push(m.text()),
  );
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** Keeps the extension so the test can restore the context later. */
const loseContext = (page: Page) =>
  page.locator(CANVAS).evaluate((c: HTMLCanvasElement) => {
    const gl = c.getContext('webgl2')!;
    const ext = gl.getExtension('WEBGL_lose_context')!;
    (window as unknown as { __lose: typeof ext }).__lose = ext;
    ext.loseContext();
  });

test('without WebGL 2 the still drawing shows and the console stays clean', async ({ page }) => {
  const errors = collectErrors(page);
  await signedInEventHorizon(page, 'nogl');
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    // @ts-expect-error: test stub returns null for webgl2 only
    HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
      return type === 'webgl2' ? null : orig.call(this, type, ...(rest as []));
    };
  });
  errors.length = 0;
  await page.reload();
  await expect(page.locator(STILL)).toBeVisible({ timeout: 10_000 });
  await page.waitForLoadState('networkidle');
  expect(errors).toEqual([]);
});

test('a lost context that does not return gives the still drawing within 3 s', async ({ page }) => {
  await signedInEventHorizon(page, 'lost');
  await expect(page.locator(STILL)).toBeHidden();
  await loseContext(page);
  await expect(page.locator(STILL)).toBeVisible({ timeout: 3500 });
});

test('a context restored within 1 s keeps the canvas and frames resume', async ({ page }) => {
  await addFrameCounter(page);
  await signedInEventHorizon(page, 'restored');
  await loseContext(page);
  await page.waitForTimeout(300);
  await page.evaluate(() =>
    (window as unknown as { __lose: { restoreContext(): void } }).__lose.restoreContext(),
  );
  await page.waitForTimeout(500);
  await expect(page.locator(CANVAS)).toBeVisible();
  await expect(page.locator(STILL)).toBeHidden();
  expect(await framesOver(page, 2000, 0)).toBeGreaterThan(5);
});

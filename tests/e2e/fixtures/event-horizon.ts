import { execSync } from 'node:child_process';
import { expect, type Page } from '@playwright/test';
import { csrfHeaders, signUpAndVerify } from './index.js';

/**
 * Spec 007 (Event horizon background) e2e helpers: sign-in with the flags on, frame counting,
 * hiding a page, and pixel readback of the WebGL canvas. Nothing here changes global state: the
 * flags are switched on for the test user only.
 */

export const DB_URL = process.env['DATABASE_URL'] ?? 'postgres://desk:desk@localhost:5432/desk';
export const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';
export const CANVAS = '[data-testid="event-horizon-canvas"]';
export const STILL = '[data-testid="event-horizon-still"]';
export const LAYER = '[data-testid="background-motion"]';

export function setUserFlag(email: string, flag: string, state: 'on' | 'off' = 'on'): void {
  // Retried: under parallel load the CLI's Postgres connect occasionally times out.
  for (let attempt = 1; ; attempt++) {
    try {
      execSync(`pnpm --filter @desk/db flags set "${flag}" --user "${email}" ${state}`, {
        env: { ...process.env, DATABASE_URL: DB_URL },
        stdio: 'pipe',
      });
      return;
    } catch (e) {
      if (attempt >= 3) throw e;
    }
  }
}

/** Signs up, turns both flags on for that user only, and returns the email. No preset is chosen. */
export async function signUpWithFlags(page: Page, tag: string): Promise<string> {
  const email = `eh-${tag}-${Date.now()}@example.com`;
  await signUpAndVerify(page, email, PASSWORD);
  setUserFlag(email, 'appearance.motion');
  setUserFlag(email, 'appearance.event_horizon');
  return email;
}

/** PATCH /me with `data`, then reload the month view so the layer reflects it. */
export async function setPrefs(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/me', { headers: await csrfHeaders(page), data });
  expect(res.ok()).toBe(true);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await expect(page.locator(LAYER)).toHaveCount(1);
}

/** Signs up with both flags on and the Event horizon preset saved; waits for the canvas. */
export async function signedInEventHorizon(page: Page, tag: string): Promise<string> {
  const email = await signUpWithFlags(page, tag);
  await setPrefs(page, { motionPreset: 'event-horizon' });
  await expect(page.locator(CANVAS)).toBeVisible({ timeout: 15_000 });
  return email;
}

/**
 * Wraps drawArrays so `window.__ehFrames` counts draw calls. Add it before the first navigation of
 * the page (an init script runs on every later load, and the counter restarts at 0 on each).
 */
export async function addFrameCounter(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __ehFrames: number };
    w.__ehFrames = 0;
    const orig = WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays = function (...args: Parameters<typeof orig>) {
      w.__ehFrames++;
      return orig.apply(this, args);
    };
  });
}

export const frameCount = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __ehFrames?: number }).__ehFrames ?? 0);

/** Draw calls over `ms`, after waiting 300 ms for a stop condition's last transition frame. */
export async function framesOver(page: Page, ms: number, settleMs = 300): Promise<number> {
  await page.waitForTimeout(settleMs);
  const before = await frameCount(page);
  await page.waitForTimeout(ms);
  return (await frameCount(page)) - before;
}

/** Hides or shows the page the way App.vue listens for it (Playwright cannot hide a tab). */
export async function setHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate(
    (s) => {
      Object.defineProperty(document, 'visibilityState', { value: s, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    },
    hidden ? 'hidden' : 'visible',
  );
}

/** Drawing buffer size over CSS size: 0.5, then 0.35 once the preset lowers its detail. */
export const bufferScale = (page: Page): Promise<number> =>
  page.locator(CANVAS).evaluate((c: HTMLCanvasElement) => c.width / c.clientWidth);

/**
 * Pixel units of the fixed framing: the hole is at 50 % across and 42 % down, one Schwarzschild
 * radius is 0.38 * min(w, h) / 12 CSS px, and the shadow radius is 3*sqrt(3)/2 (= 2.598) of them.
 */
export function framing(
  w: number,
  h: number,
): { cx: number; cy: number; u: number; shadow: number } {
  const u = (0.38 * Math.min(w, h)) / 12;
  return { cx: 0.5 * w, cy: 0.42 * h, u, shadow: 2.598 * u };
}

/**
 * Hides everything but the background layer, lifts the canvas's CSS opacity cap and puts a black
 * ground behind it, so a screenshot of the canvas shows its pixels and nothing from the glass panels.
 */
export async function isolateCanvas(page: Page): Promise<void> {
  await page.addStyleTag({
    content: `
      * { visibility: hidden !important; }
      html, body, #app { background: #000 !important; }
      ${LAYER}, ${LAYER} * { visibility: visible !important; }
      ${LAYER} { opacity: 1 !important; }
      ${CANVAS} { opacity: 1 !important; }
    `,
  });
}

/**
 * PNG of the canvas's viewport rectangle. Uses a page clip rather than locator.screenshot, whose
 * stability check waits on requestAnimationFrame and would hang under a paused Playwright clock.
 */
export async function grabCanvas(page: Page): Promise<Buffer> {
  const box = await page.locator(CANVAS).boundingBox();
  if (!box) throw new Error('grabCanvas: the canvas has no box');
  return page.screenshot({ clip: box });
}

/**
 * Decodes the PNGs inside the page (fetch data URL -> createImageBitmap -> OffscreenCanvas ->
 * getImageData) and runs `fn` there, so only numbers cross back. `fn` receives
 * `{ w, h, data }` per image (RGBA) plus `arg` (JSON) and must be self-contained: it is serialised
 * with toString, so it cannot close over test variables.
 */
export async function analyse<A, T>(
  page: Page,
  pngs: Buffer[],
  arg: A,
  fn: (imgs: { w: number; h: number; data: Uint8ClampedArray }[], arg: A) => T,
): Promise<T> {
  const urls = pngs.map((b) => `data:image/png;base64,${b.toString('base64')}`);
  return page.evaluate(
    `(async () => {
      const imgs = [];
      for (const u of ${JSON.stringify(urls)}) {
        const bmp = await createImageBitmap(await (await fetch(u)).blob());
        const oc = new OffscreenCanvas(bmp.width, bmp.height);
        const ctx = oc.getContext('2d');
        ctx.drawImage(bmp, 0, 0);
        imgs.push({ w: bmp.width, h: bmp.height, data: ctx.getImageData(0, 0, bmp.width, bmp.height).data });
      }
      return (${fn.toString()})(imgs, ${JSON.stringify(arg ?? null)});
    })()`,
  ) as Promise<T>;
}

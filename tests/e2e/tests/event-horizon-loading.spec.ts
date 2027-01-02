import { expect, test } from '@playwright/test';
import { csrfHeaders, signUpAndVerify } from '../fixtures/index.js';
import { PASSWORD, setUserFlag } from '../fixtures/event-horizon.js';

/**
 * T033 (spec 007 US3, FR-011, SC-003): with another preset, nothing of the WebGL chunk is fetched
 * while the month view loads. The listener is on the context and attached before sign-up, so
 * requests made by a service worker precache are caught too.
 */

test('with Particles chosen no response carries the event-horizon shader', async ({ page }) => {
  const hits: string[] = [];
  page.context().on('response', async (res) => {
    const type = res.request().resourceType();
    if (!['script', 'document', 'fetch', 'xhr', 'other'].includes(type)) return;
    try {
      const body = await res.text();
      if (res.url().includes('uLens') || body.includes('uLens') || body.includes('#version 300 es'))
        hits.push(res.url());
    } catch {
      // redirects and aborted bodies have no text
    }
  });

  const email = `eh-load-${Date.now()}@example.com`;
  await signUpAndVerify(page, email, PASSWORD);
  setUserFlag(email, 'appearance.motion');
  setUserFlag(email, 'appearance.event_horizon');
  const res = await page.request.patch('/me', {
    headers: await csrfHeaders(page),
    data: { motionPreset: 'particles' },
  });
  expect(res.ok()).toBe(true);

  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[data-testid="background-motion"]')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.dataset['motion'])).toBe('particles');
  expect(hits).toEqual([]);
});

test('the production service worker precaches other assets but not the renderer chunk (FR-011)', async ({
  request,
}) => {
  const res = await request.get('http://localhost:4173/sw.js');
  expect(res.ok()).toBe(true);
  const sw = await res.text();
  expect(sw).toContain('index.html');
  expect(sw).not.toContain('eventHorizon');
});

test('the production service worker precaches no design and not the calendar (spec 2027-01-01)', async ({
  request,
}) => {
  const sw = await (await request.get('http://localhost:4173/sw.js')).text();
  const precached = [...sw.matchAll(/url:\s*"(assets\/[^"]+)"/g)].map((m) => m[1]!);
  const month = precached.find((url) => /^assets\/MonthView-.*\.js$/.test(url));
  expect(month).toBeDefined();
  // The month's own chunk names the calendar's, so a renamed one can't slip past the check below.
  const chunk = await (await request.get(`http://localhost:4173/${month}`)).text();
  expect(chunk).toMatch(/MonthCalendar-[\w-]+\.js/);
  expect(precached.filter((url) => /^assets\/(designs\/|MonthCalendar-)/.test(url))).toEqual([]);
});

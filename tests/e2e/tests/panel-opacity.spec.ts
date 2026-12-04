import { expect, test, type Page } from '@playwright/test';
import { signUpWithFlags } from '../fixtures/event-horizon.js';

/** Settings › Appearance › Panel opacity: 0 is fully see-through glass, 100 the glass as designed. */

// Alpha 0 reads as rgba(…, 0) or color(srgb … / 0), depending on how Chromium serialises the mix.
const glass = (page: Page) =>
  page.evaluate(() => {
    const s = getComputedStyle(document.querySelector('.surface')!);
    return { background: s.backgroundColor, filter: s.backdropFilter };
  });
const saved = (page: Page) =>
  page.waitForResponse((r) => r.url().endsWith('/me') && r.request().method() === 'PATCH');

test('the Panel opacity slider at 0 clears the glass fill and blur, and it survives a reload', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await signUpWithFlags(page, 'opacity');
  await page.goto('/settings#sg-look');
  await page.waitForLoadState('networkidle');
  const slider = page.getByRole('slider', { name: 'Panel opacity' });
  await expect(slider).toHaveValue('100');
  const before = await glass(page);
  expect(before.background).not.toMatch(/(, 0\)|\/ 0\))$/);
  expect(before.filter).toContain('blur(24px)');

  const done = saved(page);
  await slider.fill('0');
  await done;
  const cleared = {
    background: expect.stringMatching(/(, 0\)|\/ 0\))$/),
    filter: expect.stringContaining('blur(0px)'),
  };
  await expect.poll(() => glass(page)).toEqual(cleared);

  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('slider', { name: 'Panel opacity' })).toHaveValue('0');
  await expect.poll(() => glass(page)).toEqual(cleared);
});

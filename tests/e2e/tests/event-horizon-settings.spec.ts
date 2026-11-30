import { expect, test, type Page } from '@playwright/test';
import { CANVAS, PASSWORD, signUpWithFlags } from '../fixtures/event-horizon.js';

/** T012 (spec 007 US1, FR-001, FR-002): choosing Event horizon in Settings, and it sticking. */

const motionOf = (page: Page) => page.evaluate(() => document.documentElement.dataset['motion']);
const presets = (page: Page) => page.getByRole('radiogroup', { name: 'Background motion' });
const saved = (page: Page) =>
  page.waitForResponse((r) => r.url().endsWith('/me') && r.request().method() === 'PATCH');

test('picking Event horizon sets data-motion, shows the canvas, and survives a reload and a second context', async ({
  page,
  browser,
}) => {
  const email = await signUpWithFlags(page, 'pick');
  await page.goto('/settings#sg-look');
  await page.waitForLoadState('networkidle');

  const radio = presets(page).getByRole('radio', { name: 'Event horizon' });
  await expect(radio).toBeVisible();
  await expect(presets(page)).toContainText('A black hole bending the light of its own disc');
  expect(await motionOf(page)).not.toBe('event-horizon');

  const done = saved(page);
  await radio.check();
  await expect.poll(() => motionOf(page)).toBe('event-horizon');
  await done;
  await expect(page.locator(CANVAS)).toBeVisible({ timeout: 15_000 });

  await page.reload();
  await expect.poll(() => motionOf(page)).toBe('event-horizon');
  await expect(presets(page).getByRole('radio', { name: 'Event horizon' })).toBeChecked();
  await expect(page.locator(CANVAS)).toBeVisible({ timeout: 15_000 });

  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto('/login');
  await other.getByLabel(/email/i).fill(email);
  await other.getByLabel(/password/i).fill(PASSWORD);
  await other.getByRole('button', { name: /sign in/i }).click();
  await expect(other).toHaveURL('/');
  await expect.poll(() => motionOf(other)).toBe('event-horizon');
  await expect(other.locator(CANVAS)).toBeVisible({ timeout: 15_000 });
  await context.close();
});

import { randomInt } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  csrfHeaders,
  enableWidgetFlags,
  mockOpenMeteo,
  signUpAndVerify,
} from '../fixtures/index.js';

// Not a real phrase, see tests/e2e/fixtures/index.ts's signUpAndVerify comment.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';

/**
 * Spec 008 (T053, ci): one widget per kind, except weather. A kind already on the dashboard is
 * marked in the Add sheet, the API refuses a second with `kind_taken`, and only a weather widget's
 * menu offers Duplicate. No mock controls and no stocks rows: it runs in `ci` beside the others.
 */
test.beforeAll(() => enableWidgetFlags());

const uniqueEmail = (tag: string) => `e2e-${tag}-${crypto.randomUUID()}@example.test`;

async function signedIn(page: Page, tag: string) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signUpAndVerify(page, uniqueEmail(tag), PASSWORD);
  await expect(page).toHaveURL('/');
}

const post = async (page: Page, data: unknown) =>
  page.request.post('/widgets', { data, headers: await csrfHeaders(page) });

const frame = (page: Page, title: string) => page.getByRole('article', { name: title }).first();

test('the Add sheet marks a kind already on the dashboard and offers no Add for it', async ({
  page,
}) => {
  await signedIn(page, 'opk-sheet');
  expect((await post(page, { kind: 'spend_pace' })).ok()).toBe(true);
  await page.reload();
  await page.getByTestId('add-widget').click();
  const dialog = page.getByRole('dialog', { name: /add widget/i });
  const taken = dialog.locator('li[data-kind="spend_pace"]');
  await expect(taken.locator('.desk-add-widget-taken')).toHaveText('Already on your dashboard');
  await expect(taken.getByRole('button', { name: 'Add' })).toHaveCount(0);
  // A kind not yet on the dashboard still offers Add.
  await expect(
    dialog.locator('li[data-kind="fixed_costs"]').getByRole('button', { name: 'Add' }),
  ).toBeVisible();
});

test('a second widget of the same kind is refused with kind_taken', async ({ page }) => {
  await signedIn(page, 'opk-api');
  expect((await post(page, { kind: 'spend_pace' })).ok()).toBe(true);
  const again = await post(page, { kind: 'spend_pace' });
  expect(again.status()).toBe(409);
  expect((await again.json()).error.code).toBe('kind_taken');
});

test('only a weather widget offers Duplicate in its menu', async ({ page }) => {
  await signedIn(page, 'opk-menu');
  const place = {
    name: `Zq${Array.from({ length: 8 }, () => 'abcdefghijklmnop'[randomInt(16)]).join('')}`,
    admin1: 'Testshire',
    country: 'Testland',
    lat: +(10 + randomInt(7000) / 100).toFixed(2),
    lon: +(-170 + randomInt(34000) / 100).toFixed(2),
    timeZone: 'Europe/London',
  };
  await mockOpenMeteo().addPlace(place);
  expect((await post(page, { kind: 'spend_pace' })).ok()).toBe(true);
  expect((await post(page, { kind: 'fixed_costs' })).ok()).toBe(true);
  expect((await post(page, { kind: 'currency', settings: { currencies: ['EUR'] } })).ok()).toBe(
    true,
  );
  expect((await post(page, { kind: 'weather', place })).ok()).toBe(true);
  await page.reload();
  for (const [title, duplicate] of [
    ['Spend pace', 0],
    ['Fixed costs', 0],
    ['Currency', 0],
    ['Weather', 1],
  ] as const) {
    await frame(page, title).getByLabel(`${title} menu`).click();
    await expect(frame(page, title).getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(frame(page, title).getByRole('button', { name: 'Duplicate' })).toHaveCount(
      duplicate,
    );
    await frame(page, title).getByLabel(`${title} menu`).click();
  }
});

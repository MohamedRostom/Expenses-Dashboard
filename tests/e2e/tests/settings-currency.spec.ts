import { expect, type Page, test } from '@playwright/test';
import { csrfHeaders, signUpAndVerify } from '../fixtures/index.js';

// Not a real phrase, see tests/e2e/fixtures/index.ts's signUpAndVerify comment.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';

// BUG-005: the nightly smoke opened bare /settings after the currency control moved to the
// Preferences tab. This guards that `#st-currency` still lands on the control and that
// changing it re-derives the month total.
async function pickCurrency(page: Page, label: RegExp, code: string): Promise<void> {
  await page.getByRole('combobox', { name: label }).fill(code);
  await page.getByText(new RegExp(`^${code} —`)).click();
}

test('#st-currency opens the default-currency control and the Spent tile follows the change', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const email = `e2e-currency-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;
  await signUpAndVerify(page, email, PASSWORD);
  await expect(page).toHaveURL('/');

  const res = await page.request.post('/expenses', {
    data: {
      description: `Currency guard ${Date.now()}`,
      amount: { minor: 1000, currency: 'USD' },
      date: new Date().toISOString().slice(0, 10),
      categoryId: null,
      paidWith: 'card',
      kind: 'variable',
    },
    headers: await csrfHeaders(page),
  });
  expect(res.status()).toBe(201);

  await page.goto('/settings#st-currency');
  await pickCurrency(page, /default currency/i, 'EUR');
  await expect(page.getByText('Currency updated.')).toBeVisible({ timeout: 60_000 });

  await page.goto('/');
  await expect(
    page.locator('.desk-tile', { hasText: 'Spent' }).locator('.desk-tile-value'),
  ).toContainText(/EUR\s*$/, { timeout: 60_000 });
});

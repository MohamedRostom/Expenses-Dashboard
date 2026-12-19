import { expect, test, type Page } from '@playwright/test';
import { axeCheck, csrfHeaders, signUpAndVerify } from '../fixtures/index.js';
import { setUserFlag } from '../fixtures/event-horizon.js';

// Spec 009: the year view's Bars | Line switch. The flag `charts.year_lines` is off globally in CI,
// so each test turns it on for its own user only.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';
const CATEGORIES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];

/** Signs up, files expenses in five categories on the first day of January to March, and opens /year. */
async function seedYear(page: Page, tag: string): Promise<string> {
  const email = `year-lines-${tag}-${Date.now()}@example.com`;
  await signUpAndVerify(page, email, PASSWORD);
  setUserFlag(email, 'charts.year_lines');
  const me = (await (await page.request.get('/me')).json()) as {
    user: { defaultCurrency: string };
  };
  const year = new Date().getFullYear();
  for (const [i, name] of CATEGORIES.entries()) {
    const made = await page.request.post('/categories', {
      headers: await csrfHeaders(page),
      // A small budget so the Total goes over it in the seeded months.
      data: {
        name,
        colour: ['#3a6ea5', '#b5651d', '#6a994e', '#8e5ea2', '#c0392b'][i],
        budgetMinor: 1_000,
      },
    });
    expect(made.ok()).toBe(true);
    const id = ((await made.json()) as { category: { id: string } }).category.id;
    for (const month of ['01', '02', '03']) {
      const res = await page.request.post('/expenses', {
        headers: await csrfHeaders(page),
        data: {
          description: `${name} ${month}`,
          // Descending sizes so "top 3" is Alpha, Bravo, Charlie.
          amount: { minor: (CATEGORIES.length - i) * 10_000, currency: me.user.defaultCurrency },
          date: `${year}-${month}-01`,
          categoryId: id,
          paidWith: 'card',
          kind: 'variable',
        },
      });
      expect(res.ok()).toBe(true);
    }
  }
  await page.goto('/year');
  await expect(page.getByRole('tab', { name: 'Line' })).toBeVisible();
  return email;
}

const chip = (page: Page, id: string) => page.locator(`[data-chip="${id}"]`);
const chipByName = (page: Page, name: string) => page.locator('[data-chip]', { hasText: name });

test('switching to Line shows Total and the top categories, and a chip toggles a line', async ({
  page,
}) => {
  await seedYear(page, 'switch');
  await page.getByRole('tab', { name: 'Line' }).click();

  await expect(chip(page, 'total')).toHaveAttribute('aria-pressed', 'true');
  for (const name of ['Alpha', 'Bravo', 'Charlie']) {
    await expect(chipByName(page, name)).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(chipByName(page, 'Delta')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('polyline[data-series]')).toHaveCount(4);

  await chipByName(page, 'Delta').click();
  await expect(chipByName(page, 'Delta')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('polyline[data-series]')).toHaveCount(5);

  await chipByName(page, 'Delta').click();
  await expect(page.locator('polyline[data-series]')).toHaveCount(4);

  // The Total goes over its budget in the seeded months: a diamond marks it.
  await expect(page.locator('[data-over-budget]').first()).toBeVisible();
});

test("the line view's month button opens that month", async ({ page }) => {
  await seedYear(page, 'month');
  await page.getByRole('tab', { name: 'Line' }).click();
  const year = new Date().getFullYear();
  await page.locator(`[data-month="${year}-02"]`).click();
  await expect(page).toHaveURL(new RegExp(`/\\?month=${year}-02$`));
});

test('the Bars | Line choice and the visible lines survive a reload', async ({ page }) => {
  await seedYear(page, 'reload');
  await page.getByRole('tab', { name: 'Line' }).click();
  await chipByName(page, 'Delta').click();
  await chipByName(page, 'Bravo').click();

  await page.reload();
  await expect(page.getByRole('tab', { name: 'Line' })).toHaveAttribute('aria-selected', 'true');
  await expect(chipByName(page, 'Delta')).toHaveAttribute('aria-pressed', 'true');
  await expect(chipByName(page, 'Bravo')).toHaveAttribute('aria-pressed', 'false');

  await page.getByRole('tab', { name: 'Bars' }).click();
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Bars' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-chip]')).toHaveCount(0);
});

test('the line view has no axe violations', async ({ page }) => {
  await seedYear(page, 'axe');
  await page.getByRole('tab', { name: 'Line' }).click();
  await expect(chip(page, 'total')).toBeVisible();
  await axeCheck(page);
});

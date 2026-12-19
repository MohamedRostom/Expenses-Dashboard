import { expect, test, type Page } from '@playwright/test';
import { axeCheck, csrfHeaders, signUpAndVerify } from '../fixtures/index.js';

// Not a real phrase — see tests/e2e/fixtures/index.ts's signUpAndVerify comment.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';

// BUG-010: the month's entries read newest date first, and can be sorted by date or amount.
// Days 01-03 of the current month are valid dates whatever today is (the API accepts dates up to
// a year ahead), so no clock freeze is needed.
const month = new Date().toISOString().slice(0, 7);

async function seed(page: Page) {
  await signUpAndVerify(page, `e2e-month-sort-${Date.now()}@example.test`, PASSWORD);
  const me = (await (await page.request.get('/me')).json()) as {
    user: { defaultCurrency: string };
  };
  // Added out of date order on purpose: Alpha 02, Bravo 03, Charlie 01.
  for (const [description, day, minor] of [
    ['Alpha', '02', 500],
    ['Bravo', '03', 100],
    ['Charlie', '01', 900],
  ] as const) {
    const res = await page.request.post('/expenses', {
      headers: await csrfHeaders(page),
      data: {
        description,
        amount: { minor, currency: me.user.defaultCurrency },
        date: `${month}-${day}`,
        categoryId: null,
        paidWith: 'card',
        kind: 'variable',
      },
    });
    expect(res.ok()).toBe(true);
  }
  await page.goto('/');
}

const names = (page: Page) => page.locator('[data-panel="entries"] tbody .desk-item-name');
const head = (page: Page, name: 'Date' | 'Amount') =>
  page.locator('[data-panel="entries"] th', { has: page.getByRole('button', { name }) });

test('entries read newest date first, sort from the keyboard, and keep the order on reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seed(page);
  await expect(names(page)).toHaveText(['Bravo', 'Alpha', 'Charlie']);
  await expect(head(page, 'Date')).toHaveAttribute('aria-sort', 'descending');
  await expect(head(page, 'Amount')).toHaveAttribute('aria-sort', 'none');

  // Date head: the current column, so Enter flips it to oldest first.
  await page.getByRole('button', { name: 'Date' }).focus();
  await page.keyboard.press('Enter');
  await expect(names(page)).toHaveText(['Charlie', 'Alpha', 'Bravo']);
  await expect(head(page, 'Date')).toHaveAttribute('aria-sort', 'ascending');

  // Amount head: another column, so Space starts at largest first; a second press flips it.
  await page.getByRole('button', { name: 'Amount' }).focus();
  await page.keyboard.press('Space');
  await expect(names(page)).toHaveText(['Charlie', 'Alpha', 'Bravo']);
  await expect(head(page, 'Amount')).toHaveAttribute('aria-sort', 'descending');
  await expect(head(page, 'Date')).toHaveAttribute('aria-sort', 'none');
  await page.keyboard.press('Space');
  await expect(names(page)).toHaveText(['Bravo', 'Alpha', 'Charlie']);
  await expect(head(page, 'Amount')).toHaveAttribute('aria-sort', 'ascending');

  await page.reload();
  await expect(names(page)).toHaveText(['Bravo', 'Alpha', 'Charlie']);
  await expect(head(page, 'Amount')).toHaveAttribute('aria-sort', 'ascending');

  await axeCheck(page, { include: '[data-panel="entries"]' });
});

test('at 360 px a Sort select takes over from the headers', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await seed(page);
  await expect(names(page)).toHaveText(['Bravo', 'Alpha', 'Charlie']);
  const sort = page.getByLabel('Sort');
  await expect(sort.locator('option')).toHaveText([
    'Newest first',
    'Oldest first',
    'Largest first',
    'Smallest first',
  ]);
  await sort.selectOption('amount-desc');
  await expect(names(page)).toHaveText(['Charlie', 'Alpha', 'Bravo']);
  await sort.selectOption('date-asc');
  await expect(names(page)).toHaveText(['Charlie', 'Alpha', 'Bravo']);
  await sort.selectOption('amount-asc');
  await expect(names(page)).toHaveText(['Bravo', 'Alpha', 'Charlie']);
  await axeCheck(page, { include: '[data-panel="entries"]' });

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByLabel('Sort')).toHaveCount(0);
});

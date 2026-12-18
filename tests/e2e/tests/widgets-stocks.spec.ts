import { expect, test, type Page } from '@playwright/test';
import {
  axeCheck,
  csrfHeaders,
  enableWidgetFlags,
  psql,
  signUpAndVerify,
} from '../fixtures/index.js';

// Not a real phrase, see tests/e2e/fixtures/index.ts's signUpAndVerify comment.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';

/**
 * Spec 008 US1 (T018, ci): the stocks widget through the real stack with the EODHD mock. The mock's
 * fixtures hold AAPL.US, VOD.LSE, MSFT.US and BARC.LSE with history (plus VWRL.LSE, owned by the
 * failures spec), so SC-001's four listings found by company name are exercised in full. Search is limited to 10 per 60 s per
 * user, so each test signs up its own user and searches little.
 */
// The source pause is stored by the API, not the mock: the paused-picker test lives in
// widgets-stocks-failures.spec.ts, which owns every mock control. Clear any stored pause first.
test.describe.configure({ mode: 'default' });
const clearStoredPause = () =>
  psql("update flags set value = null where key = 'widgets.stocks_paused_until'");

test.beforeAll(() => {
  enableWidgetFlags();
  clearStoredPause();
  psql(
    "insert into flags (key, description, default_on) values ('widgets.stocks','widgets.stocks',true) on conflict (key) do update set default_on = true",
  );
});

const uniqueEmail = (tag: string) => `e2e-${tag}-${crypto.randomUUID()}@example.test`;

async function signedIn(page: Page, tag: string) {
  await signUpAndVerify(page, uniqueEmail(tag), PASSWORD);
  await expect(page).toHaveURL('/');
}

async function openStocksPicker(page: Page) {
  await page.getByTestId('add-widget').click();
  const dialog = page.getByRole('dialog', { name: /add widget/i });
  await dialog
    .getByRole('listitem')
    .filter({ hasText: 'Stocks' })
    .getByRole('button', { name: 'Add' })
    .click();
  return dialog;
}

async function searchFor(dialog: ReturnType<Page['getByRole']>, q: string) {
  await dialog.getByLabel('Search for a stock').fill(q);
  await expect(dialog.getByTestId('listing-option').first()).toBeVisible({ timeout: 5000 });
}

test('Stocks is in the add list', async ({ page }) => {
  await signedIn(page, 'stk-list');
  await page.getByTestId('add-widget').click();
  const dialog = page.getByRole('dialog', { name: /add widget/i });
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Stocks' })).toBeVisible();
});

test('one typed character searches and lists name, ticker, exchange and currency; US and London appear', async ({
  page,
}) => {
  await signedIn(page, 'stk-search');
  const dialog = await openStocksPicker(page);
  await searchFor(dialog, 'a');
  const list = await dialog.getByTestId('listing-option').allTextContents();
  const text = list.join('\n');
  expect(text).toMatch(/Apple Inc/);
  expect(text).toMatch(/AAPL/);
  expect(text).toMatch(/USD/);
  expect(text).toMatch(/LSE/); // a London listing for the same one-letter query
  expect(text).toMatch(/\bUS\b/);
});

for (const size of [
  { width: 360, height: 740 },
  { width: 1280, height: 800 },
]) {
  test(`four listings found by name show four labelled charts within 2 s of saving at ${size.width} px, axe clean in both themes`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await signedIn(page, `stk-add-${size.width}`);
    const dialog = await openStocksPicker(page);
    for (const [q, pick] of [
      ['Apple', 'AAPL'],
      ['Vodafone', 'LSE'],
      ['Microsoft', 'MSFT'],
      ['Barclays', 'BARC'],
    ] as const) {
      await searchFor(dialog, q);
      // Match the name too: the previous query's results are still on screen until the new ones land.
      await dialog
        .getByTestId('listing-option')
        .filter({ hasText: q })
        .filter({ hasText: pick })
        .first()
        .click();
    }
    await dialog.getByTestId('listing-add').click();
    if (size.width < 768) {
      // Phones show each widget as one tappable summary line (spec 003); its charts open on tap.
      await page.getByRole('button', { name: /^Stocks AAPL/ }).click({ timeout: 2000 });
    }
    const charts = page.locator('[data-widget-id] [role="img"][aria-label]');
    // SC-001: four charts within 2 s of saving (on a phone, of opening the summary line).
    await expect(charts).toHaveCount(4, { timeout: 2000 });
    await expect(page.getByText('Data by EODHD')).toHaveCount(1);
    await expect(page.getByText('End-of-day closes, for information only.')).toBeVisible();
    if (size.width >= 768) {
      // The frame is sized from its listings: every row shows in full, nothing sits in an inner scroll.
      // Four rows outgrow an 800 px window, so each is scrolled to with the page, then seen whole.
      const last = page.locator('.desk-stock-row').nth(3);
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
      const info = page.getByText('End-of-day closes, for information only.');
      await info.scrollIntoViewIfNeeded();
      await expect(info).toBeInViewport({ ratio: 1 });
      const clipped = await page
        .locator('.desk-widget-body')
        .first()
        .evaluate((b) => b.scrollHeight - b.clientHeight);
      expect(clipped).toBeLessThanOrEqual(0);
    }
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await axeCheck(page);
    }
  });
}

test('a fifth listing is refused in the picker with the limit visible', async ({ page }) => {
  await signedIn(page, 'stk-cap');
  const dialog = await openStocksPicker(page);
  await searchFor(dialog, 'a');
  const rows = dialog.getByTestId('listing-option');
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(5);
  for (let i = 0; i < 4; i++) await rows.nth(i).click();
  await expect(dialog.getByText('A stocks widget holds up to 4 listings.')).toBeVisible();
  await expect(rows.nth(4)).toBeDisabled();
});

test('a duplicate is refused: the held listing is disabled in settings add-more', async ({
  page,
}) => {
  await signedIn(page, 'stk-dup');
  const dialog = await openStocksPicker(page);
  await searchFor(dialog, 'aapl');
  await dialog.getByTestId('listing-option').first().click();
  await dialog.getByTestId('listing-add').click();
  await expect(page.locator('[data-widget-id] [role="img"][aria-label]')).toHaveCount(1);

  await page.getByLabel('Stocks menu').click();
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: /widget settings/i });
  await settings.getByLabel('Search for a stock').fill('aapl');
  const row = settings.getByTestId('listing-option').first();
  await expect(row).toBeDisabled();
  await expect(settings.getByText('Already in this widget')).toBeVisible();

  // the same refusal from the API, which owns the rule
  const res = await page.request.post('/widgets', {
    data: { kind: 'stocks', settings: { listings: ['AAPL.US', 'AAPL.US'], period: '1M' } },
    headers: await csrfHeaders(page),
  });
  expect(res.status()).toBe(422);
});

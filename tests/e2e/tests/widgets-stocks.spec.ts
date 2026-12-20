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
 * Spec 008 US1 (T018, T053, ci): the Stocks tab and its month-view widget through the real stack with the EODHD mock. The mock's
 * fixtures hold AAPL.US, VOD.LSE, MSFT.US and BARC.LSE with history (plus VWRL.LSE, owned by the
 * failures spec), so SC-001's four listings found by company name are exercised in full. Search is limited to 10 per 60 s per
 * user, so each test signs up its own user and searches little. Panels follow the width, at most four to a
 * row (R12): four companies are three to a row at 1280 and one at 360, never four.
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

const panels = (page: Page) => page.locator('li.desk-stock-row--panel');

/** The AAPL.US and VOD.LSE rows are only read here, never changed: other stocks specs share them. */
async function seedList(page: Page, ids: string[], queries: string[]) {
  // The API adds only a listing it tracks or has seen in a search, so search for each first.
  for (const q of queries) await page.request.get(`/stocks/search?q=${q}`);
  const res = await page.request.post('/stocks/list', {
    data: { ids },
    headers: await csrfHeaders(page),
  });
  expect(res.ok(), await res.text()).toBe(true);
}

async function openPicker(page: Page) {
  await page.getByRole('button', { name: 'Add company' }).click();
  return page.getByRole('dialog', { name: 'Add company' });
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

for (const size of [
  { width: 360, height: 740 },
  { width: 1280, height: 800 },
]) {
  test(`Stocks is in the nav at ${size.width} px and opens an empty tab`, async ({ page }) => {
    await page.setViewportSize(size);
    await signedIn(page, `stk-nav-${size.width}`);
    await page.getByRole('link', { name: 'Stocks' }).click();
    await expect(page).toHaveURL('/stocks');
    await expect(page.getByText('No companies yet')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add company' })).toBeVisible();
  });
}

test('the add search lists name, ticker, exchange and currency; US and London appear', async ({
  page,
}) => {
  await signedIn(page, 'stk-search');
  await page.goto('/stocks');
  const dialog = await openPicker(page);
  await searchFor(dialog, 'a');
  const text = (await dialog.getByTestId('listing-option').allTextContents()).join('\n');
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
  test(`four companies found by name show four labelled panels within 2 s of saving at ${size.width} px, axe clean in both themes`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await signedIn(page, `stk-add-${size.width}`);
    await page.goto('/stocks');
    await expect(page.getByText('No companies yet')).toBeVisible();
    const dialog = await openPicker(page);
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
    // SC-001: four labelled panels within 2 s of saving.
    await expect(panels(page)).toHaveCount(4, { timeout: 2000 });
    await expect(panels(page).locator('h2.desk-stock-name')).toHaveCount(4);
    await expect(panels(page).locator('[role="img"][aria-label]')).toHaveCount(4);
    await expect(page.getByText('Data by EODHD')).toHaveCount(1);
    await expect(page.getByText('End-of-day closes, for information only.')).toBeVisible();

    // Columns follow the width, at most four (R12): three to a row at 1280, one at 360.
    const boxes = await Promise.all(
      [0, 1, 2, 3].map(async (i) => (await panels(page).nth(i).boundingBox())!),
    );
    if (size.width >= 1024) {
      expect(new Set(boxes.slice(0, 3).map((b) => Math.round(b.y))).size).toBe(1);
      expect(boxes[3]!.y).toBeGreaterThan(boxes[0]!.y);
    } else {
      expect(new Set(boxes.map((b) => Math.round(b.x))).size).toBe(1);
    }

    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await axeCheck(page);
    }
  });
}

test('at four the Add button is aria-disabled and says the list is full', async ({ page }) => {
  await signedIn(page, 'stk-full');
  await seedList(
    page,
    ['AAPL.US', 'VOD.LSE', 'MSFT.US', 'BARC.LSE'],
    ['Apple', 'Vodafone', 'Microsoft', 'Barclays'],
  );
  await page.goto('/stocks');
  await expect(panels(page)).toHaveCount(4);
  const add = page.getByRole('button', { name: 'Add company' });
  await expect(add).toHaveAttribute('aria-disabled', 'true');
  await expect(
    page.getByText('Your list is full: 4 companies. Remove one to add another.'),
  ).toBeVisible();
  await add.click({ force: true }); // aria-disabled keeps the button focusable; the click must do nothing
  await expect(page.getByRole('dialog', { name: 'Add company' })).toHaveCount(0);
});

test('the picker stops at the cap and shows the limit', async ({ page }) => {
  await signedIn(page, 'stk-cap');
  await page.goto('/stocks');
  const dialog = await openPicker(page);
  await searchFor(dialog, 'a');
  const rows = dialog.getByTestId('listing-option');
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(5);
  for (let i = 0; i < 4; i++) await rows.nth(i).click();
  await expect(dialog.getByText('Your list holds up to 4 companies.')).toBeVisible();
  await expect(rows.nth(4)).toBeDisabled();
});

test('a held company cannot be picked again, and a repeated add through the API is a no-op', async ({
  page,
}) => {
  await signedIn(page, 'stk-dup');
  await seedList(page, ['AAPL.US'], ['aapl']);
  await page.goto('/stocks');
  await expect(panels(page)).toHaveCount(1);
  const dialog = await openPicker(page);
  await searchFor(dialog, 'aapl');
  await expect(dialog.getByTestId('listing-option').first()).toBeDisabled();
  await expect(dialog.getByText('Already on your list')).toBeVisible();

  const res = await page.request.post('/stocks/list', {
    data: { ids: ['AAPL.US'] },
    headers: await csrfHeaders(page),
  });
  expect(res.status()).toBe(200);
  expect((await res.json()).listings).toHaveLength(1);
});

test('the month widget shows one tile per company, and an empty list links to the tab', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signedIn(page, 'stk-widget');
  const added = await page.request.post('/widgets', {
    data: { kind: 'stocks' },
    headers: await csrfHeaders(page),
  });
  expect(added.ok(), await added.text()).toBe(true);
  await page.reload();
  const widget = page.locator('[data-widget-id]').filter({ hasText: 'No companies yet' });
  const link = widget.getByRole('link', { name: 'Add companies on the Stocks tab' });
  await expect(link).toHaveAttribute('href', '/stocks');

  await seedList(
    page,
    ['AAPL.US', 'VOD.LSE', 'MSFT.US', 'BARC.LSE'],
    ['Apple', 'Vodafone', 'Microsoft', 'Barclays'],
  );
  await page.reload();
  await expect(page.locator('li.desk-tile')).toHaveCount(4);
  await expect(page.locator('li.desk-tile .desk-tile-ticker')).toHaveText([
    'AAPL',
    'VOD',
    'MSFT',
    'BARC',
  ]);
  await expect(page.getByText('End-of-day closes, for information only.')).toBeVisible();
});

test('axe finds nothing serious on /stocks and on / in both themes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signedIn(page, 'stk-axe');
  await seedList(page, ['AAPL.US', 'VOD.LSE'], ['aapl', 'vod']);
  const res = await page.request.post('/widgets', {
    data: { kind: 'stocks' },
    headers: await csrfHeaders(page),
  });
  expect(res.ok(), await res.text()).toBe(true);
  for (const path of ['/stocks', '/']) {
    await page.goto(path);
    await expect(
      path === '/stocks' ? panels(page).first() : page.locator('li.desk-tile').first(),
    ).toBeVisible();
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await axeCheck(page);
    }
  }
});

// Spec 008 T061: tile date, widget layout (T057-T058) and undo on remove (T059). The five-minute
// reload (T060) has no e2e: unit tests cover the poll with fake timers.
async function widgetUser(page: Page, tag: string, width: number) {
  await page.setViewportSize({ width, height: 800 });
  await signedIn(page, tag);
  await seedList(page, ['AAPL.US', 'VOD.LSE'], ['Apple', 'Vodafone']);
  const added = await page.request.post('/widgets', {
    data: { kind: 'stocks' },
    headers: await csrfHeaders(page),
  });
  expect(added.ok(), await added.text()).toBe(true);
  await page.goto('/');
  // By title, not by `.desk-stocks`: below 768 the frame starts collapsed and the body isn't rendered.
  const frame = page
    .locator('[data-widget-id]')
    .filter({ has: page.getByTestId('widget-title').filter({ hasText: /^Stocks$/ }) });
  return { frame, scroller: page.locator('.desk-stocks-scroller') };
}

test('each tile shows its trading date at 1280', async ({ page }) => {
  await widgetUser(page, 'stk-date', 1280);
  const dates = page.locator('li.desk-tile .desk-tile-date');
  await expect(dates).toHaveCount(2);
  for (const d of await dates.all()) {
    await expect(d).toBeVisible();
    await expect(d).toHaveText(/^(\d{1,2} [A-Z][a-z]{2}|[A-Z][a-z]{2} \d{1,2})$/);
  }
});

test('at 1280 the Stocks frame spans the grid, tiles share one row, the scroller is no Tab stop while the tiles fit, and axe clean', async ({
  page,
}) => {
  const { frame, scroller } = await widgetUser(page, 'stk-w1280', 1280);
  await expect(page.locator('li.desk-tile')).toHaveCount(2);
  const grid = (await page.locator('.desk-widget-grid').boundingBox())!;
  const box = (await frame.boundingBox())!;
  expect(Math.abs(box.width - grid.width)).toBeLessThanOrEqual(2);
  const ys = await page
    .locator('li.desk-tile')
    .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().y)));
  expect(new Set(ys).size).toBe(1);
  await expect(scroller).not.toHaveAttribute('tabindex', /.*/);
  await expect(page.getByRole('region', { name: 'Stock closes' })).toHaveCount(0);
  await expect(scroller).toHaveCSS('overflow-x', 'auto');
  await axeCheck(page);
});

test('at 1280 the scroller becomes a labelled, focusable region once the tiles overflow', async ({
  page,
}) => {
  const { scroller } = await widgetUser(page, 'stk-ovf', 1280);
  await expect(page.locator('li.desk-tile')).toHaveCount(2);
  await page.addStyleTag({
    content: '.desk-tile { flex-basis: 40rem !important; max-inline-size: none !important; }',
  });
  await expect(scroller).toHaveAttribute('tabindex', '0');
  await expect(scroller).toHaveAttribute('role', 'region');
  // The scroll hint: at the start, only the far edge fades.
  await expect(scroller).toHaveClass(/\bis-clip-end\b/);
  await expect(scroller).not.toHaveClass(/\bis-clip-start\b/);
  await expect(page.getByRole('region', { name: 'Stock closes' })).toHaveCount(1);
  await axeCheck(page);
});

test('at 360 each tile is one full-width line', async ({ page }) => {
  const { frame, scroller } = await widgetUser(page, 'stk-w360', 360);
  await frame.getByTestId('widget-toggle').click(); // compact below 768: the body is hidden until expanded
  const tiles = page.locator('li.desk-tile');
  await expect(tiles).toHaveCount(2);
  await expect(page.locator('.desk-tile-date').first()).toBeVisible();
  const boxes = await tiles.evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { y: r.y, w: r.width };
    }),
  );
  const sw = (await scroller.boundingBox())!.width;
  expect(boxes[1]!.y).toBeGreaterThan(boxes[0]!.y);
  for (const b of boxes) expect(Math.abs(b.w - sw)).toBeLessThanOrEqual(1);
  expect(Math.abs(boxes[0]!.w - boxes[1]!.w)).toBeLessThanOrEqual(1);
});

async function undoUser(page: Page, tag: string) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signedIn(page, tag);
  await seedList(page, ['AAPL.US', 'VOD.LSE'], ['Apple', 'Vodafone']);
  const deletes: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'DELETE' && r.url().includes('/stocks/list')) deletes.push(r.url());
  });
  await page.goto('/stocks');
  await expect(panels(page)).toHaveCount(2);
  return deletes;
}
const listNames = async (page: Page) =>
  JSON.stringify((await (await page.request.get('/stocks/list')).json()).listings);

test('Undo on the tab brings the panel back and sends no DELETE', async ({ page }) => {
  const deletes = await undoUser(page, 'stk-undo');
  await page.getByRole('button', { name: 'Remove Apple Inc' }).click();
  await expect(page.getByText('Removed Apple Inc')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Apple Inc' })).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(panels(page).first().locator('h2.desk-stock-name')).toHaveText(/Apple Inc/);
  await page.waitForTimeout(7000); // past the 6 s toast
  expect(deletes).toHaveLength(0);
  expect(await listNames(page)).toContain('AAPL.US');
  expect(await listNames(page)).toContain('VOD.LSE');
});

test('an expired Remove toast sends the DELETE once', async ({ page }) => {
  const deletes = await undoUser(page, 'stk-expire');
  const sent = page.waitForRequest(
    (r) => r.method() === 'DELETE' && r.url().includes('/stocks/list'),
  );
  await page.getByRole('button', { name: 'Remove Apple Inc' }).click();
  await expect(page.getByText('Removed Apple Inc')).toBeVisible();
  await expect(page.getByText('Removed Apple Inc')).toBeHidden({ timeout: 10_000 });
  await sent;
  expect(deletes).toHaveLength(1);
  await expect.poll(() => listNames(page)).not.toContain('AAPL.US');
  expect(await listNames(page)).toContain('VOD.LSE');
});

test('Remove then Undo by keyboard: focus moves to Undo, no DELETE follows', async ({ page }) => {
  const deletes = await undoUser(page, 'stk-undo-kb');
  await page.getByRole('button', { name: 'Remove Apple Inc' }).focus();
  await page.keyboard.press('Enter');
  const undo = page.locator('[data-toast-undo]');
  await expect(undo).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panels(page)).toHaveCount(2);
  await page.waitForTimeout(7000);
  expect(deletes).toHaveLength(0);
  expect(await listNames(page)).toContain('AAPL.US');
});

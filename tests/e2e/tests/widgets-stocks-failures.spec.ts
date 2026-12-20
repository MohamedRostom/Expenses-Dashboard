import { expect, test, type Page } from '@playwright/test';
import { csrfHeaders, enableWidgetFlags, psql, signUpAndVerify } from '../fixtures/index.js';

// Not a real phrase, see tests/e2e/fixtures/index.ts's signUpAndVerify comment.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';
const MOCKS_URL = process.env['MOCKS_URL'] ?? 'http://localhost:4000';

/**
 * Spec 008 US3 (T032, ci): staleness and source failures (FR-013, FR-014, FR-015, SC-005).
 *
 * Shared state: the mock's fail/pause/delist are process-wide and the stored pause is a flag row, so
 * one serial file owns every mock control (the paused-picker test lives here too), and it runs alone
 * as the `ci-stocks-failures` project, after `ci` (playwright.config.ts, ci.yml). Only the
 * stock_listings row of VWRL.LSE is mutated, and both are restored in afterAll; AAPL.US
 * and VOD.LSE belong to the other stocks specs. The API has no clock override, so staleness is made
 * by ageing last_ok_at in the database.
 */
test.describe.configure({ mode: 'serial' });

const control = (path: string, body: unknown = {}) =>
  fetch(`${MOCKS_URL}/stocks/__control/stocks/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const clearStoredPause = () =>
  psql("update flags set value = null where key = 'widgets.stocks_paused_until'");
const clearFailureStreak = () =>
  psql("update widget_source_state set consecutive_failures = 0 where source = 'eodhd'");
const restoreListings = () =>
  psql("update stock_listings set last_ok_at = now(), gone_at = null where id = 'VWRL.LSE'");
/** Back to a clean source for the next test, whatever the last one did. */
const reset = async () => {
  await control('reset');
  clearStoredPause();
  clearFailureStreak();
};

test.beforeAll(() => {
  enableWidgetFlags();
  clearStoredPause();
  psql(
    "insert into flags (key, description, default_on) values ('widgets.stocks','widgets.stocks',true) on conflict (key) do update set default_on = true",
  );
});
test.afterAll(async () => {
  await reset();
  restoreListings();
});

const uniqueEmail = (tag: string) => `e2e-${tag}-${crypto.randomUUID()}@example.test`;

/** A signed-in user whose list holds `ids` on a desktop; opens the Stocks tab with every panel drawn. */
async function withList(page: Page, tag: string, ids: string[]) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signUpAndVerify(page, uniqueEmail(tag), PASSWORD);
  await expect(page).toHaveURL('/');
  // The API adds only a listing it tracks or has seen in a search, so search for each first.
  for (const id of ids) await page.request.get(`/stocks/search?q=${id.split('.')[0]}`);
  const res = await page.request.post('/stocks/list', {
    data: { ids },
    headers: await csrfHeaders(page),
  });
  expect(res.ok(), await res.text()).toBe(true);
  await page.goto('/stocks');
  await expect(page.locator('li.desk-stock-row--panel')).toHaveCount(ids.length);
}

/** The month view's Stocks widget over the same list: the frame's state, chip and banner live there. */
async function openMonthWidget(page: Page) {
  const res = await page.request.post('/widgets', {
    data: { kind: 'stocks' },
    headers: await csrfHeaders(page),
  });
  expect(res.ok(), await res.text()).toBe(true);
  await page.goto('/');
  await expect(frame(page)).toBeVisible();
}

const row = (page: Page, ticker: string) =>
  page.locator('.desk-stock-row').filter({ hasText: `${ticker} · ` });
// The tab's cause line; the full-list note shares the class, so match on role and the cause copy.
const cause = (page: Page) => page.locator('p.desk-stocks-note[role="status"]');
const frame = (page: Page) => page.getByTestId('widget-frame');
const banner = (page: Page) => page.locator('.desk-widget-banner');
const staleChip = (page: Page) => page.locator('.desk-widget-asof[data-stale]');

/** Three distinct uncached searches: the source's third consecutive failure marks it failing. */
async function searchOnce(page: Page, q: string) {
  await page.request.get(`/stocks/search?q=${encodeURIComponent(q)}`);
}

test('a freshly fetched listing is not stale on a weekend or holiday, though its close is months old (FR-013)', async ({
  page,
}) => {
  // The browser clock plays no part: staleness is server-side, from the last stored refresh.
  await page.clock.setFixedTime(new Date('2026-12-19T12:00:00Z')); // a Saturday
  await withList(page, 'stk-fresh', ['VWRL.LSE']);
  const r = row(page, 'VWRL');
  await expect(r.locator('.desk-stock-close')).toHaveText('£114.48');
  await expect(r.locator('.desk-stock-date')).toHaveText(/^(4 Sept?|Sep 4)$/);
  await expect(r.getByText(/prices may be out of date/)).toHaveCount(0);
  await expect(cause(page)).toHaveCount(0);
  await openMonthWidget(page);
  await expect(staleChip(page)).toHaveCount(0);
  await expect(banner(page)).toHaveCount(0);
  await expect(frame(page)).toHaveAttribute('data-state', 'ready');
});

test('a listing last fetched 31 h ago is stale and still shows the date its figures are from (FR-013)', async ({
  page,
}) => {
  await withList(page, 'stk-31h', ['VWRL.LSE']);
  try {
    psql(
      "update stock_listings set last_ok_at = now() - interval '31 hours' where id = 'VWRL.LSE'",
    );
    await page.reload();
    const r = row(page, 'VWRL');
    await expect(
      r.getByText(
        /prices may be out of date, last fetched (\d{1,2} [A-Z][a-z]{2,4}|[A-Z][a-z]{2,4} \d{1,2})/,
      ),
    ).toBeVisible();
    await expect(r.locator('.desk-stock-close')).toHaveText('£114.48');
    await expect(r.locator('.desk-stock-date')).toHaveText(/^(4 Sept?|Sep 4)$/);
    // The month widget carries the same state on its frame, with the trade date in its chip.
    await openMonthWidget(page);
    await expect(frame(page)).toHaveAttribute('data-state', 'stale');
    // The chip formats the trade date in the browser's locale (Sep 4 in en-US, 4 Sept in en-GB).
    await expect(staleChip(page)).toContainText(/Sep 4|4 Sept?/);
    await expect(staleChip(page)).toContainText('last reading');
  } finally {
    restoreListings();
  }
});

test('a failing source keeps the figures and says the source is unreachable (FR-014)', async ({
  page,
}) => {
  await withList(page, 'stk-fail', ['VWRL.LSE']);
  const close = await row(page, 'VWRL').locator('.desk-stock-close').textContent();
  try {
    await control('fail', { on: true });
    for (const q of ['fail-a', 'fail-b', 'fail-c']) await searchOnce(page, `${q}-${Date.now()}`);
    await page.reload();
    await expect(cause(page)).toHaveText('Data source unreachable. Showing the last reading.');
    await expect(row(page, 'VWRL').locator('.desk-stock-close')).toHaveText(close!);
  } finally {
    await reset();
  }
});

test('a paused source keeps the figures and says the limit was reached (FR-014)', async ({
  page,
}) => {
  await withList(page, 'stk-pause', ['VWRL.LSE']);
  const close = await row(page, 'VWRL').locator('.desk-stock-close').textContent();
  try {
    await control('pause', { ms: 60_000 });
    await searchOnce(page, `pause-store-${Date.now()}`); // the API stores the pause on the first refusal
    await page.reload();
    await expect(cause(page)).toHaveText('Data source limit reached. Showing the last reading.');
    await expect(row(page, 'VWRL').locator('.desk-stock-close')).toHaveText(close!);
  } finally {
    await reset();
  }
});

test('a listing the source no longer carries says so and keeps its last close; others are untouched (FR-015)', async ({
  page,
}) => {
  // The mock's `delist` -> gone_at path is proven in apps/api/test/widgets-stocks-refresh.test.ts;
  // there is no HTTP refresh trigger and the due-time is time-of-day dependent, so seed the state.
  await withList(page, 'stk-gone', ['VWRL.LSE', 'AAPL.US']);
  const gone = row(page, 'VWRL');
  const close = await gone.locator('.desk-stock-close').textContent();
  const date = await gone.locator('.desk-stock-date').textContent();
  // AAPL.US is only read here, never changed: the other stocks specs use it.
  const other = row(page, 'AAPL');
  const otherClose = await other.locator('.desk-stock-close').textContent();
  try {
    psql("update stock_listings set gone_at = now() where id = 'VWRL.LSE'");
    await page.reload();
    await expect(gone.getByText('no longer available')).toBeVisible();
    await expect(gone.locator('.desk-stock-close')).toHaveText(close!);
    await expect(gone.locator('.desk-stock-date')).toHaveText(date!);
    await expect(other.getByText('no longer available')).toHaveCount(0);
    await expect(other.locator('.desk-stock-close')).toHaveText(otherClose!);
  } finally {
    restoreListings();
  }
});

// Moved from widgets-stocks.spec.ts so one serial file owns every mock control.
test('a paused source shows the paused copy in the Add company picker', async ({ page }) => {
  await signUpAndVerify(page, uniqueEmail('stk-paused'), PASSWORD);
  await expect(page).toHaveURL('/');
  try {
    await control('pause', { ms: 60_000 });
    await page.goto('/stocks');
    await page.getByRole('button', { name: 'Add company' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add company' });
    // A query no other test runs: a cached search is served without asking the paused source.
    await dialog.getByLabel('Search for a stock').fill('pause-probe');
    await expect(dialog.getByText(/paused|unavailable/i)).toBeVisible({ timeout: 5000 });
  } finally {
    await reset();
  }
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { csrfHeaders, enableWidgetFlags, psql, signUpAndVerify } from '../fixtures/index.js';

// Not a real phrase, see tests/e2e/fixtures/index.ts's signUpAndVerify comment.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';

/**
 * Spec 008 US2 (T029, ci): periods, figures and the table view through the real stack with the
 * EODHD mock, which replays packages/connectors/src/stocks/fixtures. Every expected figure is
 * worked out here from the fixture's published closes in integer ten-thousandths, independently of
 * @desk/core, and compared to the cent (FR-005, FR-006, FR-007, SC-002, SC-006).
 */
test.beforeAll(() => {
  enableWidgetFlags();
  psql("update flags set value = null where key = 'widgets.stocks_paused_until'");
  psql(
    "insert into flags (key, description, default_on) values ('widgets.stocks','widgets.stocks',true) on conflict (key) do update set default_on = true",
  );
});

type Period = '1W' | '1M' | '6M' | '1Y';
// Calendar days back from the listing's latest close (spec 008 data-model "Derived figures").
const PERIOD_DAYS: Record<Period, number> = { '1W': 7, '1M': 30, '6M': 182, '1Y': 365 };

const LISTINGS = [
  { id: 'AAPL.US', ticker: 'AAPL', fixture: 'history-aapl', money: (a: string) => `$${a} USD` },
  { id: 'VOD.LSE', ticker: 'VOD', fixture: 'history-vod-lse', money: (a: string) => `${a}p` },
] as const;
type Listing = (typeof LISTINGS)[number];

function closes(fixture: string): [string, number][] {
  const url = new URL(
    `../../../packages/connectors/src/stocks/fixtures/${fixture}.json`,
    import.meta.url,
  );
  const body = JSON.parse(readFileSync(fileURLToPath(url), 'utf8')).response.body as {
    date: string;
    close: number;
  }[];
  return body
    .map((r): [string, number] => [r.date, Math.round(r.close * 10_000)])
    .sort((a, b) => a[0].localeCompare(b[0]));
}

function expected(l: Listing, period: Period) {
  const all = closes(l.fixture);
  const asOf = Date.parse(all.at(-1)![0]);
  const start = new Date(asOf - PERIOD_DAYS[period] * 86_400_000).toISOString().slice(0, 10);
  const slice = all.filter(([d]) => d >= start);
  const v = slice.map((c) => c[1]);
  // Every fixture close is above one unit, so the display is whole cents (pence).
  const price = (units: number) => l.money((Math.round(units / 100) / 100).toFixed(2));
  const diff = v.at(-1)! - v[0]!;
  const bp = Math.round((Math.abs(diff) * 10_000) / v[0]!);
  const sign = (n: number) => (n > 0 ? '+' : n < 0 ? '-' : '');
  const direction = diff > 0 ? 'up' : diff < 0 ? 'down' : 'unchanged';
  // Less history than the period: the period is labelled with the first close's date (spec edge case).
  const first = all[0]![0];
  return {
    since: first >= start ? first : null,
    table: slice.map(([d, u]) => [d, price(u)]),
    first: price(v[0]!),
    last: price(v.at(-1)!),
    high: price(Math.max(...v)),
    low: price(Math.min(...v)),
    change: `${direction} ${sign(diff)}${price(Math.abs(diff))} (${bp === 0 ? '' : sign(diff)}${(bp / 100).toFixed(2)} %)`,
  };
}

/** The short day the app shows ("Nov 26" or "26 Nov"), accepting either order like the other stocks specs. */
const dayRe = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  const f = (loc: string) =>
    new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
  return `(?:${f('en-US')}|${f('en-GB')})`;
};

const uniqueEmail = (tag: string) => `e2e-${tag}-${crypto.randomUUID()}@example.test`;
const row = (page: Page, l: Listing) =>
  page.locator('.desk-stock-row').filter({ hasText: `${l.ticker} · ` });
const chart = (r: Locator) => r.locator('svg.desk-price-line');

/** A signed-in user whose list holds both fixture listings at 1M, on the Stocks tab, on a desktop. */
async function withList(page: Page, tag: string) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signUpAndVerify(page, uniqueEmail(tag), PASSWORD);
  await expect(page).toHaveURL('/');
  // The API adds only a listing it tracks or has seen in a search, so search for each first.
  for (const l of LISTINGS) await page.request.get(`/stocks/search?q=${l.ticker}`);
  const res = await page.request.post('/stocks/list', {
    data: { ids: LISTINGS.map((l) => l.id) },
    headers: await csrfHeaders(page),
  });
  expect(res.ok(), await res.text()).toBe(true);
  await page.goto('/stocks');
  await expect(page.locator('li.desk-stock-row--panel [role="img"][aria-label]')).toHaveCount(2);
}

async function expectPeriod(page: Page, period: Period) {
  await expect(page.getByRole('radio', { name: period })).toBeChecked();
  for (const l of LISTINGS) {
    const e = expected(l, period);
    const r = row(page, l);
    // The text alternative names the period, first and last close, change in words, high and low.
    const label = chart(r);
    await expect(label).toHaveAttribute(
      'aria-label',
      new RegExp(`^${l.ticker} ${period}${e.since ? ` since ${dayRe(e.since)}` : ''}: `),
    );
    for (const part of [
      `first close ${e.first}`,
      `last close ${e.last}`,
      e.change,
      `high ${e.high}`,
      `low ${e.low}`,
    ]) {
      expect(await label.getAttribute('aria-label')).toContain(part);
    }
    // A panel's headline is the change over the chosen period; there is no daily pill.
    const headline = r.locator('.desk-stock-headline');
    // Short history: "since Nov 26" takes the place of the period label, so the line stays one line.
    await expect(headline.locator('.desk-stock-plabel')).toHaveText(
      e.since ? new RegExp(`^since ${dayRe(e.since)}$`) : period,
    );
    await expect(r.locator('.desk-stock-since')).toHaveCount(0);
    await expect(headline.locator('.desk-stock-period')).toHaveText(e.change);
    await expect(r.locator('.desk-stock-change')).toHaveCount(0);
    const dd = r.locator('.desk-stock-range dd');
    await expect(dd).toHaveCount(2);
    await expect(dd.nth(0)).toHaveText(e.high);
    await expect(dd.nth(1)).toHaveText(e.low);
    // The table lists exactly the plotted closes, oldest first, one per point of the line.
    const cells = await r
      .locator('tbody tr')
      .evaluateAll((trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent?.trim())));
    expect(cells, `${l.id} ${period} table`).toEqual(e.table);
    const d = (await chart(r).locator('path').getAttribute('d')) ?? '';
    expect(d.split(' ').length, `${l.id} ${period} points`).toBe(e.table.length);
  }
}

test('every period shows the change, high, low and table worked out from the fixture to the cent', async ({
  page,
}) => {
  await withList(page, 'stk-periods');
  for (const l of LISTINGS) await row(page, l).getByText(`Table of ${l.ticker} closes`).click();
  for (const period of ['1M', '1W', '6M', '1Y'] as const) {
    await page.getByRole('radio', { name: period }).check();
    await expectPeriod(page, period);
  }
});

test('1M → 6M redraws every chart and the choice survives a reload', async ({ page }) => {
  await withList(page, 'stk-reload');
  const before = await Promise.all(
    LISTINGS.map(async (l) => (await chart(row(page, l)).getAttribute('aria-label')) ?? ''),
  );
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && /\/stocks\/list$/.test(r.url()),
  );
  await page.getByRole('radio', { name: '6M' }).check();
  expect((await saved).ok()).toBe(true);
  for (const [i, l] of LISTINGS.entries()) {
    const label = chart(row(page, l));
    await expect(label).toHaveAttribute(
      'aria-label',
      new RegExp(`^${l.ticker} 6M( since (\\d{1,2} [A-Z][a-z]{2,4}|[A-Z][a-z]{2,4} \\d{1,2}))?: `),
    );
    expect(await label.getAttribute('aria-label')).not.toBe(before[i]);
  }
  // AAPL's 1M and 6M windows hold different closes, so its line itself is redrawn.
  expect(expected(LISTINGS[0], '1M').table.length).toBeLessThan(
    expected(LISTINGS[0], '6M').table.length,
  );

  await page.reload();
  await expectPeriod(page, '6M');
});

test('keyboard only: Tab to the period, arrows change it, Enter opens the table', async ({
  page,
}) => {
  await withList(page, 'stk-keys');
  const focused = (selector: string) =>
    page.evaluate((s) => document.activeElement?.matches(s) ?? false, selector);

  // Tab into the radio group lands on the checked radio.
  let reached = false;
  for (let i = 0; i < 100 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await focused('input[type="radio"][value="1M"]');
  }
  expect(reached, 'Tab reaches the period').toBe(true);

  await page.keyboard.press('ArrowRight');
  expect(await focused('input[type="radio"][value="6M"]')).toBe(true);
  await expectPeriod(page, '6M');

  // After the period: Add company, then the first panel's Remove (top right, before its table),
  // then that panel's table.
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveText('Add company');
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveAccessibleName('Remove Apple Inc');
  await page.keyboard.press('Tab');
  expect(await focused('summary')).toBe(true);
  const aapl = row(page, LISTINGS[0]);
  await expect(page.locator(':focus')).toHaveText('Table of AAPL closes');
  await page.keyboard.press('Enter');
  await expect(aapl.locator('details')).toHaveAttribute('open', '');
  await expect(aapl.locator('tbody tr').first()).toBeVisible();
});

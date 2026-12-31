import { randomInt } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  axeCheck,
  csrfHeaders,
  enableWidgetFlags,
  mockOpenMeteo,
  setTodayFlag,
  signUpAndVerify,
} from '../fixtures/index.js';

/**
 * Prayer times (ci, real API): added through the Add sheet, set up on its Settings tab, and the
 * Widgets tab. The times are worked out in the browser, so each test pins the browser's clock to a
 * winter morning; the server keeps real time.
 */
test.use({ timezoneId: 'Europe/London' });
test.beforeAll(() => enableWidgetFlags());

// Not a real phrase, see tests/e2e/fixtures/index.ts's signUpAndVerify comment.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';
/** After sunrise and before Dhuhr in Manchester. */
const MORNING = new Date('2027-01-15T10:00:00Z');

async function signedIn(page: Page, tag: string): Promise<void> {
  const email = `e2e-${tag}-${crypto.randomUUID()}@example.test`;
  await page.setViewportSize({ width: 1280, height: 800 });
  await signUpAndVerify(page, email, PASSWORD);
  await expect(page).toHaveURL('/');
  setTodayFlag(email, 'on');
  const res = await page.request.patch('/me', {
    data: { timeZone: 'Europe/London' },
    headers: await csrfHeaders(page),
  });
  expect(res.ok(), await res.text()).toBe(true);
  // Not setFixedTime: with Date.now() standing still Vue drops a click a parent has already seen.
  await page.clock.install({ time: MORNING });
}

/** A place no other test has, near Manchester, where every prayer time exists all year. */
async function newPlace() {
  const place = {
    name: `Zp${Array.from({ length: 8 }, () => String.fromCharCode(97 + randomInt(26))).join('')}`,
    admin1: 'Testshire',
    country: 'Testland',
    lat: +(53 + randomInt(100) / 100).toFixed(2),
    lon: +(-2.5 + randomInt(100) / 100).toFixed(2),
    timeZone: 'Europe/London',
  };
  await mockOpenMeteo().addPlace(place);
  return place;
}

async function create(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.post('/widgets', { data, headers: await csrfHeaders(page) });
  expect(res.status(), await res.text()).toBe(201);
}

async function savedSettings(page: Page): Promise<unknown> {
  const body = (await (await page.request.get('/widgets')).json()) as {
    widgets: { kind: string; settings: unknown }[];
  };
  return body.widgets.find((w) => w.kind === 'prayer_times')?.settings;
}

const frame = (page: Page, name: string) => page.getByRole('article', { name });
const tabPanel = (page: Page) => page.locator('#st-prayer');
const time = (page: Page, key: string) =>
  tabPanel(page).locator(`[data-prayer="${key}"] .desk-prayer-time`);
const noSidewaysScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);

async function pickPlace(scope: ReturnType<Page['locator']>, name: string): Promise<void> {
  await scope.getByLabel('Search for a place').fill(name);
  await scope.getByTestId('place-candidate').click();
}

test('added from the sheet: the next prayer, six rows, and one line on a phone', async ({
  page,
}) => {
  await signedIn(page, 'pt-add');
  const place = await newPlace();
  await page.goto('/today');

  await page.getByTestId('add-widget').click();
  const sheet = page.getByRole('dialog', { name: 'Add widget' });
  await sheet.locator('li[data-kind="prayer_times"]').getByRole('button', { name: 'Add' }).click();
  await pickPlace(sheet, place.name);
  await expect(sheet).toBeHidden();

  const widget = frame(page, 'Prayer times');
  await expect(widget.getByRole('listitem')).toHaveCount(6);
  await expect(widget.locator('li[aria-current="time"]')).toContainText('Dhuhr');
  await expect(widget).toContainText(/in \d+ h/);

  await page.setViewportSize({ width: 360, height: 800 });
  await expect(widget.locator('.desk-widget-summary')).toHaveText(
    /^Dhuhr \d\d:\d\d · in \d+ h( \d+ min)?$/,
  );
  await widget.getByTestId('widget-toggle').click();
  await expect(widget.getByRole('listitem')).toHaveCount(6);
  await noSidewaysScroll(page);
  await axeCheck(page, { include: '[data-testid="widget-strip"]' });
});

test('options changed on the tab are kept, and the widget shows the same times', async ({
  page,
}) => {
  await signedIn(page, 'pt-tab');
  await create(page, { kind: 'prayer_times', place: await newPlace() });
  await page.goto('/settings#sg-prayer');
  const fajr = time(page, 'fajr');
  await expect(fajr).toHaveText(/^\d\d:\d\d$/);
  const before = await fajr.textContent();

  await tabPanel(page)
    .getByRole('radio', { name: /^Moonsighting Committee/ })
    .check();
  // The Committee has its own rule for short nights.
  await expect(tabPanel(page).getByRole('group', { name: 'Short nights' })).toHaveCount(0);
  await tabPanel(page)
    .getByRole('radio', { name: /^Hanafi/ })
    .check();
  const later = tabPanel(page).getByRole('button', { name: 'Fajr: 1 minute later' });
  await later.click();
  await later.click();
  await later.click();
  await expect(tabPanel(page).locator('[data-prayer="fajr"]')).toContainText('+3 min');
  await expect
    .poll(() => savedSettings(page))
    .toMatchObject({ method: 'moonsighting_committee', asr: 'hanafi', offsets: { fajr: 3 } });

  await page.reload();
  await expect(tabPanel(page).getByRole('radio', { name: /^Moonsighting/ })).toBeChecked();
  await expect(tabPanel(page).getByRole('radio', { name: /^Hanafi/ })).toBeChecked();
  await expect(tabPanel(page).locator('[data-prayer="fajr"]')).toContainText('+3 min');
  await expect(fajr).toHaveText(/^\d\d:\d\d$/);
  await expect(fajr).not.toHaveText(before!);
  const shown = (await fajr.textContent())!;

  await page.goto('/today');
  await expect(
    frame(page, 'Prayer times').getByRole('listitem').filter({ hasText: 'Fajr' }),
  ).toContainText(shown);
});

test('without the widget the tab offers to add it', async ({ page }) => {
  await signedIn(page, 'pt-none');
  await page.goto('/settings#sg-prayer');
  await expect(tabPanel(page)).toContainText('Add the Prayer times widget to set it up.');
  await expect(tabPanel(page).getByLabel('Search for a place')).toBeVisible();
  await axeCheck(page, { include: '#st-prayer' });

  const place = await newPlace();
  await create(page, { kind: 'weather', place });
  await page.reload();
  await expect(tabPanel(page).getByLabel('Search for a place')).toHaveCount(0);
  await tabPanel(page)
    .getByRole('button', { name: `Add for ${place.name}` })
    .click();
  await expect(time(page, 'dhuhr')).toHaveText(/^\d\d:\d\d$/);
  await expect(tabPanel(page)).toContainText(`Current place: ${place.name}`);
});

test('the Widgets tab: change a place, and go to the Prayer times tab', async ({ page }) => {
  await signedIn(page, 'pt-widgets');
  const first = await newPlace();
  const second = await newPlace();
  await create(page, { kind: 'weather', place: first });
  await create(page, { kind: 'prayer_times' });
  await page.goto('/settings#sg-widgets');
  const panel = page.locator('#st-widgets');

  await panel.getByRole('button', { name: `Change Weather, ${first.name}` }).click();
  const sheet = page.getByRole('dialog', { name: 'Widget settings' });
  await pickPlace(sheet, second.name);
  const change = panel.getByRole('button', { name: `Change Weather, ${second.name}` });
  await expect(change).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(change).toBeFocused();
  await expect(panel.getByTestId('widget-row').filter({ hasText: 'Weather' })).toContainText(
    second.name,
  );

  await panel.getByRole('link', { name: 'Prayer times tab for Prayer times' }).click();
  await expect(page).toHaveURL(/\/settings#sg-prayer$/);
  await expect(page.getByRole('tab', { name: 'Prayer times' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(time(page, 'fajr')).toBeVisible();
});

test('the widget and both tabs pass axe with no sideways scroll at 360 and 1280', async ({
  page,
}) => {
  await signedIn(page, 'pt-axe');
  await create(page, { kind: 'prayer_times', place: await newPlace() });
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/today');
    const widget = frame(page, 'Prayer times');
    if (width === 360) await widget.getByTestId('widget-toggle').click();
    await expect(widget.getByRole('listitem')).toHaveCount(6);
    await noSidewaysScroll(page);
    await axeCheck(page, { include: '[data-testid="widget-strip"]' });

    await page.goto('/settings#sg-widgets');
    await expect(page.locator('#st-widgets').getByTestId('widget-row')).toHaveCount(1);
    await noSidewaysScroll(page);
    await axeCheck(page, { include: '#sg-widgets' });

    await page.goto('/settings#sg-prayer');
    await expect(time(page, 'isha')).toHaveText(/^\d\d:\d\d$/);
    await noSidewaysScroll(page);
    await axeCheck(page, { include: '#sg-prayer' });
  }
});

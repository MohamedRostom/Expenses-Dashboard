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

// Not a real phrase, see tests/e2e/fixtures/index.ts's signUpAndVerify comment.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';

/**
 * Rain and UV, Countdown and World clock (ci, real API): added through the Add sheet, edited in
 * their settings, starred to Month, and correct across midnight from the list the browser holds.
 */
test.use({ timezoneId: 'Europe/London' });
test.beforeAll(() => enableWidgetFlags());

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
}

/** A place no other test has, so no weather reading is shared. */
async function newPlace() {
  const place = {
    name: `Zq${Array.from({ length: 8 }, () => String.fromCharCode(97 + randomInt(26))).join('')}`,
    admin1: 'Testshire',
    country: 'Testland',
    lat: +(10 + randomInt(7000) / 100).toFixed(2),
    lon: +(-170 + randomInt(34000) / 100).toFixed(2),
    timeZone: 'Asia/Tokyo',
  };
  await mockOpenMeteo().addPlace(place);
  return place;
}

async function create(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.post('/widgets', { data, headers: await csrfHeaders(page) });
  expect(res.status(), await res.text()).toBe(201);
}

const frame = (page: Page, name: string) => page.getByRole('article', { name });
const addSheet = (page: Page) => page.getByRole('dialog', { name: 'Add widget' });
const settings = (page: Page) => page.getByRole('dialog', { name: 'Widget settings' });

async function choose(page: Page, kind: string): Promise<void> {
  await page.getByTestId('add-widget').click();
  await addSheet(page)
    .locator(`li[data-kind="${kind}"]`)
    .getByRole('button', { name: 'Add' })
    .click();
}

async function openSettings(page: Page, name: string): Promise<void> {
  await frame(page, name).getByLabel(`${name} menu`).click();
  await frame(page, name).getByRole('button', { name: 'Settings' }).click();
  await expect(settings(page)).toBeVisible();
}

async function closeDialog(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test('add each kind through the sheet, edit it, star it to Month and reload', async ({ page }) => {
  await signedIn(page, 'nk-add');
  const place = await newPlace();
  await page.goto('/today');

  await choose(page, 'rain_uv');
  await addSheet(page).getByLabel('Search for a place').fill(place.name);
  await addSheet(page).getByTestId('place-candidate').click();
  await expect(addSheet(page)).toBeHidden();
  await expect(frame(page, 'Rain and UV')).toContainText('70% chance of rain');
  await expect(frame(page, 'Rain and UV')).toContainText('UV 2 · Low');
  await expect(page.locator('.desk-widget-attribution')).toContainText('Open-Meteo');

  await choose(page, 'countdown');
  await axeCheck(page, { include: '[role="dialog"]' });
  await addSheet(page).getByLabel('Name').fill('Lisbon trip');
  await addSheet(page).getByLabel('Date').fill('2150-02-14');
  await addSheet(page).getByRole('button', { name: 'Add widget' }).click();
  await expect(frame(page, 'Countdown')).toContainText('Lisbon trip');

  await choose(page, 'world_clock');
  await expect(addSheet(page).getByTestId('use-location')).toHaveCount(0);
  await addSheet(page).getByLabel('Search for a place').fill(place.name);
  await addSheet(page).getByTestId('place-candidate').click();
  await expect(frame(page, 'World clock')).toContainText(place.name);
  await expect(frame(page, 'World clock')).toContainText('+');

  await openSettings(page, 'Countdown');
  await settings(page).getByLabel('Name').fill('Birthday');
  await settings(page).getByLabel('Date').fill('2150-03-01');
  await settings(page).getByRole('button', { name: 'Add date' }).click();
  await expect(settings(page).getByRole('button', { name: 'Remove Birthday' })).toBeVisible();
  await expect(settings(page).getByLabel('Name')).toBeFocused();
  await axeCheck(page, { include: '[role="dialog"]' });
  await settings(page).getByRole('button', { name: 'Remove Lisbon trip' }).click();
  await expect(settings(page).getByRole('button', { name: 'Remove Birthday' })).toBeDisabled();
  await expect(settings(page).getByRole('heading', { name: '1 of 6 dates' })).toBeFocused();
  // The heading is not in the tab order: Shift+Tab from it stays in the dialog.
  await page.keyboard.press('Shift+Tab');
  await expect(settings(page).getByRole('button', { name: 'Add date' })).toBeFocused();
  await closeDialog(page);

  const second = await newPlace();
  await openSettings(page, 'World clock');
  await settings(page).getByLabel('Search for a place').fill(second.name);
  await settings(page).getByTestId('place-candidate').click();
  await expect(settings(page).getByRole('button', { name: `Remove ${second.name}` })).toBeVisible();
  await axeCheck(page, { include: '[role="dialog"]' });
  await closeDialog(page);

  await openSettings(page, 'Rain and UV');
  await expect(settings(page)).toContainText(`Current place: ${place.name}`);
  await closeDialog(page);

  const names = ['Rain and UV', 'Countdown', 'World clock'];
  for (const name of names) {
    await frame(page, name).getByRole('button', { name: 'Show on Month' }).click();
    await expect(page.getByTestId('widget-live')).toHaveText(`${name} shown on Month`);
  }
  await axeCheck(page, { include: '[data-testid="widget-strip"]' });
  await page.goto('/');
  await page.reload();
  await expect.poll(() => page.getByTestId('widget-title').allTextContents()).toEqual(names);
  await expect(frame(page, 'Countdown')).toContainText('Birthday');
  await expect(frame(page, 'Countdown')).not.toContainText('Lisbon trip');
  await expect(frame(page, 'World clock')).toContainText(second.name);
});

test('a passed date leaves the tile and stays in settings', async ({ page }) => {
  await signedIn(page, 'nk-past');
  await create(page, {
    kind: 'countdown',
    settings: { dates: [{ name: 'Old holiday', date: '2020-06-01' }] },
  });
  await page.goto('/today');
  await expect(frame(page, 'Countdown')).toContainText('No dates coming up');
  await expect(frame(page, 'Countdown')).not.toContainText('Old holiday');
  await frame(page, 'Countdown').getByRole('button', { name: 'Add a date' }).click();
  await expect(settings(page)).toContainText('Old holiday');
  await expect(settings(page)).toContainText('Passed');
  // "Add a date" has gone by the time the sheet closes: focus goes to the widget.
  await settings(page).getByLabel('Name').fill('New holiday');
  await settings(page).getByLabel('Date').fill('2150-06-01');
  await settings(page).getByRole('button', { name: 'Add date' }).click();
  await expect(settings(page).getByRole('button', { name: 'Remove New holiday' })).toBeVisible();
  await closeDialog(page);
  await expect(frame(page, 'Countdown').getByLabel('Countdown menu')).toBeFocused();
});

test('the clock and countdown cross midnight from the list the browser has', async ({ page }) => {
  await signedIn(page, 'nk-midnight');
  await create(page, {
    kind: 'countdown',
    settings: { dates: [{ name: 'Launch', date: '2150-01-02' }] },
  });
  await create(page, {
    kind: 'world_clock',
    settings: {
      cities: [
        { name: 'Tokyo', timeZone: 'Asia/Tokyo' },
        { name: 'New York', timeZone: 'America/New_York' },
      ],
    },
  });
  await page.clock.install({ time: new Date('2150-01-01T23:59:00Z') });
  await page.goto('/today');
  const clock = frame(page, 'World clock');
  const countdown = frame(page, 'Countdown');
  await expect(countdown).toContainText('Tomorrow');
  await expect(clock).toContainText(/0?8:59/);
  await expect(clock).toContainText('+9 h, tomorrow');
  await page.clock.fastForward('01:00');
  await expect(countdown).toContainText('Today');
  await expect(clock).toContainText(/0?9:00/);
  await expect(clock).toContainText('+9 h');
  await expect(clock).not.toContainText('tomorrow');
  await expect(clock).toContainText('yesterday'); // New York is still on 1 January
});

test('360 wide: full tiles and sheets without sideways scroll', async ({ page }) => {
  await signedIn(page, 'nk-360');
  const long = 'Averyveryveryveryveryverylongnamehere';
  await create(page, { kind: 'rain_uv', place: await newPlace() });
  await create(page, {
    kind: 'countdown',
    settings: {
      dates: [1, 2, 3, 4, 5, 6].map((n) => ({ name: `${long}${n}`, date: '2150-01-02' })),
    },
  });
  await create(page, {
    kind: 'world_clock',
    settings: { cities: [{ name: long.repeat(2), timeZone: 'America/Argentina/Buenos_Aires' }] },
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/today');
  const noSidewaysScroll = () =>
    expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
  for (const name of ['Rain and UV', 'Countdown', 'World clock']) {
    await frame(page, name).getByTestId('widget-toggle').click();
  }
  await noSidewaysScroll();
  // The three coming days line up in columns.
  const columns = await frame(page, 'Rain and UV')
    .locator('.desk-rain-days li')
    .evaluateAll((rows) =>
      rows.map((row) =>
        [...row.children].map((c) => Math.round(c.getBoundingClientRect().left)).join(),
      ),
    );
  expect(columns).toHaveLength(3);
  expect(new Set(columns).size).toBe(1);
  await axeCheck(page, { include: '[data-testid="widget-strip"]' });
  for (const name of ['Countdown', 'World clock']) {
    await openSettings(page, name);
    await noSidewaysScroll();
    const fits = await settings(page).evaluate((el) =>
      [el, ...el.querySelectorAll('*')].every(
        (n) => n.scrollWidth <= n.clientWidth + 1 || !n.clientWidth,
      ),
    );
    expect(fits).toBe(true);
    await closeDialog(page);
  }
});

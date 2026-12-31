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
import { mockEveryWidget } from '../fixtures/widgets-all.js';
import { setUserFlag } from '../fixtures/event-horizon.js';

// Not a real phrase, see tests/e2e/fixtures/index.ts's signUpAndVerify comment.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';

/**
 * Rain and UV, Countdown, World clock, Air quality and Top headlines (ci, real API): added through
 * the Add sheet, edited in their settings, starred to Month, and (the clock and countdown) correct
 * across midnight from the list the browser holds. Also Today with no provider behind its panels.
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
  await expect(frame(page, 'Rain and UV')).toContainText('2 Low UV');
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
  // Today and the three coming days stand in columns: level, and evenly spaced.
  const columns = await frame(page, 'Rain and UV')
    .locator('.desk-rain-days li')
    .evaluateAll((items) => items.map((li) => li.getBoundingClientRect()));
  expect(columns).toHaveLength(4);
  expect(new Set(columns.map((c) => Math.round(c.top))).size).toBe(1);
  const gaps = columns.slice(1).map((c, i) => c.left - columns[i]!.left);
  expect(gaps[0]).toBeGreaterThan(0);
  expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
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

test('no widget overflows its frame', async ({ page }) => {
  await signedIn(page, 'nk-overflow');
  const long = [1, 2, 3, 4, 5, 6].map((n) => `${'W'.repeat(79)}${n}`);
  const ids = await mockEveryWidget(page, { cities: long, dates: long });
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/today');
    await expect(page.getByTestId('widget-frame')).toHaveCount(ids.length);
    if (width === 360) {
      for (const toggle of await page.getByTestId('widget-toggle').all()) await toggle.click();
    }
    const bodies = page.locator('.desk-widget-body');
    await expect(bodies).toHaveCount(ids.length);
    await expect(bodies.getByText('Savers move cash')).toBeVisible();
    // Text hidden for screen readers is clipped on purpose.
    const wide = await bodies.evaluateAll((els) =>
      els.flatMap((body) =>
        [body, ...body.querySelectorAll('*')]
          .filter((n) => !n.matches('.desk-sr-only, .desk-currency-since'))
          .filter((n) => n.scrollWidth > n.clientWidth + 1)
          .map((n) => {
            const widget = body.closest('[data-widget-id]')!.getAttribute('data-widget-id');
            return `${widget} ${n.tagName}.${n.getAttribute('class')} ${n.scrollWidth}/${n.clientWidth}`;
          }),
      ),
    );
    expect(wide, `${width} wide`).toEqual([]);
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await axeCheck(page, { include: '[data-testid="widget-strip"]' });
    }
  }
});

test('air quality and top headlines: added, starred to Month, one line each on a phone', async ({
  page,
}) => {
  await signedIn(page, 'nk-air');
  const place = await newPlace();
  await page.goto('/today');

  await choose(page, 'air_quality');
  await addSheet(page).getByLabel('Search for a place').fill(place.name);
  await addSheet(page).getByTestId('place-candidate').click();
  const air = frame(page, 'Air quality');
  await expect(air).toContainText('25 Fair European AQI');
  await expect(air).toContainText('PM2.5 3.3 µg/m³');
  await expect(page.locator('.desk-widget-attribution')).toContainText(
    'Air quality by CAMS ENSEMBLE data provider, via Open-Meteo.com',
  );

  await choose(page, 'headlines');
  const headlines = frame(page, 'Top headlines');
  const links = headlines.getByRole('listitem').getByRole('link');
  // The default topics hold more than five stories between them.
  await expect(links).toHaveCount(5, { timeout: 20_000 });
  await expect(links.first()).toHaveAccessibleName(/\(opens in a new tab\)$/);
  await expect(links.first()).toHaveAttribute('target', '_blank');
  await expect(links.first()).toHaveAttribute('href', /^https:\/\/www\.theguardian\.com\//);
  // The credit stays in view beside the stories, scrolled or not (the Guardian's terms).
  const credit = headlines.getByRole('img', { name: 'Powered by The Guardian' });
  await expect(credit).toBeInViewport({ ratio: 1 });
  await links.last().scrollIntoViewIfNeeded();
  await expect(credit).toBeInViewport({ ratio: 1 });

  for (const name of ['Air quality', 'Top headlines']) {
    await frame(page, name).getByRole('button', { name: 'Show on Month' }).click();
    await expect(page.getByTestId('widget-live')).toHaveText(`${name} shown on Month`);
  }
  await axeCheck(page, { include: '[data-testid="widget-strip"]' });
  await page.goto('/');
  await expect
    .poll(() => page.getByTestId('widget-title').allTextContents())
    .toEqual(['Air quality', 'Top headlines']);
  await expect(links).toHaveCount(5);

  let asked = 0;
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/news/stories') asked += 1;
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.reload();
  await expect(air.locator('.desk-widget-summary')).toHaveText('AQI 25 Fair');
  await expect(headlines.locator('.desk-widget-summary')).toHaveText('The newest from your topics');
  await expect(headlines.getByRole('link')).toHaveCount(0);
  expect(asked).toBe(0);
  await headlines.getByTestId('widget-toggle').click();
  await expect(links).toHaveCount(5);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  await axeCheck(page, { include: '[data-testid="widget-strip"]' });
  // The stories are nowhere the browser keeps things.
  const headline = (await links.first().textContent())!.replace('(opens in a new tab)', '').trim();
  const kept = await page.evaluate(async () => {
    const out = [JSON.stringify({ ...localStorage })];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) out.push(await (await cache.match(req))!.text());
    }
    return out.join('');
  });
  expect(kept).not.toContain(headline);

  await openSettings(page, 'Top headlines');
  await settings(page).getByRole('link', { name: 'Choose news topics' }).click();
  await expect(page).toHaveURL(/\/settings#st-news$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#st-news')).toBeVisible();
});

test('Today with every provider off is the widgets alone', async ({ page }) => {
  await signedIn(page, 'nk-noprov');
  const email = (await (await page.request.get('/me')).json()).user.email as string;
  for (const p of ['google_calendar', 'google_mail', 'microsoft', 'standards']) {
    setUserFlag(email, `panels.${p}`, 'off');
  }
  const asked: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/panels/')) asked.push(r.url());
  });
  await page.goto('/today');
  await expect(page.getByTestId('add-widget')).toBeVisible();
  await expect(page.getByTestId('widget-strip')).toContainText('No widgets yet.');
  await expect(page.locator('[data-panel]')).toHaveCount(0);
  expect(asked).toEqual([]);
  await axeCheck(page);

  await page.goto('/settings#sg-data');
  await expect(page.getByTestId('data-tools')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Mail and calendar accounts' })).toHaveCount(0);
});

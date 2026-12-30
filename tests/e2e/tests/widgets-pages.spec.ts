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
 * One collection of widgets on two pages (ci, real API): Today shows all of them, Month the starred
 * ones, at most eight, each page in its own order.
 */
test.beforeAll(() => enableWidgetFlags());

async function signedIn(page: Page, tag: string): Promise<string> {
  const email = `e2e-${tag}-${crypto.randomUUID()}@example.test`;
  await page.setViewportSize({ width: 1280, height: 800 });
  await signUpAndVerify(page, email, PASSWORD);
  await expect(page).toHaveURL('/');
  setTodayFlag(email, 'on');
  return email;
}

async function create(page: Page, data: Record<string, unknown>): Promise<string> {
  const res = await page.request.post('/widgets', { data, headers: await csrfHeaders(page) });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { widget: { id: string } }).widget.id;
}

/** A place no other test has, so no weather reading is shared. */
async function newPlace() {
  const place = {
    name: `Zq${Array.from({ length: 8 }, () => String.fromCharCode(97 + randomInt(26))).join('')}`,
    admin1: 'Testshire',
    country: 'Testland',
    lat: +(10 + randomInt(7000) / 100).toFixed(2),
    lon: +(-170 + randomInt(34000) / 100).toFixed(2),
    timeZone: 'Europe/London',
  };
  await mockOpenMeteo().addPlace(place);
  return place;
}

const frame = (page: Page, name: string) => page.getByRole('article', { name });
const star = (page: Page, name: string) =>
  frame(page, name).getByRole('button', { name: 'Show on Month' });
const titles = (page: Page) => page.getByTestId('widget-title').allTextContents();
/** A page's titles, once its list has arrived. */
const expectTitles = (page: Page, expected: string[]) =>
  expect.poll(() => titles(page)).toEqual(expected);

async function removeFromMonth(page: Page, name: string): Promise<void> {
  await frame(page, name).getByLabel(`${name} menu`).click();
  await frame(page, name).getByRole('button', { name: 'Remove' }).click();
  await expect(frame(page, name)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0); // nothing is deleted, so nothing is asked
}

test('add on Today, star it, see it on Month', async ({ page }) => {
  await signedIn(page, 'pages-star');
  await page.goto('/today');
  await page.getByTestId('add-widget').click();
  const sheet = page.getByRole('dialog', { name: 'Add widget' });
  await sheet
    .getByRole('listitem')
    .filter({ hasText: 'Spend pace' })
    .getByRole('button', { name: 'Add' })
    .click();
  await expect(sheet).toBeHidden();
  await expect(star(page, 'Spend pace')).toHaveAttribute('aria-pressed', 'false');

  // Month's own answer, so "nothing there" is not the empty first render.
  const month = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/widgets' && url.searchParams.get('page') === 'month';
  });
  await page.goto('/');
  expect(((await (await month).json()) as { widgets: unknown[] }).widgets).toEqual([]);
  await expect(page.getByTestId('add-widget')).toContainText('0 of 8');
  await expect(frame(page, 'Spend pace')).toHaveCount(0);

  await page.goto('/today');
  await star(page, 'Spend pace').click();
  await expect(page.getByTestId('widget-live')).toHaveText('Spend pace shown on Month');
  await expect(star(page, 'Spend pace')).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/');
  await expect(frame(page, 'Spend pace')).toBeVisible();
  await expect(page.getByTestId('add-widget')).toContainText('1 of 8');
  await expect(page.getByTestId('widget-star')).toHaveCount(0); // Month has no star control
});

test('remove from Month, still on Today; Undo returns it to its place', async ({ page }) => {
  await signedIn(page, 'pages-undo');
  await create(page, { kind: 'spend_pace' });
  await create(page, { kind: 'fixed_costs' });
  await create(page, { kind: 'currency', settings: { currencies: ['EUR'] } });
  const all = ['Spend pace', 'Fixed costs', 'Currency'];
  await page.goto('/');
  await expectTitles(page, all);

  await removeFromMonth(page, 'Fixed costs');
  await expect(page.getByText('Removed from Month. It is still on Today.')).toBeVisible();
  await page.locator('[data-toast-undo]').click();
  await expectTitles(page, all);
  await expect(page.getByTestId('widget-live')).toHaveText('Fixed costs shown on Month');
  await page.reload();
  await expectTitles(page, all); // the place was saved, not only drawn

  await removeFromMonth(page, 'Fixed costs');
  // the toast follows the saved change; leaving earlier could abort it
  await expect(page.getByText('Removed from Month. It is still on Today.')).toBeVisible();
  await expectTitles(page, ['Spend pace', 'Currency']);
  await page.goto('/today');
  await expectTitles(page, all);
  await expect(star(page, 'Fixed costs')).toHaveAttribute('aria-pressed', 'false');
});

test('the ninth star says Month is full', async ({ page }) => {
  await signedIn(page, 'pages-full');
  const first = await create(page, { kind: 'weather', place: await newPlace() });
  for (let i = 1; i < 8; i++) await create(page, { kind: 'weather', duplicateOf: first });
  await create(page, { kind: 'spend_pace', starred: false });

  await page.goto('/today');
  await expect(page.getByTestId('widget-frame')).toHaveCount(9);
  await star(page, 'Spend pace').click();
  await expect(page.getByText('Month is full (8 of 8). Unstar one first.')).toBeVisible();
  await expect(star(page, 'Spend pace')).toHaveAttribute('aria-pressed', 'false');

  await page.goto('/');
  await expect(page.getByTestId('widget-frame')).toHaveCount(8);
  await expect(page.getByTestId('add-widget')).toBeDisabled();
  await expect(page.getByTestId('add-widget')).toContainText('8 of 8');
});

test('Today off: an unstarred Sunrise comes back from the Add sheet', async ({ page }) => {
  const email = await signedIn(page, 'pages-off');
  const place = await newPlace();
  await create(page, { kind: 'sunrise', place, starred: false });
  setTodayFlag(email, 'off');

  await page.goto('/today');
  await expect(page).toHaveURL('/');
  await expect(page.getByTestId('add-widget')).toContainText('0 of 8');
  await page.getByTestId('add-widget').click();
  const sheet = page.getByRole('dialog', { name: 'Add widget' });
  await sheet
    .getByRole('button', { name: `Show on Month: Sunrise and sunset, ${place.name}` })
    .click();
  await expect(sheet).toBeHidden();
  await expect(frame(page, 'Sunrise and sunset')).toBeVisible();
  await expect(page.getByTestId('widget-star')).toHaveCount(0);
  await page.reload();
  await expect(frame(page, 'Sunrise and sunset')).toBeVisible();
});

test('keyboard only: star, unstar and reorder on Today; axe finds nothing on both pages', async ({
  page,
}) => {
  await signedIn(page, 'pages-keys');
  await create(page, { kind: 'spend_pace', starred: false });
  await create(page, { kind: 'fixed_costs', starred: false });
  await page.goto('/today');

  const press = async (name: string, pressed: 'true' | 'false') => {
    await star(page, name).focus();
    await page.keyboard.press('Space');
    await expect(star(page, name)).toHaveAttribute('aria-pressed', pressed);
    await expect(page.getByTestId('widget-live')).toHaveText(
      `${name} ${pressed === 'true' ? 'shown on' : 'removed from'} Month`,
    );
    await expect(star(page, name)).toBeFocused();
  };
  await press('Spend pace', 'true');
  await press('Spend pace', 'false');
  await press('Spend pace', 'true');
  await press('Fixed costs', 'true');

  await frame(page, 'Spend pace').getByLabel('Spend pace menu').focus();
  await page.keyboard.press('Enter');
  await frame(page, 'Spend pace').getByRole('button', { name: 'Move down' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('widget-live')).toHaveText('Spend pace moved to position 2 of 2');
  await expectTitles(page, ['Fixed costs', 'Spend pace']);
  await page.reload();
  await expectTitles(page, ['Fixed costs', 'Spend pace']);
  await axeCheck(page);

  await page.goto('/');
  await expectTitles(page, ['Spend pace', 'Fixed costs']); // Month keeps its own order
  await axeCheck(page);
});

test('at 360 wide: the star is at least 44 by 44 and the page has no sideways scroll', async ({
  page,
}) => {
  await signedIn(page, 'pages-phone');
  await create(page, { kind: 'spend_pace' });
  await create(page, { kind: 'fixed_costs', starred: false });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/today');

  const stars = page.getByTestId('widget-star');
  await expect(stars).toHaveCount(2);
  for (const button of await stars.all()) {
    const box = (await button.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(
    true,
  );
});

test("at 360 wide: the last widget's whole menu can be reached above the bottom bar", async ({
  page,
}) => {
  await signedIn(page, 'pages-menu');
  await create(page, { kind: 'spend_pace' });
  await create(page, { kind: 'fixed_costs' });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/today');

  await frame(page, 'Fixed costs').getByLabel('Fixed costs menu').click();
  const last = frame(page, 'Fixed costs').getByRole('button', { name: 'Remove' });
  await expect(last).toBeVisible();
  await page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)');
  const item = (await last.boundingBox())!;
  const bar = (await page.getByRole('navigation').last().boundingBox())!;
  expect(item.y + item.height).toBeLessThanOrEqual(bar.y);
  await last.click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

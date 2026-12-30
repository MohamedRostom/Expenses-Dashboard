import { expect, test, type Page, type Route } from '@playwright/test';
import { setTodayFlag, signUpAndVerify, WIDGETS_URL, widgetsBody } from '../fixtures/index.js';

// Not a real phrase, see tests/e2e/fixtures/index.ts's signUpAndVerify comment.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';

const uniqueEmail = (tag: string) =>
  `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;

/**
 * T063 (ci, slice E): the widget strip on the Today view. The widgets API is route-mocked with a
 * small stateful list (GET /widgets?page=, PUT /widgets/order) so the strip is deterministic and
 * independent of the widgets.* flags; the real routes are covered by apps/api tests. panels.today is set per user
 * with the flags CLI, as connections.spec.ts does.
 */

const TYPES = {
  types: [
    {
      kind: 'spend_pace',
      name: 'Spend pace',
      description: 'How this month is going against your budget.',
      enabled: true,
      needsPlace: false,
      settingsSchema: {},
    },
  ],
};

const pace = (id: string, position: number, spentMinor: number) => ({
  id,
  kind: 'spend_pace',
  position,
  starred: true,
  settings: {},
  state: 'ready',
  asOf: new Date().toISOString(),
  figures: {
    spentMinor,
    budgetMinor: null,
    pct: null,
    daysLeft: 20,
    dailyToBudgetMinor: null,
    overBudget: false,
  },
});

/** Mocks the widgets API with one in-memory list per page; PUT /widgets/order reorders that page. */
async function mockWidgets(page: Page): Promise<void> {
  const initial = [pace('w1', 0, 1200), pace('w2', 1, 3400)];
  const order = { month: initial, today: initial };
  const body = (url: string, name: 'month' | 'today') => widgetsBody(url, order[name]);
  await page.route('**/widgets/types', (route) => route.fulfill({ json: TYPES }));
  await page.route('**/widgets/order', async (route: Route) => {
    const { ids, page: name = 'today' } = route.request().postDataJSON() as {
      ids: string[];
      page?: 'month' | 'today';
    };
    order[name] = ids.map((id, position) => ({ ...initial.find((w) => w.id === id)!, position }));
    await route.fulfill({ json: body(`http://mock/widgets?page=${name}`, name) });
  });
  await page.route(WIDGETS_URL, (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const url = route.request().url();
    const name = new URL(url).searchParams.get('page') === 'month' ? 'month' : 'today';
    return route.fulfill({ json: body(url, name) });
  });
}

/** The figure text of each widget in strip order. */
const order = (page: Page) => page.getByTestId('widget-strip').locator('article').allInnerTexts();

test('with panels.today on, /today and / show the starred widgets, and a reorder on /today leaves / alone', async ({
  page,
}) => {
  const email = uniqueEmail('widgets-today');
  await mockWidgets(page);
  await signUpAndVerify(page, email, PASSWORD);
  setTodayFlag(email, 'on');

  await page.goto('/today');
  const strip = page.getByTestId('widget-strip');
  await expect(strip.locator('article')).toHaveCount(2);
  const todayOrder = await order(page);
  expect(todayOrder[0]).toContain('12.00');
  expect(todayOrder[1]).toContain('34.00');

  // Strip sits after the calendar and inbox panels.
  const panels = page.locator('.panels');
  const panelsBox = (await panels.boundingBox())!;
  const stripBox = (await strip.boundingBox())!;
  expect(stripBox.y).toBeGreaterThanOrEqual(panelsBox.y + panelsBox.height - 1);

  await page.goto('/');
  await expect(strip.locator('article')).toHaveCount(2);
  const monthOrder = await order(page);
  expect(monthOrder[0]).toContain('12.00');
  expect(monthOrder[1]).toContain('34.00');

  // Reorder on /today (move the first widget down): it is saved there and / keeps its own order.
  await page.goto('/today');
  await expect(strip.locator('article')).toHaveCount(2);
  await strip.getByLabel('Spend pace menu').first().click();
  await strip.getByRole('button', { name: 'Move down' }).first().click();
  await expect(strip.locator('article').first()).toContainText('34.00');

  await page.reload();
  await expect(strip.locator('article')).toHaveCount(2);
  const reordered = await order(page);
  expect(reordered[0]).toContain('34.00');
  expect(reordered[1]).toContain('12.00');

  await page.goto('/');
  await expect(strip.locator('article')).toHaveCount(2);
  const month = await order(page);
  expect(month[0]).toContain('12.00');
  expect(month[1]).toContain('34.00');
});

test('a failing /panels/today leaves the strip rendering figures while the panels show their own error', async ({
  page,
}) => {
  await mockWidgets(page);
  await page.route('**/panels/today', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 500, json: { error: { code: 'server_error' } } })
      : route.fallback(),
  );
  const email = uniqueEmail('widgets-today-500');
  await signUpAndVerify(page, email, PASSWORD);
  setTodayFlag(email, 'on');

  await page.goto('/today');
  const strip = page.getByTestId('widget-strip');
  await expect(strip.locator('article')).toHaveCount(2);
  await expect(strip).toContainText('12.00');
  // The panels carry their own error state (not the strip's); the strip shows no error copy.
  await expect(page.locator('.panels').getByRole('alert').first()).toBeVisible();
  await expect(strip.getByRole('alert')).toHaveCount(0);
});

test('with panels.today off, /today redirects to / and the strip on / keeps its widgets and order', async ({
  page,
}) => {
  const email = uniqueEmail('widgets-today-off');
  await mockWidgets(page);
  await signUpAndVerify(page, email, PASSWORD);
  setTodayFlag(email, 'off');

  await page.goto('/today');
  await expect(page).toHaveURL('/');
  const strip = page.getByTestId('widget-strip');
  await expect(strip.locator('article')).toHaveCount(2);
  const o = await order(page);
  expect(o[0]).toContain('12.00');
  expect(o[1]).toContain('34.00');
});

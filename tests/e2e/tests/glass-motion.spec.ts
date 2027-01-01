import { expect, test, type Page } from '@playwright/test';
import { axeCheck, csrfHeaders, enableWidgetFlags, signUpAndVerify } from '../fixtures/index.js';

// Not a real phrase, see tests/e2e/fixtures/index.ts's signUpAndVerify comment.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';

/** Glass and motion (design 2027-01-01-glass-motion): what only a real browser can show. */
test.beforeAll(() => enableWidgetFlags());

type Seen = {
  target: string;
  transforms: string;
  duration: number;
  iterations: number;
  /** Still running, or yet to start, on a frame with no dialog in the page. */
  afterSheet: boolean;
};
type Recorder = { seen: Seen[]; skeletons: number };

/** Notes every animation and transition the page starts, frame by frame, and every skeleton. */
async function record(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const rec: Recorder = { seen: [], skeletons: 0 };
    (window as unknown as { rec: Recorder }).rec = rec;
    const known = new WeakMap<Animation, Seen>();
    new MutationObserver((changes) => {
      for (const node of changes.flatMap((c) => [...c.addedNodes]))
        if (node instanceof Element && node.matches('.desk-skeleton, :has(.desk-skeleton)'))
          rec.skeletons++;
    }).observe(document, { subtree: true, childList: true });
    const frame = () => {
      const sheet = !!document.querySelector('[role="dialog"]');
      for (const a of document.getAnimations()) {
        let seen = known.get(a);
        if (!seen) {
          const effect = a.effect as KeyframeEffect;
          const timing = effect.getComputedTiming();
          const el = effect.target as HTMLElement;
          seen = {
            target: `${el.tagName}${el.dataset['entry'] ? '[data-entry]' : ''}.${el.className}`,
            transforms: effect
              .getKeyframes()
              .map((k) => k['transform'] ?? '')
              .join(' > '),
            duration: Number(timing.duration),
            iterations: timing.iterations ?? 1,
            afterSheet: false,
          };
          known.set(a, seen);
          rec.seen.push(seen);
        }
        if (!sheet && a.playState === 'running') seen.afterSheet = true;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

/** The two loading indicators loop by design and are no part of this motion: the skeleton pulse, and
 * the button spinner, which turns slowly even under reduced motion (Button.vue). */
const motion = (seen: Seen[]) => seen.filter((s) => !/desk-(skeleton|btn-spinner)/.test(s.target));

const recorded = (page: Page) => page.evaluate(() => (window as unknown as { rec: Recorder }).rec);
const forget = (page: Page) =>
  page.evaluate(() => {
    const rec = (window as unknown as { rec: Recorder }).rec;
    rec.seen.length = 0;
    rec.skeletons = 0;
  });
const running = (page: Page) => page.evaluate(() => document.getAnimations().length);

async function signedIn(page: Page, tag: string): Promise<void> {
  const email = `e2e-glass-${tag}-${crypto.randomUUID()}@example.test`;
  await page.setViewportSize({ width: 1280, height: 900 });
  await signUpAndVerify(page, email, PASSWORD);
  await expect(page).toHaveURL('/');
}

async function post(page: Page, url: string, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.post(url, { data, headers: await csrfHeaders(page) });
  expect(res.status(), await res.text()).toBe(201);
}

/** An expense in the account's own currency, `monthsAhead` months from today's. */
async function seed(page: Page, description: string, minor: number, monthsAhead = 0) {
  const me = await (await page.request.get('/me')).json();
  const now = new Date();
  const date = new Date(
    Date.UTC(now.getFullYear(), now.getMonth() + monthsAhead, monthsAhead ? 1 : now.getDate()),
  );
  await post(page, '/expenses', {
    description,
    amount: { minor, currency: (me.user ?? me).defaultCurrency },
    date: date.toISOString().slice(0, 10),
    categoryId: null,
    paidWith: 'card',
    kind: 'variable',
  });
}

async function setBudget(page: Page): Promise<void> {
  const { categories } = await (await page.request.get('/categories')).json();
  const res = await page.request.patch(`/categories/${categories[0].id}`, {
    data: { budgetMinor: 100_000 },
    headers: await csrfHeaders(page),
  });
  expect(res.ok(), await res.text()).toBe(true);
}

/** The month on screen, loaded, with the entrance over. */
async function atRest(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.desk-month-view-figures')).toHaveAttribute('aria-busy', 'false');
  await page.waitForLoadState('networkidle');
  // Settling is over one second after the first panel (motion/settle.ts).
  await page.waitForTimeout(1200);
  await expect.poll(() => running(page)).toBe(0);
}

/** The n shortcut and the sheet, up to the click that saves. */
async function submitExpense(page: Page, description: string, amount: string): Promise<void> {
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('n');
  await page.getByLabel(/description/i).fill(description);
  await page.getByLabel(/^amount$/i).fill(amount);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^add expense$/i })
    .click();
}

const tile = (page: Page, label: string) =>
  page.locator('.desk-tile', { hasText: label }).getByTestId('tile-amount');

async function deleteEntry(page: Page, description: string): Promise<void> {
  await page
    .getByRole('row', { name: new RegExp(description) })
    .getByRole('button', { name: 'Delete' })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
}

const grips = (page: Page) =>
  page.locator('.desk-widget-frame:not([inert]) [data-testid="widget-grip"]');

test('adding an expense changes Left without a skeleton in between', async ({ page }) => {
  await record(page);
  await signedIn(page, 'left');
  await setBudget(page);
  await seed(page, 'Already here', 1000);
  await atRest(page);
  const left = tile(page, 'Left this month');
  await expect(left).toContainText('990.00');
  await forget(page);

  await submitExpense(page, 'Second one', '25');

  await expect(left).toContainText('965.00');
  await expect.poll(() => running(page)).toBe(0);
  const { seen, skeletons } = await recorded(page);
  expect(skeletons).toBe(0);
  expect(seen.filter((s) => s.transforms.includes('rotateX')).length).toBeGreaterThan(0);
});

test('next, next, previous quickly ends on the right month, not muted', async ({ page }) => {
  await signedIn(page, 'months');
  await seed(page, 'This month', 1100);
  await seed(page, 'Next month', 7700, 1);
  await atRest(page);
  // The earlier answers are the slower ones, so they arrive after the last.
  let calls = 0;
  const answered: Promise<unknown>[] = [];
  await page.route(/\/expenses\?month=/, async (route) => {
    const wait = [1500, 1000, 200][calls++] ?? 0;
    const done = new Promise((r) => setTimeout(r, wait)).then(() => route.continue());
    answered.push(done);
    await done;
  });

  await page.keyboard.press(']');
  await page.keyboard.press(']');
  await page.keyboard.press('[');
  await expect.poll(() => answered.length).toBe(3);
  await Promise.all(answered);
  await page.waitForLoadState('networkidle');

  const next = await page.evaluate(() => {
    const now = new Date();
    return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(
      new Date(now.getFullYear(), now.getMonth() + 1, 1),
    );
  });
  await expect(page.getByText(`Here's your spending overview for ${next}.`)).toBeVisible();
  await expect(tile(page, 'Spent this month')).toContainText('77.00');
  const figures = page.locator('.desk-month-view-figures');
  await expect(figures).toHaveAttribute('aria-busy', 'false');
  await expect(figures).not.toHaveAttribute('data-stale');
  await expect(figures).not.toHaveAttribute('inert');
  await expect(page.getByRole('row', { name: /This month/ })).toHaveCount(0);
});

test('removing a widget by keyboard leaves focus on a widget', async ({ page }) => {
  // Today is there without a flag switch: panels.today is on for everyone (migration 0029).
  await signedIn(page, 'remove');
  for (const kind of ['spend_pace', 'fixed_costs']) await post(page, '/widgets', { kind });
  await post(page, '/widgets', { kind: 'currency', settings: { currencies: ['EUR'] } });
  await page.goto('/today');
  await expect(grips(page)).toHaveCount(3);
  // A slow leave, so the second removal happens while the first widget is still on its way out.
  await page.addStyleTag({ content: ':root:root { --motion-fast: 8s !important; }' });
  const third = await grips(page).nth(2).getAttribute('aria-label');

  const removeFocused = async () => {
    await page.keyboard.press('Enter'); // opens the menu
    await page.locator('details[open]').getByRole('button', { name: 'Remove' }).press('Enter');
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).press('Enter');
  };
  await grips(page).nth(0).focus();
  await removeFocused();
  await expect(grips(page)).toHaveCount(2);
  await expect(grips(page).nth(0)).toBeFocused();

  await expect(page.locator('.desk-widget-frame[inert]')).toHaveCount(1);
  await removeFocused();
  await expect(grips(page)).toHaveCount(1);
  await expect(page.locator('.desk-widget-frame[inert]')).toHaveCount(2);
  await expect(grips(page)).toBeFocused();
  await expect(grips(page)).toHaveAttribute('aria-label', third!);
});

test('deleting an expense updates Spent', async ({ page }) => {
  await signedIn(page, 'delete');
  await seed(page, 'Keep me', 500);
  await seed(page, 'Drop me', 1200);
  await atRest(page);
  await expect(tile(page, 'Spent this month')).toContainText('17.00');

  await deleteEntry(page, 'Drop me');

  await expect(tile(page, 'Spent this month')).toContainText('5.00');
  await expect(tile(page, 'Spent this month')).not.toContainText('17.00');
});

/** Add, delete, next month, back again and a widget's Remove, each waited for. */
async function act(page: Page): Promise<void> {
  await submitExpense(page, 'Acted', '12');
  await expect(tile(page, 'Spent this month')).toContainText('17.00');
  await deleteEntry(page, 'Acted');
  await expect(tile(page, 'Spent this month')).not.toContainText('17.00');
  await page.keyboard.press(']');
  await expect(tile(page, 'Spent this month')).toContainText('0.00');
  await page.keyboard.press('[');
  await expect(tile(page, 'Spent this month')).toContainText('5.00');
  const frames = page.getByTestId('widget-frame');
  await expect(frames).toHaveCount(2);
  await frames.nth(0).getByTestId('widget-grip').click();
  await frames.nth(0).getByRole('button', { name: 'Remove' }).click();
  await expect(frames).toHaveCount(1);
  await page.waitForLoadState('networkidle');
}

async function busyMonth(page: Page, tag: string): Promise<void> {
  await signedIn(page, tag);
  await setBudget(page);
  await seed(page, 'Already here', 500);
  for (const kind of ['spend_pace', 'fixed_costs']) await post(page, '/widgets', { kind });
}

test('under reduced motion document.getAnimations() stays empty through add, month change and remove', async ({
  page,
}) => {
  await record(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await busyMonth(page, 'reduced');
  await atRest(page);
  await forget(page);

  await act(page);

  expect(motion((await recorded(page)).seen)).toEqual([]);
  expect(await running(page)).toBe(0);
});

test('no animation started by these actions lasts over 280 ms or repeats', async ({ page }) => {
  await record(page);
  await busyMonth(page, 'limits');
  await atRest(page);
  await forget(page);

  await act(page);

  const seen = motion((await recorded(page)).seen);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter((s) => s.duration > 280 || s.iterations !== 1)).toEqual([]);
});

test('the panels settle in once, not again on in-app navigation', async ({ page }) => {
  await record(page);
  await signedIn(page, 'settle');
  await seed(page, 'Already here', 500);
  const settles = async () =>
    (await recorded(page)).seen.filter((s) => s.transforms.startsWith('translateY(8px)')).length;
  await atRest(page);
  expect(await settles()).toBeGreaterThan(0);
  await forget(page);

  const nav = page.getByRole('navigation').first();
  await nav.getByRole('link', { name: 'Year' }).click();
  await expect(page).toHaveURL(/\/year/);
  await page.waitForLoadState('networkidle');
  await nav.getByRole('link', { name: 'Month' }).click();
  await expect(tile(page, 'Spent this month')).toContainText('5.00');
  await page.waitForTimeout(500);

  expect(await settles()).toBe(0);
});

test('with a slow save the entry still drops in after the sheet closes', async ({ page }) => {
  await record(page);
  await signedIn(page, 'slow');
  await seed(page, 'Already here', 500);
  await atRest(page);
  await forget(page);
  await page.route('**/expenses', async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 1000));
    await route.continue();
  });

  // Where the row already there is drawn, frame by frame, until the sheet starts to close.
  await page.evaluate(() => {
    const tops: number[] = [];
    (window as unknown as { tops: number[] }).tops = tops;
    const row = [...document.querySelectorAll('tr[data-entry]')].find((r) =>
      r.textContent?.includes('Already here'),
    )!;
    const frame = () => {
      if (document.querySelector('.desk-dialog-leave-active')) return;
      tops.push(row.getBoundingClientRect().top);
      requestAnimationFrame(frame);
    };
    frame();
  });
  const row = page.locator('tr[data-entry]', { hasText: 'Already here' });
  const before = (await row.boundingBox())!.y;

  await submitExpense(page, 'Held back', '12');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => running(page)).toBe(0);

  const { seen } = await recorded(page);
  const entrance = seen.filter(
    (s) => s.target.startsWith('TR[data-entry]') && s.transforms.startsWith('translateY(-8px)'),
  );
  // The held one is rebuilt when the answer lands; only the last ever runs.
  expect(entrance.filter((s) => s.afterSheet)).toHaveLength(1);

  const tops = await page.evaluate(() => (window as unknown as { tops: number[] }).tops);
  // The save is held a second, so the sheet stood open for many frames.
  expect(tops.length).toBeGreaterThan(30);
  expect(tops.filter((top) => Math.abs(top - tops[0]!) > 0.5)).toEqual([]);
  // It did move in the end: the new entry is above it.
  expect((await row.boundingBox())!.y).toBeGreaterThan(before + 20);
});

test('axe passes on Month at rest, light and dark', async ({ page }) => {
  await signedIn(page, 'axe');
  await setBudget(page);
  await seed(page, 'Already here', 500);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await atRest(page);
    await axeCheck(page);
  }
});

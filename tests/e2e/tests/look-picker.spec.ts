/**
 * Dashboard looks (spec 2027-01-01): the picker in Settings › Appearance. `appearance.looks` and
 * `appearance.motion` are switched on for the test user only, so nothing global changes.
 */
import { expect, test, type Page } from '@playwright/test';
import { setUserFlag } from '../fixtures/event-horizon.js';
import { axeCheck, signUpAndVerify } from '../fixtures/index.js';

// Not a real phrase, see tests/e2e/fixtures/index.ts's signUpAndVerify comment.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';
const email = (tag: string) => `picker-${tag}-${Date.now()}@example.com`;

async function signedIn(page: Page, tag: string): Promise<void> {
  const address = email(tag);
  await signUpAndVerify(page, address, PASSWORD);
  setUserFlag(address, 'appearance.looks', 'on');
  setUserFlag(address, 'appearance.motion', 'on');
  await page.goto('/settings#sg-look');
  await page.waitForLoadState('networkidle');
}

const choices = (page: Page, group: string) => page.getByRole('radiogroup', { name: group });
const choice = (page: Page, group: string, name: string) =>
  choices(page, group).getByRole('radio', { name, exact: true });
const look = (page: Page) =>
  page.evaluate(() => {
    const { design, corners, spacing } = document.documentElement.dataset;
    return { design, corners, spacing };
  });
/** What the account holds: the picks may go out in one save or several. */
const saved = (page: Page) =>
  expect.poll(async () => {
    const { user } = (await (await page.request.get('/me')).json()) as {
      user: Record<string, string>;
    };
    return { design: user['design'], corners: user['corners'], spacing: user['spacing'] };
  });

test('Ledger, square corners and compact spacing survive a reload, then switch back', async ({
  page,
}) => {
  await signedIn(page, 'keep');
  await expect(choice(page, 'Design', 'Glassy')).toBeChecked();

  await choice(page, 'Design', 'Ledger').check();
  await choice(page, 'Corners', 'Square').check();
  await choice(page, 'Spacing', 'Compact').check();
  const ledger = { design: 'ledger', corners: 'square', spacing: 'compact' };
  await expect.poll(() => look(page)).toEqual(ledger);
  await expect(page.getByText('This design has solid panels.')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Translucent panels' })).toHaveCount(0);
  await expect(page.getByRole('slider', { name: 'Panel opacity' })).toHaveCount(0);
  await saved(page).toEqual(ledger);

  await page.reload();
  await expect.poll(() => look(page)).toEqual(ledger);
  await expect(choice(page, 'Design', 'Ledger')).toBeChecked();
  await expect(choice(page, 'Corners', 'Square')).toBeChecked();
  await expect(choice(page, 'Spacing', 'Compact')).toBeChecked();

  await choice(page, 'Design', 'Glassy').check();
  await choice(page, 'Corners', "The design's own").check();
  await choice(page, 'Spacing', 'Comfortable').check();
  await expect
    .poll(() => look(page))
    .toEqual({ design: undefined, corners: undefined, spacing: undefined });
  await expect(page.getByRole('switch', { name: 'Translucent panels' })).toBeVisible();
  await saved(page).toEqual({ design: 'glassy', corners: 'own', spacing: 'comfortable' });
});

test('arrow keys move through a group and pick', async ({ page }) => {
  await signedIn(page, 'keys');
  await choice(page, 'Corners', "The design's own").focus();
  await page.keyboard.press('ArrowRight');
  await expect(choice(page, 'Corners', 'Square')).toBeChecked();
  await expect(choice(page, 'Corners', 'Square')).toBeFocused();
});

test('at 360 wide the picker fits, its targets are 44 px and axe passes', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await signedIn(page, 'phone');
  for (const [group, count] of [
    ['Design', 16],
    ['Corners', 3],
    ['Spacing', 2],
  ] as const) {
    const radios = choices(page, group).getByRole('radio');
    await expect(radios).toHaveCount(count); // `all()` does not wait, so none would pass
    for (const radio of await radios.all()) {
      const box = (await radio.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(360);
    }
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await axeCheck(page, { include: '#st-appearance' });
});

test('a scene background shows its thumbnail and says why it has no motion colour', async ({
  page,
}) => {
  await signedIn(page, 'scene');
  await choice(page, 'Background motion', 'Dunes').check();
  await expect(
    page.getByText('This background takes its colour from Background colour.'),
  ).toBeVisible();
  await expect(choices(page, 'Motion colour')).toHaveCount(0);
  await expect(page.locator('#st-appearance .desk-scene--thumb')).toHaveCount(6);
});

test('with the flag off none of it is there', async ({ page }) => {
  const address = email('off');
  await signUpAndVerify(page, address, PASSWORD);
  setUserFlag(address, 'appearance.looks', 'off');
  setUserFlag(address, 'appearance.motion', 'on');
  await page.goto('/settings#sg-look');
  await page.waitForLoadState('networkidle');
  await expect(choice(page, 'Background motion', 'Particles')).toBeChecked();
  for (const group of ['Design', 'Corners', 'Spacing']) {
    await expect(choices(page, group)).toHaveCount(0);
  }
  await expect(page.getByRole('radio', { name: 'Dunes' })).toHaveCount(0);
});

test("the looks styles leave this screen's own rows as they were", async ({ page }) => {
  const address = email('layout');
  await signUpAndVerify(page, address, PASSWORD);
  setUserFlag(address, 'appearance.looks', 'off');
  setUserFlag(address, 'appearance.motion', 'on');
  setUserFlag(address, 'appearance.accent', 'on');
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/settings#sg-look');
    await page.waitForLoadState('networkidle');
    await expect(choices(page, 'Motion colour')).toHaveCSS('display', 'flex');
    const columns = await page
      .locator('#st-appearance .desk-colour-rows')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(1);
  }
});

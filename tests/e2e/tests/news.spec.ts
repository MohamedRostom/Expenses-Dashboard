import { expect, test, type Page } from '@playwright/test';
import { axeCheck, signUpAndVerify } from '../fixtures/index.js';
import { setUserFlag } from '../fixtures/event-horizon.js';

// Spec 010: the News tab against the mock Guardian. The flag `news` is off for the stack; each test
// turns it on for its own user. The API keeps one set of stories in memory for everyone, so source
// failures are covered in the unit and API suites, never here.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';

async function signedIn(page: Page, tag: string, flags: string[] = []) {
  const email = `news-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  await signUpAndVerify(page, email, PASSWORD);
  for (const f of ['news', ...flags]) setUserFlag(email, f);
}

const topics = (page: Page) => page.locator('main h3');
/** Opens /news once the stories are in: with nothing in memory, the API waits for the source first. */
async function openNews(page: Page) {
  await page.goto('/news');
  await expect(page.locator('main ol').first()).toBeVisible({ timeout: 20_000 });
}

test('a new person sees Money, Business and World, three stories each', async ({ page }) => {
  await signedIn(page, 'default');
  await openNews(page);
  await expect(topics(page)).toHaveText(['Money', 'Business', 'World']);
  for (const list of await page.locator('main ol').all())
    await expect(list.getByRole('listitem')).toHaveCount(3);
  const logo = page.getByRole('img', { name: 'Powered by The Guardian' });
  await expect(logo).toHaveCount(1);
  expect(await logo.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(140);
});

test('topics ticked in Settings are the panels on the tab, and survive a reload', async ({
  page,
}) => {
  await signedIn(page, 'topics');
  await page.goto('/settings#st-news');
  const box = (name: string) => page.locator('#st-news').getByRole('checkbox', { name });
  const saved = () =>
    page.waitForResponse((r) => r.url().endsWith('/me') && r.request().method() === 'PATCH');

  await Promise.all([saved(), box('Sport').check()]);
  await page.reload();
  await expect(box('Sport')).toBeChecked();
  await openNews(page);
  await expect(topics(page)).toHaveText(['Money', 'Business', 'World', 'Sport']);

  await page.getByRole('link', { name: 'Choose topics' }).click();
  for (const name of ['Money', 'Business', 'World', 'Sport'])
    await Promise.all([saved(), box(name).uncheck()]);
  await page.goto('/news');
  await expect(page.getByText('No topics chosen')).toBeVisible();
  await page.reload();
  await expect(page.getByText('No topics chosen')).toBeVisible();
});

const stories = (page: Page, topic: string) =>
  page.getByRole('region', { name: topic }).getByRole('listitem').getByRole('button');

test('a headline opens its summary; Escape, Close, a tap outside and Back close it', async ({
  page,
}) => {
  await signedIn(page, 'popup');
  await openNews(page);
  const headline = stories(page, 'Money').first();
  const dialog = page.getByRole('dialog', { name: await headline.innerText() });
  const ways = [
    () => page.keyboard.press('Escape'),
    () => dialog.getByRole('button', { name: 'Close' }).click(),
    () => page.mouse.click(5, 5), // the backdrop, outside the popup
    () => page.goBack(),
  ];
  for (const close of ways) {
    await headline.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.desk-news-summary')).toHaveText(
      'Banks are competing for deposits again, but the best rates come with conditions.',
    );
    // The link is read, never followed: the test stays off the real Guardian.
    await expect(
      dialog.getByRole('link', { name: 'Read on the Guardian (opens in a new tab)' }),
    ).toHaveAttribute('href', /^https:\/\/www\.theguardian\.com\//);
    await close();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(headline).toBeFocused();
    await expect(page).toHaveURL(/\/news$/);
  }
  // Back was the last way: Forward finds no story to reopen, so it steps back to the plain list.
  await page.goForward();
  await expect(page).toHaveURL(/\/news$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('ten stories per topic, chosen in Settings, survive a reload', async ({ page }) => {
  await signedIn(page, 'ten');
  await page.goto('/settings#st-news');
  const select = page.locator('#st-news').getByLabel('Stories per topic');
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/me') && r.request().method() === 'PATCH'),
    select.selectOption('10'),
  ]);
  await page.reload();
  await expect(select).toHaveValue('10');
  await openNews(page);
  await expect(topics(page)).toHaveText(['Money', 'Business', 'World']);
  await expect(page.locator('main ol')).toHaveCount(3);
  for (const list of await page.locator('main ol').all())
    await expect(list.getByRole('listitem')).toHaveCount(10);
});

// 'wide' stands in for a device whose system font is broad (Linux draws "Settings" 57 px wide, Windows
// 44): the label must still fit, on any machine that runs this.
for (const [width, font] of [
  [320, 'system'],
  [360, 'system'],
  [390, 'system'],
  [768, 'system'],
  [320, 'wide'],
  [360, 'wide'],
] as const) {
  // At 320 px a broad label takes its room from the others; the 44 px height always holds.
  const minWidth = width === 320 ? 39 : 44;
  test(`at ${width} px, ${font} font, the bar shows three items, Add, three items, big enough and apart`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 740 });
    await signedIn(page, `bar-${width}-${font}`, ['panels.today', 'widgets.stocks']);
    await openNews(page);
    if (font === 'wide')
      await page.addStyleTag({
        content:
          '.desk-bottom-bar * { font-family: "DejaVu Sans", Verdana, sans-serif !important }',
      });
    const bar = page.getByTestId('bottom-bar');
    const cells = bar.locator('.nav-items > *');
    await expect(cells).toHaveText(['Month', 'Year', 'Today', 'Add', 'News', 'Stocks', 'Settings']);

    const { boxes, spills } = await bar.evaluate((barEl) => {
      // The side edges of a rounded box at height y: the corners cut in above and below its middle.
      const edges = (el: Element, y: number) => {
        const r = el.getBoundingClientRect();
        const radius = Math.min(
          parseFloat(getComputedStyle(el).borderTopLeftRadius),
          r.width / 2,
          r.height / 2,
        );
        const dy = Math.max(r.top + radius - y, y - (r.bottom - radius), 0);
        const inset = radius - Math.sqrt(Math.max(radius ** 2 - dy ** 2, 0));
        return [r.left + inset, r.right - inset] as const;
      };
      const spills: string[] = [];
      const boxes = [...barEl.querySelectorAll('.nav-items > *')].map((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell.querySelector('.nav-label')!);
        const label = range.getBoundingClientRect();
        const baseline = label.bottom - 4;
        for (const box of [cell, barEl]) {
          const [left, right] = edges(box, baseline);
          if (label.left < left - 0.5 || label.right > right + 0.5)
            spills.push(`${cell.textContent} ${label.left}-${label.right} past ${left}-${right}`);
        }
        const c = cell.getBoundingClientRect();
        return { w: c.width, h: c.height, x: c.left, r: c.right, lx: label.left, lr: label.right };
      });
      return { boxes, spills };
    });
    expect(spills, 'every label stays on its highlight and on the bar').toEqual([]);
    for (const [i, b] of boxes.entries()) {
      expect(b.w, `cell ${i} width`).toBeGreaterThanOrEqual(minWidth);
      expect(b.h, `cell ${i} height`).toBeGreaterThanOrEqual(44);
      if (i) expect(b.lx, `label ${i} clear of the one before`).toBeGreaterThan(boxes[i - 1]!.lr);
    }
    expect(boxes[0]!.x).toBeGreaterThanOrEqual(0);
    expect(boxes.at(-1)!.r).toBeLessThanOrEqual(width);
  });
}

test('long headlines wrap at 320', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await signedIn(page, 'long');
  await page.goto('/settings#st-news');
  await page.locator('#st-news').getByRole('checkbox', { name: 'Culture' }).check();
  await openNews(page);
  // The mock's Culture stories hold a 182-character headline and a 60-character unbroken word.
  const culture = stories(page, 'Culture');
  const texts = await culture.allInnerTexts();
  expect(texts.some((t) => t.length > 180)).toBe(true);
  expect(texts.some((t) => /\S{60}/.test(t))).toBe(true);
  const over = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('main a, main button, main section')]
      .filter((el) => el.scrollWidth > el.clientWidth)
      .map((el) => el.outerHTML.slice(0, 120)),
  );
  expect(over).toEqual([]);

  for (const [i, text] of texts.entries()) {
    if (text.length <= 180 && !/\S{60}/.test(text)) continue;
    await culture.nth(i).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`axe finds nothing serious on News or its topics, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await signedIn(page, `axe-${colorScheme}`);
    await openNews(page);
    await axeCheck(page);
    await stories(page, 'Money').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    // Mid-fade colours would be measured as the popup's own.
    await expect(page.locator('.desk-dialog-enter-active')).toHaveCount(0);
    await axeCheck(page, { include: '[role="dialog"]' });
    await page.goto('/settings#st-news');
    await expect(page.locator('#st-news')).toBeVisible();
    await axeCheck(page, { include: '#st-news' });
  });
}

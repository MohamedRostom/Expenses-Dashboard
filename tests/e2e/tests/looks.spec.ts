/**
 * Dashboard looks (spec 2027-01-01): one audit (fixtures/look-audit.ts) that every design passes on
 * every main screen, both themes, at 360 and 1280. `LOOK=ledger,glassy` runs only those designs;
 * Playwright project `ci-looks`, which ci.yml's `looks` job splits between four runners by LOOK.
 * `LOOK_SHOTS=<dir>` also writes what it looked at there. `appearance.looks` is on per test user.
 */
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { setUserFlag, setPrefs } from '../fixtures/event-horizon.js';
import { axeCheck, csrfHeaders, signUpAndVerify } from '../fixtures/index.js';
import { auditLook } from '../fixtures/look-audit.js';
import { mockEveryWidget } from '../fixtures/widgets-all.js';

// Not a real phrase, see tests/e2e/fixtures/index.ts's signUpAndVerify comment.
const PASSWORD = 'xk-e2e-Tr0ub4-fixture-2026';
// The built designs: one stylesheet each. Glassy has none.
const built = [
  'glassy',
  ...readdirSync(new URL('../../../packages/ui/src/designs', import.meta.url))
    .filter((f) => f.endsWith('.css') && f !== 'options.css')
    .map((f) => f.slice(0, -4)),
];
const only = process.env['LOOK']?.split(',');
const designs = built.filter((id) => !only || only.includes(id));
const SHOTS = process.env['LOOK_SHOTS'];
// The production build: only its service worker keeps a design for offline (ci.yml's web-preview).
const PREVIEW = process.env['E2E_PREVIEW_URL'] || 'http://localhost:4173';

/**
 * What the audit finds in the default look and is left as it is: the selected tab's faint fill, the
 * sidebar's two text-button borders, the dark dialog's field borders and "Add expense" edge, and the
 * year charts' twelve columns across a phone. Each is pinned near what it measures, so a worse one is
 * a finding. A design gets no such list: its colours must pass, and its targets are held to the
 * default look's sizes.
 */
const KNOWN_GLASSY = [
  /graphic button\.desk-tab "(Chart|Bars|Table|Line)" 1\.[23]\d$/,
  /graphic button\.side-btn "(Feedback|Sign out)" (1\.8|2\.3)\d$/,
  /graphic (input\.desk-input|select\.desk-select) "\w*" 2\.6\d$/,
  /graphic button\.desk-btn "Add expense" 2\.7\d$/,
  /target button\.desk-year-(bars|lines)-col "[^"]*" is 2\dx160$/,
];
const email = (tag: string) => `looks-${tag}-${Date.now()}@example.com`;

test.describe('the audit catches what it says it does', () => {
  // Once is enough: these run with Ledger's group, as the tests at the end do.
  test.skip(!designs.includes('ledger'), "runs with Ledger's group");
  const page360 = (body: string, css = '') =>
    `<!doctype html><meta name="viewport" content="width=device-width"><style>
     html{--ground-s1:#fff}body{margin:0;background:#fff;color:#000;font:16px sans-serif}.surface{padding:8px}${css}
     </style>${body}`;
  const run = async (page: Page, html: string) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.setContent(html);
    return auditLook(page);
  };

  test('a clean page has no findings', async ({ page }) => {
    const found = await run(
      page,
      page360(
        `<div class="surface"><p>Spent £12.00</p><button>Add</button></div>
         <div class="surface"><p class="cut">A very long name that is cut with an ellipsis here</p></div>
         <span class="sr">Only for screen readers</span>`,
        `button{min-width:44px;min-height:44px}
         .cut{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100px}
         .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}`,
      ),
    );
    expect(found).toEqual([]);
  });

  const broken: [string, RegExp, string, string?][] = [
    [
      'two panels on each other',
      /^overlap/,
      '<div class="surface">One</div><div class="surface b">Two</div>',
      '.b{margin-top:-20px}',
    ],
    [
      'text leaving its panel',
      /^spill .* leaves/,
      '<div class="surface"><p>Wide</p></div>',
      '.surface{width:80px}p{margin-left:70px}',
    ],
    [
      'a figure cut off',
      /^spill .* cut off/,
      '<div class="surface"><p>£1,234,567.89</p></div>',
      'p{width:40px;overflow:hidden;white-space:nowrap}',
    ],
    ['text outside the window', /^offscreen/, '<p>Gone</p>', 'p{position:relative;left:-20px}'],
    ['a sideways scroll', /^scroll/, '<div class="b"></div>', '.b{width:500px;height:10px}'],
    [
      'text under another element',
      /^covered/,
      '<p>Under</p><div class="b"></div>',
      '.b{position:absolute;inset:0;height:60px;background:#fff}',
    ],
    ['pale text', /^contrast/, '<div class="surface"><p>Pale</p></div>', 'p{color:#999}'],
    [
      'a dark picture behind dark text',
      /^contrast/,
      '<p>Ink</p>',
      'body{background:linear-gradient(#222,#222)}',
    ],
    [
      'a pseudo-element behind the text',
      /^contrast/,
      '<p>Ink</p>',
      'p{position:relative;z-index:0}p::before{content:"";position:absolute;inset:0;background:#333;z-index:-1}',
    ],
    ['faded text', /^contrast/, '<div><p>Faded</p></div>', 'div{opacity:.3}'],
    ['a worst ground stop', /^contrast/, '<p>Muted</p>', 'html{--ground-s1:#777}p{color:#555}'],
    ['no ground stops to read', /^ground/, '<p>Ink</p>', 'html{--ground-s1:initial}'],
    [
      'a pseudo-element over the text',
      /^covered/,
      '<p>Under</p>',
      'p{position:relative}p::after{content:"";position:absolute;inset:0;background:#fff}',
    ],
    [
      'a click-through layer over the text',
      /^covered/,
      '<p>Under</p><div class="b"></div>',
      '.b{position:absolute;inset:0;height:60px;background:#fff;pointer-events:none}',
    ],
    ['a pale typed value', /^contrast/, '<input value="Typed">', 'input{color:#bbb;height:44px}'],
    [
      'a pale placeholder',
      /^contrast/,
      '<input placeholder="Search">',
      'input{height:44px}::placeholder{color:#bbb}',
    ],
    [
      'a pale selected option',
      /^contrast/,
      '<select><option>Monthly</option></select>',
      'select{color:#bbb;background:#fff;height:44px;width:200px}',
    ],
    [
      'a bar fill its surroundings swallow',
      /^graphic div\.x-bar-fill/,
      '<div class="surface"><div class="x-bar"><div class="x-bar-fill"></div></div></div>',
      '.x-bar{height:12px;background:#eee}.x-bar-fill{height:12px;width:50%;background:#ddd}',
    ],
    [
      'a pale hairline fill',
      /^graphic div\.x-bar-fill/,
      '<div class="surface"><div class="x-bar"><div class="x-bar-fill"></div></div></div>',
      '.x-bar{height:2px;background:#eee}.x-bar-fill{height:2px;width:50%;background:#ddd}',
    ],
    [
      'a red over-budget fill lost on a red ground',
      /^graphic rect\.x-fill-critical/,
      '<div class="surface"><svg viewBox="0 0 10 1" preserveAspectRatio="none"><rect class="x-fill-critical" width="10" height="1"/></svg></div>',
      '.surface{background:#a00}svg{display:block;width:100%;height:12px}rect{fill:#b00020}',
    ],
    [
      'an input with no visible edge',
      /^graphic input/,
      '<input aria-label="Name">',
      'input{border:1px solid #eee;background:#fff;height:44px}',
    ],
    [
      'a number broken across two lines',
      /^split .*100,270\.64/,
      '<div class="surface"><p>EGP 100,270.64</p></div>',
      'p{width:50px;overflow-wrap:anywhere}',
    ],
    ['a small target', /^target/, '<button>x</button>', 'button{width:30px;height:30px}'],
  ];
  for (const [name, finding, body, css] of broken) {
    test(name, async ({ page }) => {
      const found = await run(page, page360(body, css));
      expect(found).toContainEqual(expect.stringMatching(finding));
    });
  }

  const forcedBroken: [string, RegExp, string, string][] = [
    [
      'text the forced palette swallows',
      /^covered .* draws nothing/,
      '<p>Gone</p>',
      'p{forced-color-adjust:none;color:#fff}',
    ],
    [
      'a field with no edge',
      /^graphic input/,
      '<input aria-label="Name">',
      'input{forced-color-adjust:none;border:0;background:#fff;height:44px}',
    ],
    [
      'an unmarked current nav item',
      /^graphic current a/,
      '<a class="nav-item" aria-current="page" href="#">Month</a>',
      '.nav-item{display:block;height:44px;width:80px}',
    ],
  ];
  for (const [name, finding, body, css] of forcedBroken) {
    test(`forced colours: ${name}`, async ({ page }) => {
      await page.emulateMedia({ forcedColors: 'active' });
      expect(await run(page, page360(body, css))).toContainEqual(expect.stringMatching(finding));
    });
  }

  const design = (html: string) =>
    html.replace('<!doctype html>', '<!doctype html><html data-design="x">');

  test('an edge the default look draws as faint is no finding, a fainter one is', async ({
    page,
  }) => {
    const found = await run(
      page,
      design(
        page360(
          '<input aria-label="Same"><input class="b" aria-label="Fainter">',
          `input{border:1px solid #ccc;background:#fff;height:44px;width:200px;margin:8px}
           [data-design] .b{border-color:#eee}`,
        ),
      ),
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^graphic input\.b "Fainter"/);
  });

  test('the icon of a button with no words a design hides', async ({ page }) => {
    const icon = (c: string) =>
      `<svg class="${c}" aria-hidden="true" viewBox="0 0 8 8"><rect width="8" height="8"/></svg>`;
    const found = await run(
      page,
      design(
        page360(
          `<button aria-label="Bin">${icon('alone')}</button><button>${icon('beside')} Add</button>`,
          `button{min-width:44px;min-height:44px}svg{width:16px;height:16px}
           [data-design] svg{display:none}`,
        ),
      ),
    );
    expect(found.filter((f) => f.startsWith('hidden'))).toEqual(['hidden graphic svg.alone']);
  });

  test('a bar, a tick or a dial a design hides', async ({ page }) => {
    const found = await run(
      page,
      design(
        page360(
          `<div class="surface"><svg role="img" aria-label="Rent: 5 of 9" viewBox="0 0 100 8">
             <line class="x-tick" x1="50" x2="50" y1="0" y2="8" stroke="#000"/></svg>
             <div role="meter" aria-label="Pace">.</div><div class="x-scale-dial">.</div></div>`,
          `[data-design] .x-tick,[data-design] [role="meter"],[data-design] .x-scale-dial{display:none}`,
        ),
      ),
    );
    expect(found).toContain('hidden graphic line.x-tick');
    expect(found).toContain('hidden graphic div "Pace"');
    expect(found).toContain('hidden graphic div.x-scale-dial');
  });

  test('a bar a design collapses to nothing', async ({ page }) => {
    const found = await run(
      page,
      design(
        page360(
          '<div class="surface"><div class="x-bar"></div></div>',
          `.x-bar{height:8px;background:#000}[data-design] .x-bar{height:0}`,
        ),
      ),
    );
    expect(found).toContain('hidden graphic div.x-bar');
  });

  test('a typed value or a placeholder a design cuts short', async ({ page }) => {
    const found = await run(
      page,
      design(
        page360(
          '<input value="Paperbacks from the market"><input placeholder="Search your expenses">',
          `input{height:44px;width:300px;border:1px solid #000}[data-design] input{width:60px}`,
        ),
      ),
    );
    expect(found).toContain('hidden Paperbacks from the market');
    expect(found).toContain('hidden Search your expenses');
  });

  test('figures a design puts in a scrolling box the default look had not', async ({ page }) => {
    const found = await run(
      page,
      design(
        page360(
          '<div class="list"><p>£1</p><p>£2</p><p>£3</p></div>',
          `[data-design] .list{height:40px;overflow:auto}`,
        ),
      ),
    );
    expect(found).toContain('hidden scroll box div.list');
  });

  test('it waits for text to finish fading in', async ({ page }) => {
    const found = await run(
      page,
      page360(
        '<p>Fading in</p>',
        `p{animation:in 2.5s both}@keyframes in{from{color:#eee}to{color:#000}}`,
      ),
    );
    expect(found).toEqual([]);
  });

  test('a design is held to the default look sizes, not to 44 px it never had', async ({
    page,
  }) => {
    const found = await run(
      page,
      page360(
        '<button>Same</button><button class="b">Shrunk</button>',
        `button{width:32px;height:44px;padding:0;font-size:8px}[data-design] .b{width:28px}`,
      ).replace('<!doctype html>', '<!doctype html><html data-design="x">'),
    );
    expect(found.filter((f) => !f.startsWith('graphic'))).toEqual([
      'target button.b "Shrunk" is 28x44',
    ]);
  });

  test('a name a design squeezes to an ellipsis', async ({ page }) => {
    const found = await run(
      page,
      page360(
        '<p>Paperbacks from the market</p>',
        `p{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
         [data-design] p{width:60px}`,
      ).replace('<!doctype html>', '<!doctype html><html data-design="x">'),
    );
    expect(found).toContain('hidden Paperbacks from the market');
  });

  test('a word a design breaks in the middle', async ({ page }) => {
    const narrow = 'p{width:50px;overflow-wrap:anywhere}';
    const html = (css: string) => design(page360('<p>Paperbacks</p><p>Take-away</p>', css));
    const found = await run(page, html(`[data-design] ${narrow}`));
    expect(found).toEqual(['broken p "Paperbacks"']);
    // The default look breaks it there too: not the design's doing.
    expect(await run(page, html(narrow))).toEqual([]);
  });

  test('a line mostly scrolled out of its box is not missing', async ({ page }) => {
    const found = await run(
      page,
      page360(
        '<div class="b"><p>one</p><p>sums</p></div>',
        '.b{height:25px;overflow-y:auto}p{margin:0;line-height:20px}',
      ),
    );
    expect(found).toEqual([]);
  });

  test('a row scrolled sideways is read where it was', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.setContent(
      design(
        page360(
          '<div class="row"><i></i><button>Last</button></div>',
          `.row{display:flex;overflow-x:auto}i{flex:none;width:300px}[data-design] i{width:600px}
           button{flex:none;width:90px;height:44px;border:2px solid #000;background:#fff}`,
        ),
      ),
    );
    const row = page.locator('.row');
    await row.evaluate((e) => (e.scrollLeft = e.scrollWidth));
    const before = await row.evaluate((e) => e.scrollLeft);
    expect(await auditLook(page)).toEqual([]);
    expect(await row.evaluate((e) => e.scrollLeft)).toBe(before);
  });

  test('a figure or a control a design hides', async ({ page }) => {
    const found = await run(
      page,
      page360(
        '<p class="n">Of 3 with a budget</p><button>Delete</button>',
        `button{min-width:44px;min-height:44px}
         [data-design] .n,[data-design] button{display:none}`,
      ).replace('<!doctype html>', '<!doctype html><html data-design="x">'),
    );
    expect(found).toContain('hidden Of 3 with a budget');
    expect(found).toContain('hidden button "Delete"');
  });
});

/** A person whose screens hold the hard cases: a long name, another currency, over budget. */
async function seed(page: Page, tag: string): Promise<string> {
  const who = email(tag);
  await signUpAndVerify(page, who, PASSWORD);
  for (const flag of [
    'appearance.looks',
    'appearance.motion',
    'appearance.accent',
    'news',
    'charts.year_lines',
  ])
    setUserFlag(who, flag);
  // A currency in letters makes the widest rows and tiles: always there in the default look.
  const lettered = tag === 'glassy';
  if (lettered) await setPrefs(page, { defaultCurrency: 'EGP' });
  const headers = await csrfHeaders(page);
  const post = async (url: string, data: object) => {
    const res = await page.request.post(url, { headers, data });
    expect(res.ok(), `${url} ${await res.text()}`).toBe(true);
    return res.json();
  };
  const me = (await (await page.request.get('/me')).json()) as {
    user: { defaultCurrency: string };
  };
  const currency = me.user.defaultCurrency;
  const category = async (name: string, budgetMinor: number) =>
    (
      (await post('/categories', { name, colour: '#3a6ea5', budgetMinor })) as {
        category: { id: string };
      }
    ).category.id;
  const flat = await category('Flat and bills', 150_000);
  const food = await category('Food shopping', 30_000);
  const small = await category('Books', 1_000);
  const today = new Date();
  const day = today.toISOString().slice(0, 10);
  const before = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 12))
    .toISOString()
    .slice(0, 10);
  const spend: [string, number, string, string, string?, string?][] = [
    ['Rent', 118_000, flat, day],
    ['Weekly shop', 4_315, food, day],
    ['A dinner with everyone from the old team, with a long name', 3_450, food, day, 'EUR'],
    ['Train tickets', 1_800, food, day, 'GBP', '1.25'],
    ['Paperbacks', 2_499, small, day],
    ['Market', 2_640, food, before],
  ];
  if (lettered) spend.push(['New sofa', 12_345_678, flat, day]);
  for (const [description, minor, categoryId, date, other, rate] of spend) {
    const made = (await post('/expenses', {
      description,
      amount: { minor, currency: other ?? currency },
      date,
      categoryId,
      paidWith: 'card',
      kind: 'variable',
    })) as { expense: { id: string } };
    if (!rate) continue; // stays "rate pending"
    const res = await page.request.patch(`/expenses/${made.expense.id}`, {
      headers,
      data: { rateOverride: { rate } },
    });
    expect(res.ok(), await res.text()).toBe(true);
  }
  for (const kind of ['spend_pace', 'fixed_costs']) await post('/widgets', { kind, settings: {} });
  for (const ticker of ['AAPL', 'VOD']) await page.request.get(`/stocks/search?q=${ticker}`);
  await post('/stocks/list', { ids: ['AAPL.US', 'VOD.LSE'] });
  return who;
}

/** The month chart needs two months of one year, which January has not: one is added on the way. */
async function secondMonth(page: Page): Promise<void> {
  await page.route('**/summary/year?*', async (route) => {
    const json = (await (await route.fetch()).json()) as {
      months: { month: string; spent: number }[];
    };
    const year = Number(new URL(route.request().url()).searchParams.get('year'));
    json.months.unshift({ ...json.months[0]!, month: `${year - 1}-12`, spent: 90_000 });
    await route.fulfill({ json });
  });
}

async function ready(page: Page, design: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.desk-skeleton')).toHaveCount(0);
  if (design === 'glassy')
    await expect(page.locator('html')).not.toHaveAttribute('data-design', /./);
  else await expect(page.locator('html')).toHaveAttribute('data-design', design);
}

/** What each screen must be showing, so that an empty or an error state cannot pass as the design. */
const SHOWS: Record<string, (page: Page) => Locator> = {
  year: (page) => page.locator('.desk-year-bars-col, .desk-year-lines'),
  today: (page) => page.locator('.desk-spend-pace'),
  news: (page) => page.locator('.desk-news-headline'),
  stocks: (page) => page.locator('svg.desk-price-line'),
  categories: (page) => page.getByRole('button', { name: 'Edit Food shopping' }),
  'settings-look': (page) => page.getByRole('radiogroup', { name: 'Design' }),
  'settings-preferences': (page) => page.locator('#sg-preferences'),
  'settings-widgets': (page) => page.locator('#sg-widgets'),
  'settings-prayer': (page) => page.locator('#sg-prayer'),
  'settings-data': (page) => page.locator('#sg-data'),
};
const WIDTHS = [360, 1280];
const THEMES = ['light', 'dark'] as const;

/** One loaded screen, audited in both themes at both widths. */
async function audit(
  page: Page,
  name: string,
  found: string[],
  open?: () => Promise<void>,
  themes: readonly (typeof THEMES)[number][] = THEMES,
  widths = WIDTHS,
): Promise<void> {
  for (const theme of themes) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      await open?.();
      const design = await page.locator('html').getAttribute('data-design');
      const known = design ? [] : KNOWN_GLASSY;
      found.push(
        ...(await auditLook(page))
          .filter((f) => !known.some((k) => k.test(f)))
          .map((f) => `${name} ${theme} ${width}: ${f}`),
      );
      if (SHOTS)
        await page.screenshot({
          path: join(SHOTS, `${name}-${theme}-${width}.png`),
          fullPage: true,
          animations: 'disabled',
        });
      if (open) {
        await page.keyboard.press('Escape');
        // A fading dialog still holds the focus, and a shortcut typed in its field is ignored.
        await expect(page.locator('[role="dialog"], [role="menu"]')).toHaveCount(0);
      }
    }
  }
}

for (const design of designs) {
  test(`${design} passes the audit on every screen`, async ({ page }) => {
    test.setTimeout(360_000);
    if (SHOTS) mkdirSync(SHOTS, { recursive: true });
    await seed(page, design);
    await setPrefs(page, { design, theme: 'system' });
    const found: string[] = [];
    const screens = {
      month: '/',
      year: '/year',
      today: '/today',
      news: '/news',
      stocks: '/stocks',
      settings: '/settings',
      'settings-look': '/settings#sg-look',
      'settings-preferences': '/settings#sg-preferences',
      'settings-widgets': '/settings#sg-widgets',
      'settings-prayer': '/settings#sg-prayer',
      'settings-data': '/settings#sg-data',
      categories: '/settings/categories',
    };
    for (const [name, path] of Object.entries(screens)) {
      if (name === 'month') await secondMonth(page);
      await page.goto(path);
      await ready(page, design);
      if (name === 'month') {
        await expect(page.locator('[data-panel="chart"]')).toBeVisible();
        await expect(page.locator('.desk-entries-rate-row')).toBeVisible();
        await expect(page.getByText('rate pending', { exact: true })).toBeVisible();
      }
      const shows = SHOWS[name];
      if (shows) await expect(shows(page).first()).toBeVisible();
      // The default look's rail and grid change between the two usual widths.
      const widths = design === 'glassy' && name === 'month' ? [360, 768, 1024, 1280] : WIDTHS;
      await audit(page, name, found, undefined, THEMES, widths);
      await page.unroute('**/summary/year?*');
      if (name === 'year') {
        await page.getByRole('tab', { name: 'Line' }).click();
        await expect(page.locator('.desk-year-lines')).toBeVisible();
        await audit(page, 'year-lines', found);
        // The choice is remembered, and the later year screens are the bars.
        await page.getByRole('tab', { name: 'Bars' }).click();
      }
    }

    // One of every widget, opened: a phone shows them folded.
    const kinds = await mockEveryWidget(page, {
      cities: ['Tokyo', 'Kolkata'],
      dates: ['Flat renewal'],
    });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/today');
    await ready(page, design);
    await expect(page.getByTestId('widget-frame')).toHaveCount(kinds.length);
    for (const toggle of await page.getByTestId('widget-toggle').all()) await toggle.click();
    await expect(page.locator('.desk-widget-body:visible')).toHaveCount(kinds.length);
    await expect(page.getByText('Savers move cash')).toBeVisible();
    await audit(page, 'widgets', found);
    await page.unrouteAll();

    await page.goto('/');
    await ready(page, design);
    // `n` is only heard once MonthView is up.
    await expect(page.getByRole('button', { name: 'Add expense' }).first()).toBeVisible();
    await expect(page.getByTestId('tile-amount').first()).toBeVisible();
    await audit(page, 'add-dialog', found, async () => {
      await page.keyboard.press('n');
      await expect(page.getByRole('dialog', { name: 'Add expense' })).toBeVisible();
    });
    await page.goto('/settings/categories');
    await ready(page, design);
    await audit(page, 'menu', found, async () => {
      await page.locator('[aria-haspopup="menu"]').first().click();
      await expect(page.getByRole('menu')).toBeVisible();
    });
    expect(found).toEqual([]);

    // The month's other faces: over the whole budget, no budget at all, nothing spent.
    const headers = await csrfHeaders(page);
    const big = await page.request.post('/expenses', {
      headers,
      data: {
        description: 'New boiler',
        amount: { minor: 900_000, currency: 'USD' },
        date: new Date().toISOString().slice(0, 10),
        categoryId: null,
        paidWith: 'card',
        kind: 'one_off',
      },
    });
    expect(big.ok(), await big.text()).toBe(true);
    await page.goto('/');
    await ready(page, design);
    await expect(page.locator('.desk-tile-block--critical')).toBeVisible();
    await audit(page, 'month-over', found);
    const { categories } = (await (await page.request.get('/categories')).json()) as {
      categories: { id: string; budgetMinor: number | null }[];
    };
    for (const c of categories.filter((c) => c.budgetMinor !== null))
      await page.request.patch(`/categories/${c.id}`, { headers, data: { budgetMinor: null } });
    await page.goto('/');
    await ready(page, design);
    await expect(page.getByRole('link', { name: 'Set a budget' }).first()).toBeVisible();
    await audit(page, 'month-no-budget', found);
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('[');
    await ready(page, design);
    await expect(page.getByText('No expenses this month')).toBeVisible();
    await audit(page, 'month-empty', found);
    expect(found).toEqual([]);

    // Corners and spacing, each option once, on the screen with the most to lose.
    for (const data of [
      { corners: 'square', spacing: 'compact' },
      { corners: 'round', spacing: 'comfortable' },
    ]) {
      await setPrefs(page, data);
      for (const path of ['/', '/year']) {
        await page.goto(path);
        await ready(page, design);
        await expect(page.locator('html')).toHaveAttribute('data-corners', data.corners);
        // Comfortable is the designs' own spacing, so it sets nothing.
        if (data.spacing === 'compact')
          await expect(page.locator('html')).toHaveAttribute('data-spacing', 'compact');
        else await expect(page.locator('html')).not.toHaveAttribute('data-spacing', /./);
        await audit(
          page,
          `${data.corners}-${data.spacing}${path === '/' ? '-month' : '-year'}`,
          found,
        );
      }
    }
    expect(found).toEqual([]);

    await setPrefs(page, { corners: 'own', spacing: 'comfortable' });
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const theme of THEMES) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      for (const path of ['/', '/settings']) {
        await page.goto(path);
        await ready(page, design);
        await axeCheck(page);
      }
    }
  });
}

// A currency written in letters makes the longest figures; forced colours takes the design's paint.
for (const design of designs) {
  test(`${design} keeps a long sum whole and shows in forced colours`, async ({ page }) => {
    test.setTimeout(120_000);
    const who = email(`${design}-egp`);
    await signUpAndVerify(page, who, PASSWORD);
    setUserFlag(who, 'appearance.looks');
    await setPrefs(page, { design, theme: 'system', defaultCurrency: 'EGP' });
    const headers = await csrfHeaders(page);
    const post = async (url: string, data: object) => {
      const res = await page.request.post(url, { headers, data });
      expect(res.ok(), `${url} ${await res.text()}`).toBe(true);
      return res.json();
    };
    const { category } = (await post('/categories', {
      name: 'Flat and bills',
      colour: '#3a6ea5',
      budgetMinor: 150_000,
    })) as { category: { id: string } };
    await post('/expenses', {
      description: 'New boiler',
      amount: { minor: 10_177_064, currency: 'EGP' },
      date: new Date().toISOString().slice(0, 10),
      categoryId: category.id,
      paidWith: 'card',
      kind: 'one_off',
    });
    await page.goto('/');
    await ready(page, design);
    const figure = page.locator('.desk-tile-block--critical [data-testid="tile-amount"]');
    await expect(figure).toContainText('100,270.64');
    const found: string[] = [];
    const light = ['light'] as const;
    const widths = [360, 768, 1280];
    await audit(page, 'egp', found, undefined, light, widths);
    // Seven figures, without waiting for another currency's rows to be worked out.
    const shown = (await figure.textContent())!;
    // With the length Tile.vue fits the figure by, which it only works out for its own value.
    const show = (text: string) =>
      figure.evaluate((e: HTMLElement, value) => {
        e.textContent = value;
        e.style.setProperty('--chars', `${Math.max(...value.split(' ').map((r) => r.length))}`);
      }, text);
    await show('-CHF\u00a01,234,567.89');
    await audit(page, 'chf', found, undefined, light, widths);
    await show(shown);

    await page.emulateMedia({ forcedColors: 'active' });
    await audit(page, 'forced-month', found, undefined, light);
    await page.goto('/settings');
    await ready(page, design);
    await audit(page, 'forced-settings', found, undefined, light);
    expect(found).toEqual([]);
  });
}

test.describe('a chosen design', () => {
  test.skip(!designs.includes('ledger'), 'uses Ledger');

  test('looks the same picked live as after a reload', async ({ page }) => {
    test.setTimeout(90_000);
    await seed(page, 'order');
    await page.goto('/');
    await ready(page, 'glassy');
    await setPrefs(page, { design: 'ledger' });
    await page.goto('/');
    await ready(page, 'ledger');
    // After a reload the sheet is ahead of the route's styles; picked live it is behind them.
    for (const end of ['start', 'end'] as const) {
      await page.evaluate(async (where) => {
        const link = document.querySelector<HTMLLinkElement>('link[href*="ledger"]')!;
        const loaded = new Promise((done) => (link.onload = done));
        if (where === 'start') document.head.prepend(link);
        else document.head.append(link);
        await loaded;
      }, end);
      expect(await auditLook(page), `sheet at the ${end}`).toEqual([]);
      const radius = await page
        .locator('.desk-tile-block')
        .first()
        .evaluate((e) => getComputedStyle(e).borderTopLeftRadius);
      expect(radius, `sheet at the ${end}`).toBe('0px');
    }

    // Round corners stop at the top of the selected tab, or its underline bends into a crescent.
    await setPrefs(page, { corners: 'round' });
    await ready(page, 'ledger');
    await expect(page.locator('html')).toHaveAttribute('data-corners', 'round');
    const tab = page.locator('.desk-tab.selected').first();
    await expect(tab).toHaveCSS('border-bottom-left-radius', '0px');
    await expect(tab).not.toHaveCSS('border-top-left-radius', '0px');
  });

  test('is on before the app knows who is signed in', async ({ page }) => {
    await signUpAndVerify(page, email('boot'), PASSWORD);
    const me = (await (await page.request.get('/me')).json()) as { user: { email: string } };
    setUserFlag(me.user.email, 'appearance.looks');
    await setPrefs(page, { design: 'ledger' });
    await ready(page, 'ledger');
    // Without an answer App.vue can't put the look on; only main.ts's bootLook() can.
    let release!: () => void;
    const held = new Promise<void>((done) => (release = done));
    let asked = 0;
    await page.route(/\/(me|flags)$/, async (route) => {
      asked += 1;
      await held;
      await route.continue();
    });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-design', 'ledger');
    await expect.poll(() => asked).toBeGreaterThan(0);
    release();
    await ready(page, 'ledger');
  });

  test('is still drawn offline, from the service worker', async ({ page, context }) => {
    await signUpAndVerify(page, email('offline'), PASSWORD);
    const me = (await (await page.request.get('/me')).json()) as { user: { email: string } };
    setUserFlag(me.user.email, 'appearance.looks');
    await setPrefs(page, { design: 'ledger' });
    // Cookies are per host, so the session made on the dev server signs in the built app too.
    await page.goto(PREVIEW);
    await ready(page, 'ledger');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // now under the worker, which keeps the sheet as it passes
    await ready(page, 'ledger');
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-design', 'ledger');
    const sheets = () =>
      page.evaluate(() =>
        [...document.styleSheets].some(
          (s) => s.href?.includes('/assets/designs/ledger-') && s.cssRules.length > 0,
        ),
      );
    expect(await sheets()).toBe(true);
    await context.setOffline(false);
  });
});

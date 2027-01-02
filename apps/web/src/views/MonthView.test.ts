import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, defineComponent, h, nextTick } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import MonthView from './MonthView.vue';
import { currentMonth, useExpensesStore } from '../stores/expenses.js';
import { showDesign } from '../looks/registry.js';

vi.mock('../components/widgets/WidgetStrip.vue', () => ({
  __esModule: true,
  default: Object.assign(
    (props: { page: string }) =>
      h('div', { 'data-testid': 'widget-strip-mount', 'data-page': props.page }),
    { props: ['page'] },
  ),
}));
const forecastLoad = vi.hoisted(() => vi.fn());
const queue = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));
vi.mock('../components/ForecastTile.vue', () => ({
  __esModule: true,
  default: defineComponent({
    props: ['month'],
    setup(props, { expose }) {
      expose({ load: forecastLoad });
      return () => h('div', { 'data-testid': 'forecast-stub', 'data-month': props.month });
    },
  }),
}));
vi.mock('../offline/queue.js', () => ({
  list: async () => queue.rows,
  discard: async () => {},
  retry: async () => {},
  flushWhenOnline: async () => {},
  estimatedTotal: () => 0,
}));
const money = vi.hoisted(() => ({
  spent: 1234,
  budgeted: 5000,
  remaining: 3766,
  catSpent: 1234,
  many: false,
  rows: null as Record<string, unknown>[] | null,
  /** A month longer than one page: what `?cursor=` answers, or 'fail'. */
  nextPage: null as Record<string, unknown>[] | 'fail' | null,
  budgetMode: 'mixed' as 'mixed' | 'none' | 'all',
}));

vi.mock('../api/client.js', () => ({
  ApiError: class extends Error {},
  apiFetch: vi.fn(async (path: string) => {
    if (path.includes('cursor=')) {
      if (money.nextPage === 'fail') throw new Error('offline');
      return { expenses: money.nextPage, nextCursor: null };
    }
    if (path.startsWith('/expenses'))
      return {
        nextCursor: money.nextPage ? 'c' : null,
        expenses:
          money.rows ??
          Array.from({ length: money.many ? 10 : 1 }, (_, i) => ({
            id: `e${i + 1}`,
            description: i === 0 ? 'Shop' : `Item ${i + 1}`,
            // newest first by index, so the sorted list keeps the insertion order tests assume
            date: i === 0 ? '2026-10-02' : `2026-09-${30 - i}`,
            categoryId: 'c1',
            amountOriginal: 1234,
            currencyOriginal: 'GBP',
          })),
        summary: {
          month: new URL(path, 'http://desk').searchParams.get('month'),
          currency: 'GBP',
          spent: money.spent,
          budgeted: money.budgeted,
          remaining: money.remaining,
          pendingRates: 0,
          byCategory: [
            {
              categoryId: 'c1',
              spent: money.catSpent,
              budget: money.budgetMode === 'none' ? null : 5000,
              overBudget: money.catSpent > 5000,
            },
            {
              categoryId: 'c2',
              spent: 500,
              budget: money.budgetMode === 'all' ? 800 : null,
              overBudget: false,
            },
            {
              categoryId: 'c3',
              spent: 500,
              budget: money.budgetMode === 'all' ? 800 : null,
              overBudget: false,
            },
          ],
        },
      };
    if (path === '/widgets?page=month') return { widgets: [], limit: 8, temperatureUnit: 'C' };
    if (path === '/widgets/types') return { types: [] };
    if (path === '/categories')
      return {
        categories: [
          { id: 'c1', name: 'Groceries' },
          { id: 'c2', name: 'Travel' },
          { id: 'c3', name: 'Books' },
        ],
      };
    if (path.startsWith('/summary/year'))
      return {
        months: [
          { month: '2026-09', spent: 900 },
          { month: '2026-10', spent: 1234 },
        ],
      };
    return { months: [] };
  }),
}));

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  await nextTick();
};

describe('MonthView expense delete confirms in the app, never with window.confirm', () => {
  let app: ReturnType<typeof createApp> | undefined;
  let confirmSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(async () => {
    vi.mocked((await import('../api/client.js')).apiFetch).mockClear();
    confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => {
      throw new Error('window.confirm must not be called');
    });
  });
  afterEach(() => {
    app?.unmount();
    document.body.innerHTML = '';
    confirmSpy.mockRestore();
  });

  async function mountView() {
    setActivePinia(createPinia());
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: MonthView }],
    });
    app = createApp(MonthView);
    app.use(router).use(createPinia());
    document.querySelector('#top-bar-actions')?.remove();
    const bar = document.createElement('div');
    bar.id = 'top-bar-actions';
    document.body.appendChild(bar);
    const el = document.createElement('div');
    document.body.appendChild(el);
    await router.push('/');
    app.mount(el);
    await flush();
    return el;
  }
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

  describe('the budget ring', () => {
    const ring = (el: Element) => el.querySelector('.desk-tile--primary svg.desk-budget-ring');
    const dash = (el: Element) =>
      ring(el)!.querySelector('.desk-budget-ring-spent')!.getAttribute('stroke-dasharray');
    afterEach(() => {
      showDesign('glassy');
      Object.assign(money, { spent: 1234, budgeted: 5000, remaining: 3766 });
    });

    it('is drawn only by a design that has one, decorative', async () => {
      expect(ring(await mountView())).toBeNull();
      showDesign('focus');
      await nextTick();
      const el = document.body;
      expect(ring(el)!.getAttribute('aria-hidden')).toBe('true');
      expect(dash(el)).toBe('24.68 100');
      expect(ring(el)!.classList.contains('desk-budget-ring--over')).toBe(false);
    });

    it('is full and critical over budget, and the words still say so', async () => {
      Object.assign(money, { spent: 6000, remaining: -1000 });
      showDesign('instruments');
      const el = await mountView();
      expect(dash(el)).toBe('100 100');
      expect(ring(el)!.classList.contains('desk-budget-ring--over')).toBe(true);
      expect(el.querySelector('.desk-tile--primary')!.textContent).toContain('over the budget');
    });

    // A design's round dial sets a long sum smaller, or it breaks inside the number.
    it('marks a long sum on the tile, and only a long one', async () => {
      const marked = (el: Element) => el.querySelector('.desk-tile--primary[data-long]');
      expect(marked(await mountView())).toBeNull();
      app!.unmount();
      document.body.innerHTML = '';
      Object.assign(money, { budgeted: 200000000, remaining: 123456789 });
      expect(marked(await mountView())).not.toBeNull();
    });

    it('is not there without a budget', async () => {
      Object.assign(money, { budgeted: 0, remaining: 0 });
      showDesign('focus');
      expect(ring(await mountView())).toBeNull();
    });
  });
  describe('the month calendar', () => {
    const month = currentMonth();
    const row = (id: string, day: string, amountDefault: number | null) => ({
      id,
      description: id,
      date: `${month}-${day}`,
      categoryId: 'c1',
      amountOriginal: 500,
      amountDefault,
      currencyOriginal: 'EUR',
    });
    const calendar = () => document.querySelector('.desk-month-calendar table');
    const day = (n: number) =>
      [...document.querySelectorAll('.desk-month-calendar td[data-date]')][n - 1]!;
    const words = (n: number) => day(n).querySelector('.desk-calendar-words')!.textContent!.trim();
    // The first compile of the lazy chunk outlasts waitFor under a full run.
    beforeAll(() => import('../components/MonthCalendar.vue'), 60_000);
    async function mountCalendar() {
      showDesign('calendar');
      await mountView();
      await vi.waitFor(() => expect(calendar()).not.toBeNull());
      await flush();
    }
    afterEach(() => {
      showDesign('glassy');
      Object.assign(money, { rows: null, nextPage: null });
    });

    it('is in the page only under the Calendar design', async () => {
      const el = await mountView();
      expect(el.querySelector('.desk-month-calendar')).toBeNull();
      showDesign('calendar');
      await vi.waitFor(() => expect(calendar()).not.toBeNull());
    });

    it('shows each day its total, in words too, with a pending rate left out and said', async () => {
      money.rows = [row('a', '01', 1234), row('b', '01', null), row('c', '02', 100000)];
      await mountCalendar();
      expect(calendar()!.querySelectorAll('thead th')).toHaveLength(7);
      expect(calendar()!.querySelector('thead th')!.getAttribute('abbr')).toBe('Monday');
      expect(words(1)).toContain('£12.34 GBP');
      expect(words(1)).toContain('1 rate pending, not in the total');
      expect(words(2)).toContain('£1,000.00 GBP');
      expect(day(2).getAttribute('data-step')).toBe('5');
      expect(day(2).querySelector('.desk-calendar-figure')!.textContent).toBe('1K');
      expect(document.querySelector('.desk-calendar-note')!.textContent).toContain(
        '1 rate pending is left out',
      );
    });

    it('marks the day of an entry waiting to sync', async () => {
      queue.rows = [
        {
          id: 'q1',
          status: 'pending',
          input: {
            date: `${month}-01`,
            description: 'Bus',
            amount: { minor: 100, currency: 'GBP' },
          },
        },
      ];
      await mountCalendar();
      expect(words(1)).toContain('1 entry waiting to sync, not in the total');
      queue.rows = [];
    });

    it('totals a month that is longer than one page', async () => {
      money.rows = [row('a', '01', 1000)];
      money.nextPage = [row('z', '01', 234), row('a', '01', 1000)];
      await mountCalendar();
      expect(words(1)).toContain('£12.34 GBP');
    });

    it('shows no totals rather than short ones when a page fails', async () => {
      money.rows = [row('a', '01', 1000)];
      money.nextPage = 'fail';
      await mountCalendar();
      expect(document.querySelector('.desk-calendar-note')!.textContent).toContain(
        'could not be loaded',
      );
      expect(day(1).querySelector('.desk-calendar-figure')).toBeNull();
      money.nextPage = [row('z', '01', 234)];
      document.querySelector<HTMLButtonElement>('.desk-calendar-note button')!.click();
      await flush();
      expect(words(1)).toContain('£12.34 GBP');
    });
  });

  const inDialog = (label: string) =>
    [...(dialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
      (b) => b.textContent?.trim() === label,
    );
  const deleteCalls = async () => {
    const { apiFetch } = await import('../api/client.js');
    return vi
      .mocked(apiFetch)
      .mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'DELETE');
  };

  it('Delete opens a dialog that says it goes to the Bin; only its Delete button deletes', async () => {
    const el = await mountView();
    el.querySelector<HTMLButtonElement>('button[aria-label="Delete"]')!.click();
    await flush();
    expect(dialog()?.textContent).toContain('Shop');
    expect(dialog()?.textContent).toContain('Bin');
    expect(await deleteCalls()).toHaveLength(0);
    inDialog('Delete')!.click();
    await flush();
    const calls = await deleteCalls();
    expect(calls).toHaveLength(1);
    expect(String(calls[0]![0])).toContain('/expenses/e1');
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('Cancel deletes nothing', async () => {
    const el = await mountView();
    el.querySelector<HTMLButtonElement>('button[aria-label="Delete"]')!.click();
    await flush();
    inDialog('Cancel')!.click();
    // The dialog closes asynchronously; one fixed flush was too short on slower CI runners.
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(await deleteCalls()).toHaveLength(0);
  });
});

describe('MonthView category rows (T032)', () => {
  let app: ReturnType<typeof createApp> | undefined;
  beforeEach(() =>
    Object.assign(money, {
      spent: 1234,
      budgeted: 5000,
      remaining: 3766,
      catSpent: 1234,
      many: false,
      rows: null,
      budgetMode: 'mixed',
    }),
  );
  afterEach(() => app?.unmount());

  async function mount() {
    setActivePinia(createPinia());
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: MonthView },
        { path: '/settings/categories', component: { template: '<div />' } },
      ],
    });
    app = createApp(MonthView);
    app.use(router).use(createPinia());
    document.querySelector('#top-bar-actions')?.remove();
    const bar = document.createElement('div');
    bar.id = 'top-bar-actions';
    document.body.appendChild(bar);
    const el = document.createElement('div');
    document.body.appendChild(el);
    await router.push('/');
    app.mount(el);
    await flush();
    return el;
  }

  it('departure tile with no budget says so, links to set one, and never shows a negative left', async () => {
    Object.assign(money, { budgeted: 0, remaining: -1234 });
    const el = await mount();
    const tile = el.querySelector('[data-tile]')!;
    expect(tile.textContent).toContain('No budget set');
    expect(tile.textContent).not.toMatch(/-£|over/i);
    expect(tile.querySelector('a')?.getAttribute('href')).toBe('/settings/categories');
  });

  it('no-budget hero prints its words in the words style, not as a Display figure (T048)', async () => {
    Object.assign(money, { budgeted: 0, remaining: 0 });
    const el = await mount();
    const fig = el.querySelector('[data-tile-primary="figure"]')!;
    expect(fig.textContent).toBe('No budget set');
    expect(fig.classList.contains('desk-tile-value--words')).toBe(true);
  });

  it('Category budgets and Recent entries are labels inside their glass panels (T048)', async () => {
    const el = await mount();
    for (const [panel, name] of [
      ['categories', 'Category budgets'],
      ['entries', 'Recent entries'],
    ] as const) {
      const h = el.querySelector(`[data-panel="${panel}"] .desk-panel-frame-flap h3`);
      expect(h?.textContent).toBe(name);
    }
  });

  it('entry rows carry the date in the item subline for phone width (T049)', async () => {
    const el = await mount();
    const sub = el.querySelector('[data-panel="entries"] tbody .desk-item > .desk-item-date');
    expect(sub?.textContent).toMatch(/2/);
    expect(el.querySelector('[data-panel="entries"] tbody .desk-item-cat')?.textContent).toContain(
      'Groceries',
    );
  });

  it('departure tile over budget: label, red minus figure and the word over', async () => {
    Object.assign(money, { budgeted: 1000, remaining: -234 });
    const el = await mount();
    const tile = el.querySelector('[data-tile]')!;
    expect(tile.querySelector('.desk-tile-label')?.textContent).toBe('Over budget this month');
    const fig = tile.querySelector('[data-tile-primary="figure"]')!;
    expect(fig.textContent).toMatch(/^-£2\.34/);
    expect(fig.classList.contains('desk-tile-value--critical')).toBe(true);
    expect(tile.textContent).toMatch(/over/);
  });

  it('departure tile under budget keeps its label', async () => {
    const el = await mount();
    const tile = el.querySelector('[data-tile]')!;
    expect(tile.querySelector('.desk-tile-label')?.textContent).toBe('Left this month');
  });

  it('shows the category bars by default with the table one tab away, not stacked', async () => {
    const el = await mount();
    expect(el.querySelector('.desk-category-bars-row')).not.toBeNull();
    expect(el.querySelector('table[aria-label="Spending by category"], table')).not.toBeNull();
    const tabsIn = '[data-panel="categories"] [role="tab"]';
    const tabs = [...el.querySelectorAll(tabsIn)].map((t) => t.textContent?.trim());
    expect(tabs).toEqual(['Bars', 'Table']);
    expect(el.querySelectorAll('[data-panel="categories"] table')).toHaveLength(0);
    (el.querySelectorAll(tabsIn)[1] as HTMLElement).click();
    await flush();
    expect(el.querySelector('[data-panel="categories"] table')).not.toBeNull();
    expect(el.querySelector('.desk-category-bars-row')).toBeNull();
  });

  it('puts Entries beside a column of chart, forecast and category budgets (ADR-0008)', async () => {
    const el = await mount();
    const row = el.querySelector('.desk-month-view-columns')!;
    expect(row.classList.contains('board-grid')).toBe(false);
    const panels = [...row.querySelectorAll('[data-panel]')].map((p) =>
      p.getAttribute('data-panel'),
    );
    expect(panels).toEqual(['entries', 'chart', 'categories']);
  });

  it('lays out by grid breakpoints: hero beside stats from 768, two columns from 1024', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/views/MonthView.vue', 'utf8');
    expect(src).toContain('@media (min-width: 768px)');
    expect(src).toContain('@media (min-width: 1024px)');
    expect(src).not.toContain('auto-fit');
  });

  it('the row checkbox input is the whole target (44px on phones, 24px from 1024) with a drawn 20px box', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/views/MonthView.vue', 'utf8');
    const el = await mount();
    expect(
      el.querySelector(
        'label.desk-entries-check-wrap > input.desk-entries-check + .desk-entries-box',
      ),
    ).not.toBeNull();
    const input = /\.desk-entries-check \{([^}]*)\}/.exec(src)![1]!;
    expect(input).toContain('appearance: none');
    expect(input).toContain('inset: 0');
    expect(input).toContain('background: transparent');
    const box = /\.desk-entries-box \{([^}]*)\}/.exec(src)![1]!;
    expect(box).toMatch(/border: 1px solid color-mix\(/);
    expect(box).toContain('background: transparent');
    expect(box).toContain('var(--space-5)');
    expect(
      /\.desk-entries-check:checked \+ \.desk-entries-box \{([^}]*)\}/.exec(src)![1],
    ).toContain('var(--color-accent)');
    expect(src).toMatch(/\.desk-entries-check:checked \+ \.desk-entries-box::after/);
    expect(src).toMatch(/\.desk-entries-check:focus-visible \+ \.desk-entries-box/);
    expect(/\.desk-entries-check-wrap \{([^}]*)\}/.exec(src)![1]).toContain('var(--target-min)');
    const wide = /@media \(min-width: 1024px\) \{\s*\.desk-entries-check-wrap \{([^}]*)\}/.exec(
      src,
    )![1]!;
    expect(wide).toContain('inline-size: var(--space-6)');
    expect(wide).toContain('block-size: var(--space-6)');
  });

  it('the hero tile keeps its label on top and drops the figure and note to the bottom', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/views/MonthView.vue', 'utf8');
    expect(src).toMatch(
      /\.desk-tile--primary :deep\(\.desk-tile-value\) \{[^}]*margin-block-start: auto/,
    );
  });

  it('keeps the page gutters the other screens keep (the shell only insets for the nav)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/views/MonthView.vue', 'utf8');
    expect(src).toMatch(
      /\.desk-month-view \{[^}]*padding: var\(--space-4\) var\(--gutter-fluid\)/s,
    );
  });

  it('greets in the greeting row with a paragraph, not a heading, and no in-page h1', async () => {
    const el = await mount();
    const row = el.querySelector('.desk-month-view-hello')!;
    expect(el.querySelector('h1')).toBeNull();
    expect(row.querySelector('h2')).toBeNull();
    expect(row.querySelector('p')?.textContent).toBe('Good morning');
    expect(row.textContent).toMatch(/spending overview for .*\d{4}/);
  });

  it('puts the month switcher and Add expense in the top bar actions, label as "Nov 2026"', async () => {
    const el = await mount();
    const actions = document.querySelector('#top-bar-actions')!;
    expect(
      el.querySelector('.desk-month-view-hello')!.querySelector('.desk-month-switcher'),
    ).toBeNull();
    expect(actions.querySelector('button[aria-label="Previous month"]')).not.toBeNull();
    expect(actions.querySelector('button[aria-label="Next month"]')).not.toBeNull();
    expect(actions.querySelector('.desk-month-label')?.textContent).toMatch(
      /^[A-Z][a-z]{2} \d{4}$/,
    );
    const add = [...actions.querySelectorAll('button')].find(
      (b) => b.textContent?.replace(/\s*n$/, '').trim() === 'Add expense',
    )!;
    expect(add).toBeTruthy();
    add.click();
    await flush();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('hides the top-bar Add below 1024px (the bottom bar carries it)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/views/MonthView.vue', 'utf8');
    expect(src).toMatch(
      /@media \(max-width: 1023px\)[^{]*\{[^}]*desk-topbar-add[^}]*display:\s*none/s,
    );
  });

  it('the departure tile is the only filled tile, ahead of four stat tiles', async () => {
    const el = await mount();
    const filled = el.querySelectorAll('.desk-tile-block--filled');
    expect(filled).toHaveLength(1);
    expect(filled[0]!.querySelector('.desk-tile-label')?.textContent).toBe('Left this month');
    expect(filled[0]!.textContent).not.toMatch(/% of budget used/);
    expect(filled[0]!.querySelector('[role="img"]')).toBeNull();
    const labels = [
      ...el.querySelectorAll('.desk-month-view-stats [data-tile] .desk-tile-label'),
    ].map((l) => l.textContent);
    expect(labels).toEqual(['Spent this month', 'Daily average', 'Entries', 'Over budget']);
    expect(el.querySelectorAll('.desk-month-view-stats .desk-tile-block--filled')).toHaveLength(0);
  });

  it('says in words how many categories are over and by how much; no banner when none', async () => {
    let el = await mount();
    expect(el.querySelector('[data-testid="over-banner"]')).toBeNull();
    app?.unmount();
    money.catSpent = 6000;
    el = await mount();
    const banner = el.querySelector('[data-testid="over-banner"]')!;
    expect(banner.textContent).toMatch(/1 category over budget/);
    expect(banner.textContent).toContain('£10.00');
    const over = [...el.querySelectorAll('.desk-month-view-stats [data-tile]')].at(-1)!;
    expect(over.textContent).toMatch(/1 category/);
    expect(over.querySelector('.desk-tile-value--critical')).not.toBeNull();
  });

  it('spend by month keeps its table one tab away', async () => {
    const el = await mount();
    const chart = el.querySelector('[data-testid="trend-sparkline"]')!;
    expect(chart.querySelector('table')).toBeNull();
    const tab = [...chart.querySelectorAll('[role="tab"]')].find(
      (t) => t.textContent?.trim() === 'Table',
    );
    (tab as HTMLElement).click();
    await flush();
    expect(chart.querySelector('table')?.textContent).toContain('2026-09');
  });

  it('truncates recent entries and keeps every entry reachable through View all', async () => {
    money.many = true;
    const el = await mount();
    expect(el.querySelectorAll('[data-panel="entries"] tbody tr')).toHaveLength(8);
    const all = [...el.querySelectorAll('[data-panel="entries"] button')].find((b) =>
      /View all 10 entries/.test(b.textContent ?? ''),
    ) as HTMLElement;
    all.click();
    await flush();
    expect(el.querySelectorAll('[data-panel="entries"] tbody tr')).toHaveLength(10);
  });

  it('starts the widget requests on mount, before the strip mounts', async () => {
    const { apiFetch } = await import('../api/client.js');
    vi.mocked(apiFetch).mockClear();
    await mount();
    const paths = vi.mocked(apiFetch).mock.calls.map((c) => c[0]);
    expect(paths.filter((p) => p === '/widgets?page=month')).toHaveLength(1);
    expect(paths.filter((p) => p === '/widgets/types')).toHaveLength(1);
  });

  it('mounts the widget strip directly after the greeting row, before the tiles', async () => {
    const el = await mount();
    const hello = el.querySelector('.desk-month-view-hello')!;
    const strip = el.querySelector('[data-testid="widget-strip-mount"]')!;
    const bento = el.querySelector('.desk-month-view-bento')!;
    expect(strip.getAttribute('data-page')).toBe('month');
    expect(hello.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(strip.compareDocumentPosition(bento) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('month switcher uses SVG chevrons, not text glyphs', async () => {
    await mount();
    const prev = document.querySelector('button[aria-label="Previous month"]')!;
    expect(prev.querySelector('svg path')?.getAttribute('d')).toBe('M10 3 5 8l5 5');
    expect(prev.textContent?.trim()).toBe('');
    const next = document.querySelector('button[aria-label="Next month"]')!;
    expect(next.querySelector('svg path')?.getAttribute('d')).toBe('m6 3 5 5-5 5');
  });

  it('prints the currency once per amount (regression: "£12.34 GBP GBP")', async () => {
    const el = await mount();
    const rows = [...el.querySelectorAll('.desk-category-bars-row')];
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row.textContent).not.toMatch(/GBP\s*GBP/);
    expect(rows[0]!.textContent).toMatch(/£12\.34 GBP\s*\/\s*£50\.00 GBP/);
    expect(rows[1]!.textContent).toMatch(/£5\.00 GBP/);
    // Equal spend never swaps between runs: ordered by spend, then name (Books before Travel).
    expect(rows.map((r) => /Groceries|Books|Travel/.exec(r.textContent ?? '')?.[0])).toEqual([
      'Groceries',
      'Books',
      'Travel',
    ]);
  });

  describe('BUG-010 entries order', () => {
    const row = (n: number, date: string, amount = 1000 + n) => ({
      id: `s${String(n).padStart(2, '0')}`,
      description: `Row ${n}`,
      date,
      categoryId: 'c1',
      amountOriginal: amount,
      amountDefault: amount,
      currencyOriginal: 'GBP',
    });
    const names = (el: Element) =>
      [...el.querySelectorAll('[data-panel="entries"] tbody .desk-item-name')].map(
        (n) => n.textContent,
      );
    beforeEach(() => localStorage.removeItem('desk.entries.order'));
    afterEach(() => {
      localStorage.removeItem('desk.entries.order');
      vi.unstubAllGlobals();
    });

    it('lists entries added out of date order newest date first (FR-010.1)', async () => {
      money.rows = [row(1, '2026-10-05'), row(2, '2026-10-20'), row(3, '2026-10-12')];
      expect(names(await mount())).toEqual(['Row 2', 'Row 3', 'Row 1']);
    });

    it('orders after the filters and before the shown slice (FR-010.5)', async () => {
      // Row n is dated day n, inserted oldest first: the 8 shown must be the newest 8.
      money.rows = Array.from({ length: 10 }, (_, i) =>
        row(i + 1, `2026-10-${String(i + 1).padStart(2, '0')}`),
      );
      const el = await mount();
      expect(names(el)).toEqual([10, 9, 8, 7, 6, 5, 4, 3].map((n) => `Row ${n}`));
      [...el.querySelectorAll('[data-panel="entries"] button')]
        .find((b) => /View all 10 entries/.test(b.textContent ?? ''))!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await flush();
      expect(names(el)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => `Row ${n}`));
    });

    it('reads a stored order on mount, writes it on change, and ignores an invalid value (FR-010.4)', async () => {
      money.rows = [
        row(1, '2026-10-05', 300),
        row(2, '2026-10-20', 100),
        row(3, '2026-10-12', 200),
      ];
      localStorage.setItem('desk.entries.order', 'amount-asc');
      let el = await mount();
      expect(names(el)).toEqual(['Row 2', 'Row 3', 'Row 1']);
      const amountHead = [...el.querySelectorAll<HTMLElement>('th[aria-sort]')].find((t) =>
        /Amount/.test(t.textContent ?? ''),
      )!;
      expect(amountHead.getAttribute('aria-sort')).toBe('ascending');
      amountHead.querySelector('button')!.click(); // current column flips to descending
      await flush();
      expect(localStorage.getItem('desk.entries.order')).toBe('amount-desc');
      expect(names(el)).toEqual(['Row 1', 'Row 3', 'Row 2']);
      app?.unmount();
      localStorage.setItem('desk.entries.order', 'sideways');
      el = await mount();
      expect(names(el)).toEqual(['Row 2', 'Row 3', 'Row 1']);
    });

    it('below 480 px a labelled Sort select drives the same order; from 480 there is none (FR-010.3)', async () => {
      money.rows = [
        row(1, '2026-10-05', 300),
        row(2, '2026-10-20', 100),
        row(3, '2026-10-12', 200),
      ];
      const at = (width: number) =>
        vi.stubGlobal('matchMedia', (q: string) => ({
          matches:
            Number(/min-width: (\d+)px/.exec(q)?.[1]) <= width &&
            !(width > Number(/max-width: ([\d.]+)px/.exec(q)?.[1])),
          addEventListener: () => {},
          removeEventListener: () => {},
        }));
      at(360);
      let el = await mount();
      const sort = [...el.querySelectorAll('label')]
        .find((l) => l.querySelector('.desk-field-label')?.textContent === 'Sort')!
        .querySelector('select')!;
      expect([...sort.options].map((o) => o.textContent?.trim())).toEqual([
        'Newest first',
        'Oldest first',
        'Largest first',
        'Smallest first',
      ]);
      sort.value = 'amount-desc';
      sort.dispatchEvent(new Event('change'));
      await flush();
      expect(names(el)).toEqual(['Row 1', 'Row 3', 'Row 2']);
      expect(localStorage.getItem('desk.entries.order')).toBe('amount-desc');
      app?.unmount();
      at(600);
      el = await mount();
      expect(el.textContent).not.toContain('Newest first');
    });

    it('the Sort select follows the 480 px query alone, whatever the 768 px one says', async () => {
      const only = (matching: number[]) =>
        vi.stubGlobal('matchMedia', (q: string) => ({
          matches: matching.includes(Number(/min-width: (\d+)px/.exec(q)?.[1])),
          addEventListener: () => {},
          removeEventListener: () => {},
        }));
      only([768]); // 480 does not match: date column hidden, so the select shows
      let el = await mount();
      expect(el.textContent).toContain('Newest first');
      app?.unmount();
      only([480]); // 480 matches, 768 does not: date column shown, no select
      el = await mount();
      expect(el.textContent).not.toContain('Newest first');
    });

    it('blocked storage on read: mounts newest first', async () => {
      money.rows = [row(1, '2026-10-05'), row(2, '2026-10-20'), row(3, '2026-10-12')];
      const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      try {
        expect(names(await mount())).toEqual(['Row 2', 'Row 3', 'Row 1']);
      } finally {
        spy.mockRestore();
      }
    });

    it('blocked storage on write: changing the order still re-sorts and nothing throws', async () => {
      money.rows = [
        row(1, '2026-10-05', 300),
        row(2, '2026-10-20', 100),
        row(3, '2026-10-12', 200),
      ];
      const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      try {
        const el = await mount();
        const amountHead = [...el.querySelectorAll<HTMLElement>('th[aria-sort]')].find((t) =>
          /Amount/.test(t.textContent ?? ''),
        )!;
        amountHead.querySelector('button')!.click();
        await flush();
        expect(names(el)).toHaveLength(3);
        expect(names(el)).not.toEqual(['Row 2', 'Row 3', 'Row 1']);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('spec 005 month view', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-10-20T12:00:00Z'));
    });
    afterEach(() => vi.useRealTimers());

    const tileOf = (el: Element) => el.querySelector('[data-tile]')!;
    const rows = (el: Element) => [
      ...el.querySelectorAll(
        '[data-panel="entries"] tbody tr:not(.desk-entries-none):not(.desk-entries-rate-row)',
      ),
    ];
    const type = async (input: HTMLInputElement, v: string) => {
      input.value = v;
      input.dispatchEvent(new Event('input'));
      await flush();
    };
    const field = (el: Element, label: string) =>
      [...el.querySelectorAll('label')]
        .find((l) => l.querySelector('.desk-field-label')?.textContent === label)!
        .querySelector('input, select') as HTMLInputElement & HTMLSelectElement;
    const confirmDelete = async () => {
      [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
        .find((b) => b.textContent?.trim() === 'Delete')!
        .click();
      await flush();
    };
    const calls = async (method: string) => {
      const { apiFetch } = await import('../api/client.js');
      return vi
        .mocked(apiFetch)
        .mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === method)
        .map(([path]) => String(path));
    };

    it('C1 hero says how much per day for how many days, with the code, and no usage line', async () => {
      Object.assign(money, { remaining: 30000, spent: 20000, budgeted: 50000 });
      const el = await mount();
      const tile = tileOf(el);
      expect(tile.textContent).toContain('£25.00 GBP a day for 12 days');
      expect(tile.querySelector('[data-tile-primary="figure"]')!.textContent).toBe('£300.00 GBP');
      expect(tile.textContent).not.toContain('% of budget used');
      expect(tile.textContent).not.toMatch(/spent/i);
    });

    it('C1 pluralises the last day and shows nothing per day when over budget or in another month', async () => {
      vi.setSystemTime(new Date('2026-10-31T12:00:00Z'));
      Object.assign(money, { remaining: 30000, spent: 20000, budgeted: 50000 });
      let el = await mount();
      expect(tileOf(el).textContent).toContain('a day for 1 day');
      expect(tileOf(el).textContent).not.toContain('1 days');
      // another month: the day count is relative to now, so no note
      document.querySelector<HTMLElement>('button[aria-label="Previous month"]')!.click();
      await flush();
      expect(tileOf(el).textContent).not.toContain('a day');
      app?.unmount();
      Object.assign(money, { remaining: -234, spent: 1234, budgeted: 1000 });
      el = await mount();
      expect(tileOf(el).textContent).not.toContain('a day');
    });

    const eur = (over: Record<string, unknown> = {}) => ({
      id: 'f1',
      description: 'Hotel',
      date: '2026-10-12',
      categoryId: 'c1',
      amountOriginal: 2000,
      currencyOriginal: 'EUR',
      amountDefault: 1720,
      rateToDefault: '0.86',
      rateDate: '2026-10-12',
      rateSource: 'ecb',
      rateOverridden: false,
      ...over,
    });
    const gbp = {
      ...eur(),
      id: 'g1',
      description: 'Tea',
      currencyOriginal: 'GBP',
      date: '2026-10-11',
      amountDefault: 2000,
    };

    const rateRowOf = (tr: Element) => {
      const next = tr.nextElementSibling;
      return next?.classList.contains('desk-entries-rate-row') ? next : null;
    };

    it('C2 a converted row is followed by a full-width rate row: rate, its date and source; a home row has none', async () => {
      money.rows = [eur(), gbp];
      const el = await mount();
      const [conv, home] = rows(el);
      expect(conv!.classList.contains('desk-entries-converted')).toBe(true);
      const rateRow = rateRowOf(conv!)!;
      expect(rateRow.classList.contains('desk-entries-converted')).toBe(true);
      const cell = rateRow.querySelector('td')!;
      expect(Number(cell.getAttribute('colspan'))).toBeGreaterThanOrEqual(3);
      expect(rateRow.querySelector('input, button, a, [tabindex]')).toBeNull();
      const line = rateRow.querySelector('.desk-item-rate')!.textContent!;
      expect(line).toContain('1 EUR = 0.86 GBP');
      expect(line).toMatch(/rate of /);
      expect(line).toContain('ECB');
      expect(line).not.toContain('€20.00');
      expect(line).not.toContain('manual rate');
      expect(rateRow.querySelector('.desk-item-rate')!.hasAttribute('title')).toBe(false);
      // Read with the entry: the name points at the line.
      const id = rateRow.querySelector('.desk-item-rate')!.id;
      expect(id).not.toBe('');
      expect(conv!.querySelector('.desk-item-name')!.getAttribute('aria-describedby')).toBe(id);
      expect(home!.classList.contains('desk-entries-converted')).toBe(false);
      expect(rateRowOf(home!)).toBeNull();
    });

    it('C2 the item name carries its full text as a title, so an ellipsis never hides it', async () => {
      money.rows = [eur()];
      const el = await mount();
      const name = rows(el)[0]!.querySelector('.desk-item-name')!;
      expect(name.getAttribute('title')).toBe('Hotel');
    });

    it('C2 the rate row spans only the columns the board shows: 3 on a phone, 4 from 480, 5 from 768', async () => {
      const cols = async (width: number) => {
        vi.stubGlobal('matchMedia', (q: string) => ({
          matches:
            Number(/min-width: (\d+)px/.exec(q)?.[1]) <= width &&
            !(width > Number(/max-width: ([\d.]+)px/.exec(q)?.[1])),
          addEventListener: () => {},
          removeEventListener: () => {},
        }));
        money.rows = [eur()];
        const el = await mount();
        const colspan = rateRowOf(rows(el)[0]!)!.querySelector('td')!.getAttribute('colspan');
        app?.unmount();
        return colspan;
      };
      expect(await cols(360)).toBe('3');
      expect(await cols(600)).toBe('4');
      expect(await cols(1100)).toBe('4');
      expect(await cols(1280)).toBe('5');
      vi.unstubAllGlobals();
    });

    it('C2 says manual rate when overridden; a pending rate keeps its word, with no rate row', async () => {
      money.rows = [
        eur({ rateOverridden: true, rateSource: 'manual' }),
        eur({
          id: 'f2',
          description: 'Pending',
          date: '2026-10-11',
          amountDefault: null,
          rateToDefault: null,
        }),
      ];
      const el = await mount();
      const [manual, pending] = rows(el);
      expect(rateRowOf(manual!)!.textContent).toContain('manual rate');
      expect(rateRowOf(pending!)).toBeNull();
      expect(pending!.textContent).toContain('rate pending');
    });

    it('C2 an overridden rate (source "user", as the API stores it) says manual rate once, not "user"', async () => {
      money.rows = [eur({ rateOverridden: true, rateSource: 'user' })];
      const el = await mount();
      const line = rateRowOf(rows(el)[0]!)!.textContent!;
      expect(line).toContain('manual rate');
      expect(line).not.toMatch(/\buser\b/);
    });

    it('C2 the rate row wraps rather than ellipsising and shares the entry row tint without a rule', async () => {
      const { readFileSync } = await import('node:fs');
      const src = readFileSync('src/views/MonthView.vue', 'utf8');
      const rule = /\.desk-item-rate \{([^}]*)\}/.exec(src)![1]!;
      expect(rule).not.toContain('nowrap');
      expect(rule).not.toContain('ellipsis');
      expect(src).toMatch(/tr\.desk-entries-has-rate > td \{[^}]*border-bottom: 0/);
    });

    it('C4 mixed: budgeted bars plus a closed group of the rest; none: closed group and a Set a budget line; all: no group', async () => {
      let el = await mount();
      const panel = () => el.querySelector('[data-panel="categories"]')!;
      const details = () => panel().querySelector<HTMLDetailsElement>('details')!;
      const summary = () =>
        details().querySelector('summary')!.textContent!.replace(/\s+/g, ' ').trim();
      expect(summary()).toBe('2 categories without a budget');
      expect(details().open).toBe(false);
      expect(details().querySelectorAll('.desk-category-bars-row')).toHaveLength(2);
      expect(panel().querySelectorAll('.desk-category-bars-row')).toHaveLength(3);
      expect(
        [...panel().querySelectorAll('.desk-category-bars-row')]
          .filter((r) => !details().contains(r))
          .map((r) => r.textContent),
      ).toEqual([expect.stringContaining('Groceries')]);
      app?.unmount();
      money.budgetMode = 'none';
      el = await mount();
      expect(details().open).toBe(false);
      expect(summary()).toBe('3 categories without a budget');
      const hint = panel().querySelector<HTMLAnchorElement>('.desk-month-view-nobudget a')!;
      expect(hint.textContent).toBe('Set a budget');
      expect(hint.getAttribute('href')).toBe('/settings/categories');
      app?.unmount();
      money.budgetMode = 'all';
      el = await mount();
      expect(panel().querySelector('details')).toBeNull();
      expect(panel().querySelector('.desk-month-view-nobudget')).toBeNull();
      expect(panel().querySelectorAll('.desk-category-bars-row')).toHaveLength(3);
    });

    it('C4 the Table tab keeps every category', async () => {
      const el = await mount();
      (el.querySelectorAll('[data-panel="categories"] [role="tab"]')[1] as HTMLElement).click();
      await flush();
      expect(el.querySelectorAll('[data-panel="categories"] tbody tr')).toHaveLength(3);
    });

    it('C5 filters by text and category before the 8-row cut; the Entries tile keeps the count', async () => {
      money.rows = Array.from({ length: 12 }, (_, i) => ({
        id: `e${i + 1}`,
        description: i === 2 ? 'Taxi home' : `Item ${i + 1}`,
        date: '2026-10-02',
        categoryId: i < 6 ? 'c1' : 'c2',
        amountOriginal: 100,
        currencyOriginal: 'GBP',
      }));
      const el = await mount();
      expect(rows(el)).toHaveLength(8);
      await type(field(el, 'Filter entries'), 'TAXI');
      expect(rows(el)).toHaveLength(1);
      expect(
        [...el.querySelectorAll('.desk-month-view-stats [data-tile]')][2]!.textContent,
      ).toContain('12');
      await type(field(el, 'Filter entries'), '');
      const sel = field(el, 'Category');
      sel.value = 'c2';
      sel.dispatchEvent(new Event('change'));
      await flush();
      expect(rows(el)).toHaveLength(6);
      await type(field(el, 'Filter entries'), 'nothing like this');
      expect(rows(el)).toHaveLength(0);
      expect(el.textContent).toContain('No entries match');
    });

    it('C5 bulk delete: select two, confirm once, delete each, one grouped undo restores each', async () => {
      money.many = true;
      const el = await mount();
      const box = (name: string) =>
        el.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="Select ${name}"]`)!;
      expect(el.textContent).not.toContain('Delete selected');
      box('Shop').click();
      await nextTick();
      box('Item 2').click();
      await flush();
      const bulk = [...el.querySelectorAll('button')].find((b) =>
        /^Delete selected \(2\)$/.test(b.textContent?.trim() ?? ''),
      )!;
      bulk.click();
      await flush();
      expect(document.querySelector('[role="dialog"]')!.textContent).toContain('2 entries');
      expect(await calls('DELETE')).toHaveLength(0);
      await confirmDelete();
      expect(await calls('DELETE')).toEqual(['/expenses/e1', '/expenses/e2']);
      const banners = [...el.querySelectorAll('.desk-undo-banner')];
      expect(banners).toHaveLength(1);
      expect(banners[0]!.textContent).toContain('Deleted 2 entries.');
      expect(el.textContent).not.toContain('Delete selected');
      [...banners[0]!.querySelectorAll('button')].find((b) => b.textContent === 'Undo')!.click();
      await flush();
      expect(await calls('POST')).toEqual(['/expenses/e1/restore', '/expenses/e2/restore']);
    });

    describe('ticked entries belong to the month on screen', () => {
      const button = (el: HTMLElement, name: RegExp) =>
        [...el.querySelectorAll('button')].find((b) => name.test(b.textContent?.trim() ?? ''));
      const bulk = (el: HTMLElement) => button(el, /^Delete selected/);
      const tick = async (el: HTMLElement, ...names: string[]) => {
        for (const name of names)
          el.querySelector<HTMLInputElement>(`input[aria-label="Select ${name}"]`)!.click();
        await flush();
      };
      const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
      const press = async (key: string) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key }));
        await flush();
      };
      beforeEach(async () => {
        vi.mocked((await import('../api/client.js')).apiFetch).mockClear();
        money.many = true;
      });
      afterEach(() => (document.body.innerHTML = ''));

      it('a month change unticks them', async () => {
        const el = await mount();
        await tick(el, 'Item 2', 'Item 3');
        expect(bulk(el)).toBeDefined();
        await press(']');
        expect(bulk(el)).toBeUndefined();
        expect(el.querySelectorAll('.desk-entries-check:checked')).toHaveLength(0);
      });

      it.each(['bulk', 'single'])(
        'a month change behind the %s confirm dialog deletes nothing',
        async (which) => {
          const el = await mount();
          if (which === 'bulk') {
            await tick(el, 'Item 2', 'Item 3');
            bulk(el)!.click();
          } else el.querySelector<HTMLButtonElement>('button[aria-label="Delete"]')!.click();
          await flush();
          // Held from before the close: the button still works while the dialog fades out.
          const confirm = button(dialog()!, /^Delete$/)!;
          await press(']');
          confirm.click();
          await flush();
          expect(await calls('DELETE')).toEqual([]);
        },
      );

      it('never sends the id of a ticked row that has gone', async () => {
        const el = await mount();
        await tick(el, 'Item 2', 'Item 3');
        const store = useExpensesStore();
        money.rows = store.expenses.filter((e) => e.id !== 'e2') as never;
        await store.loadMonth();
        await flush();
        expect(bulk(el)!.textContent!.trim()).toBe('Delete selected (1)');
        bulk(el)!.click();
        await flush();
        expect(dialog()!.textContent).toContain('Delete "Item 3"?');
        if (dialog()) await confirmDelete();
        expect(await calls('DELETE')).toEqual(['/expenses/e3']);
      });
    });

    it('C6 ? opens the shortcuts dialog; the buttons carry key hints; the kbd is not in the name', async () => {
      await mount();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '?' }));
      await flush();
      expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
        'Keyboard shortcuts',
      );
      const bar = document.querySelector('#top-bar-actions')!;
      const prev = bar.querySelector('button[aria-label="Previous month"]')!;
      const next = bar.querySelector('button[aria-label="Next month"]')!;
      expect(prev.getAttribute('aria-keyshortcuts')).toBe('[');
      expect(next.getAttribute('aria-keyshortcuts')).toBe(']');
      const add = bar.querySelector<HTMLButtonElement>('.desk-topbar-add')!;
      expect(add.getAttribute('aria-keyshortcuts')).toBe('n');
      expect(add.getAttribute('title')).toBe('Add expense (n)');
      expect(add.querySelector('kbd')!.getAttribute('aria-hidden')).toBe('true');
      const clone = add.cloneNode(true) as HTMLElement;
      clone.querySelector('kbd')!.remove();
      expect(clone.textContent!.trim()).toBe('Add expense');
    });

    it('C7 the undo banner stays for 10 s, not 6', async () => {
      const el = await mount();
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-10-20T12:00:00Z'));
      el.querySelector<HTMLButtonElement>('button[aria-label="Delete"]')!.click();
      await vi.advanceTimersByTimeAsync(0);
      [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
        .find((b) => b.textContent?.trim() === 'Delete')!
        .click();
      await vi.advanceTimersByTimeAsync(0);
      expect(el.querySelectorAll('.desk-undo-banner')).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(9999);
      expect(el.querySelectorAll('.desk-undo-banner')).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      await nextTick();
      expect(el.querySelectorAll('.desk-undo-banner')).toHaveLength(0);
    });
  });
});

describe('MonthView month-load error (retry)', () => {
  it('offers Retry on the error panel and reloads the month when it is pressed', async () => {
    const { apiFetch, ApiError } = await import('../api/client.js');
    const mocked = vi.mocked(apiFetch);
    const impl = mocked.getMockImplementation()!;
    let failing = true;
    mocked.mockImplementation(async (path: string, init?: RequestInit) => {
      if (failing && path.startsWith('/expenses'))
        throw Object.assign(new ApiError('internal', 'boom', 500), { code: 'internal' });
      return impl(path, init);
    });
    setActivePinia(createPinia());
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: MonthView }],
    });
    const app = createApp(MonthView);
    app.use(router).use(createPinia());
    document.querySelector('#top-bar-actions')?.remove();
    const bar = document.createElement('div');
    bar.id = 'top-bar-actions';
    document.body.appendChild(bar);
    const el = document.createElement('div');
    document.body.appendChild(el);
    await router.push('/');
    app.mount(el);
    await flush();
    const retry = [...el.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Retry',
    )!;
    expect(retry).toBeTruthy();
    failing = false;
    retry.click();
    await flush();
    expect(el.querySelector('.desk-error-state')).toBeNull();
    expect(el.querySelector('[data-panel="entries"]')).not.toBeNull();
    app.unmount();
    mocked.mockImplementation(impl);
  });
});

describe('MonthView month switcher arrows (review 2026-11-25)', () => {
  it('are square touch targets, not wide pills', async () => {
    const { default: source } = await import('./MonthView.vue?raw');
    const start = source.indexOf('\n.desk-month-switcher .desk-btn {');
    expect(start).toBeGreaterThan(-1);
    const rule = source.slice(start, source.indexOf('}', start));
    expect(rule).toContain('inline-size: var(--target-min)');
    expect(rule).toContain('padding-inline: 0');
  });
});

describe('MonthView Notion reconnect indicator (spec 005 T035)', () => {
  const link = () =>
    document.querySelector<HTMLAnchorElement>('#top-bar-actions a[href="/settings/connectors"]');
  async function mountWith(conn: () => unknown) {
    const { apiFetch } = await import('../api/client.js');
    const mocked = vi.mocked(apiFetch);
    const impl = mocked.getMockImplementation()!;
    mocked.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/notion/connection') return conn();
      return impl(path, init);
    });
    setActivePinia(createPinia());
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: MonthView },
        { path: '/settings/connectors', component: { template: '<div />' } },
      ],
    });
    const app = createApp(MonthView);
    app.use(router).use(createPinia());
    document.querySelector('#top-bar-actions')?.remove();
    const bar = document.createElement('div');
    bar.id = 'top-bar-actions';
    document.body.appendChild(bar);
    const el = document.createElement('div');
    document.body.appendChild(el);
    await router.push('/');
    app.mount(el);
    await flush();
    return () => {
      app.unmount();
      mocked.mockImplementation(impl);
    };
  }

  it('shows a link to Connectors when the connection needs reconnecting', async () => {
    const done = await mountWith(() => ({ connection: { status: 'reconnect_needed' } }));
    expect(link()?.textContent).toContain('Reconnect Notion');
    expect(link()?.querySelector('.desk-notion-reconnect-text')?.textContent).toBe(
      'Reconnect Notion',
    );
    expect(link()?.nextElementSibling?.className).not.toContain('desk-month-switcher');
    done();
  });

  it('is hidden for connected, 404 and 503, and never toasts or blocks the month', async () => {
    const { ApiError } = await import('../api/client.js');
    for (const conn of [
      () => ({ connection: { status: 'connected' } }),
      () => {
        throw new ApiError('not_found', 'x', 404);
      },
      () => {
        throw new ApiError('feature_unavailable', 'x', 503);
      },
      () => {
        throw new Error('network');
      },
    ]) {
      const done = await mountWith(conn);
      expect(link()).toBeNull();
      expect(document.querySelector('[data-panel="entries"]')).not.toBeNull();
      done();
    }
  });
});

describe('MonthView holds the bento for the widget strip on first load only (spec 008 T048, SC-004)', () => {
  let app: ReturnType<typeof createApp> | undefined;
  let restore: (() => void) | undefined;
  const bento = (el: Element) => el.querySelector('.desk-month-view-bento');
  const strip = (el: Element) => el.querySelector('[data-testid="widget-strip-mount"]');

  async function mountWith(widgets: () => Promise<unknown>) {
    const { apiFetch } = await import('../api/client.js');
    const mocked = vi.mocked(apiFetch);
    const impl = mocked.getMockImplementation()!;
    mocked.mockImplementation(async (path: string, init?: RequestInit) =>
      path === '/widgets?page=month' ? widgets() : impl(path, init),
    );
    restore = () => mocked.mockImplementation(impl);
    vi.useFakeTimers();
    setActivePinia(createPinia());
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: MonthView }],
    });
    app = createApp(MonthView);
    app.use(router).use(createPinia());
    document.querySelector('#top-bar-actions')?.remove();
    const bar = document.createElement('div');
    bar.id = 'top-bar-actions';
    document.body.appendChild(bar);
    const el = document.createElement('div');
    document.body.appendChild(el);
    await router.push('/');
    app.mount(el);
    return el;
  }
  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await nextTick();
  };
  const ok = { widgets: [], limit: 8, temperatureUnit: 'C' };

  afterEach(() => {
    app?.unmount();
    restore?.();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('holds the bento and the strip until the widget list lands, then shows both together', async () => {
    let resolve!: (v: unknown) => void;
    const el = await mountWith(() => new Promise((r) => (resolve = r)));
    await advance(50);
    expect(bento(el)).toBeNull();
    expect(strip(el)).toBeNull();
    expect(el.querySelector('.desk-skeleton, [aria-busy="true"]')).not.toBeNull();
    resolve(ok);
    await advance(0);
    expect(bento(el)).not.toBeNull();
    expect(strip(el)).not.toBeNull();
  });

  it('paints the bento anyway 100 ms after the month settles when the widget list is still pending', async () => {
    const el = await mountWith(() => new Promise(() => {}));
    await advance(50);
    expect(bento(el)).toBeNull();
    await advance(60);
    expect(bento(el)).not.toBeNull();
    expect(strip(el)).not.toBeNull();
  });

  it('does not wait out the 100 ms when the widget list fails', async () => {
    const el = await mountWith(() => Promise.reject(new Error('down')));
    await advance(20);
    expect(bento(el)).not.toBeNull();
  });

  it('a later month change does not wait for anything', async () => {
    const el = await mountWith(() => new Promise(() => {}));
    await advance(110);
    expect(bento(el)).not.toBeNull();
    document.querySelector<HTMLElement>('button[aria-label="Previous month"]')!.click();
    await advance(0);
    expect(bento(el)).not.toBeNull();
    expect(strip(el)).not.toBeNull();
  });
});

describe('MonthView keeps its figures while it reloads', () => {
  type Held = { answer: () => void; fail: () => void };
  let app: ReturnType<typeof createApp> | undefined;
  let restore: (() => void) | undefined;
  let holding = false;
  let held: Held[] = [];

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-20T12:00:00Z'));
    Object.assign(money, {
      spent: 1234,
      budgeted: 5000,
      remaining: 3766,
      catSpent: 1234,
      many: false,
      rows: null,
      budgetMode: 'mixed',
    });
    holding = false;
    held = [];
    queue.rows = [];
    forecastLoad.mockClear();
    const { apiFetch } = await import('../api/client.js');
    const mocked = vi.mocked(apiFetch);
    const impl = mocked.getMockImplementation()!;
    mocked.mockClear();
    mocked.mockImplementation((path: string, init?: RequestInit) =>
      holding && path.startsWith('/expenses?')
        ? new Promise((resolve, reject) =>
            held.push({
              answer: () => resolve(impl(path, init)),
              fail: () => reject(new Error('down')),
            }),
          )
        : impl(path, init),
    );
    restore = () => mocked.mockImplementation(impl);
  });
  afterEach(() => {
    app?.unmount();
    restore?.();
    queue.rows = [];
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  async function mount() {
    setActivePinia(createPinia());
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: MonthView }],
    });
    app = createApp(MonthView);
    app.use(router).use(createPinia());
    const bar = document.createElement('div');
    bar.id = 'top-bar-actions';
    document.body.appendChild(bar);
    const el = document.createElement('div');
    document.body.appendChild(el);
    await router.push('/');
    app.mount(el);
    await flush();
    return el;
  }
  const figures = (el: Element) => el.querySelector<HTMLElement>('.desk-month-view-figures')!;
  const greeting = (el: Element) => el.querySelector('.desk-month-view-greeting')!.textContent;
  const average = (el: Element) =>
    el.querySelectorAll('.desk-month-view-stats [data-tile]')[1]!.textContent;
  const label = () => document.querySelector('.desk-month-label')!.textContent;
  const click = async (name: string) => {
    document.querySelector<HTMLElement>(`button[aria-label="${name}"]`)!.click();
    await flush();
  };
  const reloadSameMonth = async () => {
    window.dispatchEvent(new Event('online'));
    await flush();
  };
  const monthGets = async () => {
    const { apiFetch } = await import('../api/client.js');
    return vi.mocked(apiFetch).mock.calls.filter(([p]) => String(p).startsWith('/expenses?'))
      .length;
  };

  it('same-month reload: figures stay, busy, not inert, no skeleton', async () => {
    const el = await mount();
    holding = true;
    await reloadSameMonth();
    expect(el.querySelector('.desk-skeleton')).toBeNull();
    expect(figures(el).getAttribute('aria-busy')).toBe('true');
    expect(figures(el).hasAttribute('inert')).toBe(false);
    expect(figures(el).hasAttribute('data-stale')).toBe(false);
    held[0]!.answer();
    await flush();
    expect(figures(el).getAttribute('aria-busy')).toBe('false');
  });

  it('another month: old figures stay, stale and inert, with the OLD month in the greeting and daily average', async () => {
    const el = await mount();
    const before = { greeting: greeting(el), average: average(el), label: label() };
    holding = true;
    await click('Previous month');
    expect(figures(el).dataset.stale).toBe('true');
    expect(figures(el).hasAttribute('inert')).toBe(true);
    expect(label()).not.toBe(before.label);
    expect(greeting(el)).toBe(before.greeting);
    expect(average(el)).toBe(before.average);
    held[0]!.answer();
    await flush();
    expect(figures(el).hasAttribute('data-stale')).toBe(false);
    expect(figures(el).hasAttribute('inert')).toBe(false);
    expect(greeting(el)).not.toBe(before.greeting);
  });

  it('next then previous before either answers ends unmuted on the month asked for last', async () => {
    const el = await mount();
    const before = greeting(el);
    holding = true;
    await click('Next month');
    await click('Previous month');
    held[1]!.answer();
    await flush();
    held[0]!.answer();
    await flush();
    expect(greeting(el)).toBe(before);
    expect(figures(el).hasAttribute('data-stale')).toBe(false);
    expect(figures(el).hasAttribute('inert')).toBe(false);
    expect(figures(el).getAttribute('aria-busy')).toBe('false');
  });

  it('a failed month change with a queued expense shows the queue and none of the old figures', async () => {
    queue.rows = [
      {
        id: 'q1',
        status: 'pending',
        input: {
          description: 'Bus',
          date: '2026-10-19',
          categoryId: null,
          amount: { minor: 200, currency: 'GBP' },
        },
      },
    ];
    const el = await mount();
    holding = true;
    await click('Previous month');
    held[0]!.fail();
    await flush();
    expect(el.querySelector('[data-testid="pending-row"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="tile-amount"]')).toBeNull();
    expect(el.textContent).not.toContain('Shop');
  });

  it('deleting an expense reloads the month once, also for a bulk delete', async () => {
    money.many = true;
    const el = await mount();
    const confirm = async () => {
      await flush();
      [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
        .find((b) => b.textContent?.trim() === 'Delete')!
        .click();
      await flush();
    };
    let gets = await monthGets();
    el.querySelector<HTMLButtonElement>('button[aria-label="Delete"]')!.click();
    await confirm();
    expect(await monthGets()).toBe(gets + 1);
    gets = await monthGets();
    for (const name of ['Item 2', 'Item 3']) {
      el.querySelector<HTMLInputElement>(`input[aria-label="Select ${name}"]`)!.click();
      await nextTick();
    }
    [...el.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Delete selected (2)')!
      .click();
    await confirm();
    expect(await monthGets()).toBe(gets + 1);
  });

  it('a same-month reload refreshes the forecast, and it follows the month shown', async () => {
    const el = await mount();
    const forecast = () => el.querySelector<HTMLElement>('[data-testid="forecast-stub"]')!;
    const first = forecast();
    await reloadSameMonth();
    expect(forecastLoad).toHaveBeenCalledTimes(1);
    expect(forecast()).toBe(first);
    holding = true;
    await click('Previous month');
    expect(forecast().dataset.month).toBe('2026-10');
    held[0]!.answer();
    await flush();
    expect(forecast().dataset.month).toBe('2026-09');
    // a fresh tile per month, so a late answer for the old month has nowhere to land
    expect(forecast()).not.toBe(first);
    expect(forecastLoad).toHaveBeenCalledTimes(1);
  });

  it('the first load still shows the skeleton', async () => {
    holding = true;
    const el = await mount();
    expect(el.querySelector('.desk-skeleton')).not.toBeNull();
    expect(el.querySelector('.desk-month-view-figures')).toBeNull();
  });

  describe('changed figures turn over (glass motion)', () => {
    /** Everything animated in the figures: flipped elements and sweep bands. */
    let animated: Element[] = [];
    beforeEach(() => {
      animated = [];
      for (const t of ['--motion-base', '--motion-slow'])
        document.documentElement.style.setProperty(t, '200ms');
      Element.prototype.animate = vi.fn(function (this: Element) {
        animated.push(this);
        return { finished: Promise.resolve() } as unknown as Animation;
      }) as never;
    });
    afterEach(() => {
      delete (Element.prototype as Partial<Element>).animate;
      document.documentElement.removeAttribute('style');
    });
    const flipped = () => animated.filter((e) => e.matches('.desk-tile-value, .desk-amount-fig'));
    const flippedTiles = () =>
      flipped().map(
        (e) => e.closest('[data-tile]')!.querySelector('.desk-tile-label')!.textContent,
      );
    const newTotals = () => Object.assign(money, { spent: 2000, remaining: 3000 });

    it('a same-month reload with a new total flips Left and Spent but not an unchanged tile', async () => {
      await mount();
      expect(animated).toHaveLength(0);
      newTotals();
      await reloadSameMonth();
      expect(flippedTiles()).toContain('Left this month');
      expect(flippedTiles()).toContain('Spent this month');
      expect(flippedTiles()).not.toContain('Entries');
      expect(flippedTiles()).not.toContain('Over budget');
    });

    it('a month change glides the category bars', async () => {
      await mount();
      money.catSpent = 2000;
      await click('Previous month');
      expect(animated.some((e) => e.matches('.desk-category-bars-fill'))).toBe(true);
    });

    it('a month change flips nothing', async () => {
      const el = await mount();
      newTotals();
      await click('Previous month');
      expect(el.textContent).toContain('20.00');
      expect(animated).toHaveLength(0);
    });

    it('an expense added while another month is loading flips nothing', async () => {
      const el = await mount();
      const { apiFetch } = await import('../api/client.js');
      const held_ = vi.mocked(apiFetch).getMockImplementation()!;
      vi.mocked(apiFetch).mockImplementation((path: string, init?: RequestInit) =>
        path === '/expenses' && init?.method === 'POST'
          ? Promise.resolve({
              expense: {
                ...JSON.parse(String(init.body)),
                amountOriginal: 100,
                currencyOriginal: 'GBP',
              } as never,
            })
          : held_(path, init),
      );
      holding = true;
      await click('Previous month');
      newTotals();
      await useExpensesStore().create({
        description: 'Bus',
        date: '2026-10-19',
        categoryId: null,
        paidWith: 'card',
        kind: 'variable',
        amount: { minor: 100, currency: 'GBP' },
      } as never);
      await flush();
      const entries = el.querySelectorAll('.desk-month-view-stats [data-tile]')[2]!;
      expect(entries.textContent).toContain('2');
      expect(animated).toHaveLength(0);
      held.at(-1)!.answer();
      await flush();
      expect(animated).toHaveLength(0);
    });

    it('editing only the description of a foreign entry flips nothing', async () => {
      const cafe = {
        id: 'e2',
        description: 'Cafe',
        date: '2026-10-02',
        categoryId: 'c1',
        amountOriginal: 500,
        currencyOriginal: 'EUR',
        amountDefault: 430,
      };
      money.rows = [cafe];
      const el = await mount();
      const { apiFetch } = await import('../api/client.js');
      const mocked = vi.mocked(apiFetch);
      const impl = mocked.getMockImplementation()!;
      let answer = () => {};
      mocked.mockImplementation((path: string, init?: RequestInit) =>
        init?.method === 'PATCH'
          ? new Promise((resolve) => {
              answer = () => resolve({ expense: { ...cafe, description: 'Coffee' } } as never);
            })
          : impl(path, init),
      );
      // What the edit form sends: every field, the unchanged ones included.
      const saving = useExpensesStore().update('e2', {
        description: 'Coffee',
        amount: { minor: 500, currency: 'EUR' },
        date: '2026-10-02',
        rateOverride: undefined,
      });
      await flush();
      expect(el.textContent).not.toContain('rate pending');
      answer();
      await saving;
      await flush();
      expect(el.textContent).toContain('Coffee');
      expect(animated).toHaveLength(0);
    });

    it('an entry amount flips when its rate arrives, not when a home-currency row is saved', async () => {
      const shop = { id: 'e1', description: 'Shop', date: '2026-10-02', categoryId: 'c1' };
      const home = { ...shop, amountOriginal: 1234, currencyOriginal: 'GBP', amountDefault: 1234 };
      const abroad = {
        ...shop,
        id: 'e2',
        description: 'Cafe',
        amountOriginal: 500,
        currencyOriginal: 'EUR',
        amountDefault: null as number | null,
      };
      money.rows = [home, abroad];
      await mount();
      money.rows = [{ ...home, amountOriginal: 999, amountDefault: 999 }, abroad];
      await reloadSameMonth();
      expect(flipped().filter((e) => e.matches('.desk-amount-fig'))).toHaveLength(0);
      money.rows = [money.rows[0]!, { ...abroad, amountDefault: 430 }];
      await reloadSameMonth();
      const amounts = flipped().filter((e) => e.matches('.desk-amount-fig'));
      expect(amounts).toHaveLength(1);
      expect(amounts[0]!.closest('tr')!.textContent).toContain('Cafe');
    });
  });

  describe('entries drop in and glide (glass motion)', () => {
    /** What was played on entry rows. */
    let played: { el: Element; frames: Keyframe[] }[] = [];
    let offsetTop: PropertyDescriptor;
    beforeEach(() => {
      played = [];
      document.documentElement.style.setProperty('--motion-base', '200ms');
      Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) {
        if (this.matches('[data-entry]')) played.push({ el: this, frames });
        return { finished: Promise.resolve() } as unknown as Animation;
      }) as never;
      // jsdom has no layout: every table row is 40 px tall.
      offsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop')!;
      Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
        configurable: true,
        get(this: HTMLElement) {
          return [...(this.parentElement?.children ?? [])].indexOf(this) * 40;
        },
      });
    });
    afterEach(() => {
      delete (Element.prototype as Partial<Element>).animate;
      Object.defineProperty(HTMLElement.prototype, 'offsetTop', offsetTop);
      document.documentElement.removeAttribute('style');
      localStorage.removeItem('desk.entries.order');
    });

    const row = (id: string, description: string, date: string, currency = 'GBP') => ({
      id,
      description,
      date,
      categoryId: 'c1',
      amountOriginal: 500,
      currencyOriginal: currency,
      amountDefault: 500,
    });
    const shop = row('e1', 'Shop', '2026-10-03');
    const cafe = row('e2', 'Cafe', '2026-10-02', 'EUR'); // converted: two <tr>s
    const bus = row('e3', 'Bus', '2026-10-19');
    const on = (id: string) => played.filter((p) => p.el.getAttribute('data-entry') === id);
    const shifts = (id: string) => on(id).map((p) => p.frames[0]!.transform);
    const drop = [
      { transform: 'translateY(-8px)', opacity: 0 },
      { transform: 'none', opacity: 1 },
    ];

    it('an added entry drops in and the rows below glide; its rate row moves with it', async () => {
      money.rows = [shop, cafe];
      await mount();
      expect(played).toHaveLength(0);
      money.rows = [bus, shop, cafe];
      await reloadSameMonth();
      expect(on('e3').map((p) => p.frames)).toEqual([drop]);
      expect(shifts('e1')).toEqual(['translateY(-40px)']);
      // the entry row and its rate row
      expect(shifts('e2')).toEqual(['translateY(-40px)', 'translateY(-40px)']);
    });

    describe('behind the add sheet', () => {
      type Fake = Animation & {
        el: Element;
        frames: Keyframe[];
        options: KeyframeAnimationOptions;
      };
      let made: Fake[] = [];
      let answer: (ok: boolean) => void;
      afterEach(() => {
        delete (Element.prototype as Partial<Element>).getAnimations;
      });
      /** The animations on entry rows that were not cancelled, as [state, time, first transform]. */
      const held = () =>
        made
          .filter((a) => a.playState !== 'idle')
          .map((a) => [a.playState, a.currentTime, a.frames[0]!.transform]);

      /** Mounts with one entry, opens the sheet, submits it and holds the POST. */
      const submit = async (answered: Record<string, unknown> = bus) => {
        // not the token's real value, and in seconds, as a minifier may write it
        document.documentElement.style.setProperty('--motion-slow', '.3s');
        money.rows = [shop];
        const el = await mount();
        made = [];
        Element.prototype.animate = vi.fn(function (
          this: Element,
          frames: Keyframe[],
          options: KeyframeAnimationOptions,
        ) {
          const animation = {
            el: this,
            frames,
            options,
            playState: 'running',
            currentTime: null as number | null,
            finished: Promise.resolve(),
            effect: { getKeyframes: () => frames, getTiming: () => options },
            pause: () => (animation.playState = 'paused'),
            play: () => (animation.playState = 'running'),
            cancel: () => (animation.playState = 'idle'),
          };
          if (this.matches('[data-entry]')) made.push(animation as unknown as Fake);
          return animation as unknown as Animation;
        }) as never;
        Element.prototype.getAnimations = function (this: Element) {
          return made.filter((a) => a.el === this && a.playState !== 'idle');
        };
        const { apiFetch } = await import('../api/client.js');
        const mocked = vi.mocked(apiFetch);
        const impl = mocked.getMockImplementation()!;
        mocked.mockImplementation((path: string, init?: RequestInit) => {
          if (path !== '/expenses' || init?.method !== 'POST') return impl(path, init);
          const saved = { ...answered, id: JSON.parse(String(init.body)).id };
          return new Promise((resolve, reject) => {
            answer = (ok) => {
              if (!ok) return reject(new Error('down'));
              money.rows = [saved, shop];
              resolve({ expense: saved } as never);
            };
          });
        });
        document.querySelector<HTMLButtonElement>('.desk-topbar-add')!.click();
        await flush();
        const type = (label: string, value: string) => {
          const input = [...document.querySelectorAll('.desk-expense-form label')]
            .find((l) => l.textContent?.trim() === label)!
            .querySelector('input')!;
          input.value = value;
          input.dispatchEvent(new Event('input'));
        };
        type('Amount', '5');
        type('Description', 'Bus');
        document.querySelector<HTMLFormElement>('.desk-expense-form')!.requestSubmit();
        await flush();
        expect(el.querySelectorAll('[data-entry]')).toHaveLength(2); // the optimistic row is in
        return el;
      };
      const cancel = async () => {
        [...document.querySelectorAll<HTMLButtonElement>('.desk-expense-form button')]
          .find((b) => b.textContent?.trim() === 'Cancel')!
          .click();
        await flush();
      };

      it('holds the rows where they were until the late answer closes the sheet', async () => {
        await submit();
        // the new row unseen and the old one where it stood, not running
        expect(held()).toEqual([
          ['paused', 0, 'translateY(-8px)'],
          ['paused', 0, 'translateY(-40px)'],
        ]);
        answer(true);
        await flush();
        expect(held()).toEqual([
          ['running', 0, 'translateY(-8px)'],
          ['running', 0, 'translateY(-40px)'],
        ]);
        expect(made.map((a) => [a.options.delay, a.options.fill])).toEqual(
          made.map(() => [300, 'backwards']),
        );
      });

      it('holds from where the rows stood when the answer adds a rate row', async () => {
        await submit({ ...cafe, date: '2026-10-19' });
        answer(true);
        await flush();
        expect(held()).toEqual([
          ['running', 0, 'translateY(-8px)'],
          ['running', 0, 'translateY(-8px)'],
          ['running', 0, 'translateY(-80px)'],
        ]);
      });

      it('cancels them when the save fails and rolls back', async () => {
        const el = await submit();
        answer(false);
        await flush();
        expect(el.querySelectorAll('[data-entry]')).toHaveLength(1);
        expect(held()).toEqual([]);
        await cancel();
        expect(held()).toEqual([]);
      });

      it('cancels them on a month change', async () => {
        await submit();
        money.rows = [cafe];
        await useExpensesStore().loadMonth('2026-09');
        await flush();
        await cancel();
        expect(held()).toEqual([]);
      });
    });

    it('a converted entry arriving whole drops both its rows once', async () => {
      money.rows = [shop];
      await mount();
      money.rows = [cafe, shop];
      await reloadSameMonth();
      expect(on('e2').map((p) => p.frames)).toEqual([drop, drop]);
    });

    it('a removed entry goes at once and the rows below glide up', async () => {
      money.rows = [bus, shop, cafe];
      const el = await mount();
      money.rows = [shop, cafe];
      await reloadSameMonth();
      expect(el.textContent).not.toContain('Bus');
      expect(shifts('e1')).toEqual(['translateY(40px)']);
      expect(shifts('e2')).toEqual(['translateY(40px)', 'translateY(40px)']);
      expect(on('e3')).toHaveLength(0);
    });

    it('a month change, sort, filter and View all play nothing', async () => {
      money.many = true;
      const el = await mount();
      const button = (name: string) =>
        [...el.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(name))!;
      button('View all').click();
      await flush();
      el.querySelector<HTMLButtonElement>('th button')!.click();
      await flush();
      const filter = el.querySelector<HTMLInputElement>('input[type="search"]')!;
      filter.value = 'Item 3';
      filter.dispatchEvent(new Event('input'));
      await flush();
      expect(el.querySelectorAll('[data-entry]')).toHaveLength(1);
      filter.value = '';
      filter.dispatchEvent(new Event('input'));
      await flush();
      money.rows = [bus, cafe];
      await click('Previous month');
      expect(el.textContent).toContain('Bus');
      expect(played).toHaveLength(0);
    });

    it('the saved answer replacing the optimistic row plays no second entrance', async () => {
      money.rows = [shop];
      await mount();
      const { apiFetch } = await import('../api/client.js');
      const mocked = vi.mocked(apiFetch);
      const impl = mocked.getMockImplementation()!;
      mocked.mockImplementation((path: string, init?: RequestInit) => {
        if (path !== '/expenses' || init?.method !== 'POST') return impl(path, init);
        const saved = { ...bus, id: JSON.parse(String(init.body)).id };
        money.rows = [shop, saved]; // the reload answers in another order
        return Promise.resolve({ expense: saved } as never);
      });
      await useExpensesStore().create({
        description: 'Bus',
        date: '2026-10-19',
        categoryId: 'c1',
        paidWith: 'card',
        kind: 'variable',
        amount: { minor: 500, currency: 'GBP' },
      } as never);
      await flush();
      expect(played.filter((p) => 'opacity' in p.frames[0]!)).toHaveLength(1);
      expect(shifts('e1')).toEqual(['translateY(-40px)']);
    });

    // A foreign add: one pending row first, its rate row only with the saved answer (same ids).
    const pending = { ...cafe, amountDefault: null };
    const timing = { duration: 200, easing: 'ease' };
    const running = {
      currentTime: 80,
      effect: { getKeyframes: () => drop, getTiming: () => timing },
    };
    const arrive = async (animations: unknown[]) => {
      money.rows = [pending, shop];
      await mount();
      const joined: { currentTime?: number }[] = [];
      Element.prototype.getAnimations = function (this: Element) {
        return (this.matches('[data-entry="e2"]') ? animations : []) as Animation[];
      };
      Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) {
        const animation: { currentTime?: number } = {};
        if (this.matches('[data-entry]')) {
          played.push({ el: this, frames });
          joined.push(animation);
        }
        return Object.assign(animation, { finished: Promise.resolve() }) as unknown as Animation;
      }) as never;
      money.rows = [cafe, shop];
      await reloadSameMonth();
      delete (Element.prototype as Partial<Element>).getAnimations;
      return joined;
    };

    it('a rate row that arrives while its entry is still moving joins it part-way', async () => {
      const joined = await arrive([running]);
      expect(on('e2').map((p) => p.frames)).toEqual([drop]);
      expect(on('e2')[0]!.el.classList).toContain('desk-entries-rate-row');
      expect(joined.map((a) => a.currentTime)).toEqual([80]);
    });

    it('a rate row that arrives once its entry is still plays nothing', async () => {
      await arrive([]);
      expect(document.querySelectorAll('.desk-entries-rate-row')).toHaveLength(1);
      expect(played).toHaveLength(0);
    });
  });
});

describe('MonthView stale mute', () => {
  it('covers the empty state and the estimated line, not only the surfaces', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/views/MonthView.vue', 'utf8');
    const selectors = src.match(/([^{}]*\[data-stale\][^{}]*)\{\s*opacity/)![1]!;
    for (const part of ['.surface', '.desk-empty-state', '.desk-month-view-pending'])
      expect(selectors).toContain(part);
  });
});

describe('MonthView entry row actions on a phone', () => {
  let app: ReturnType<typeof createApp> | undefined;
  beforeEach(async () => {
    vi.mocked((await import('../api/client.js')).apiFetch).mockClear();
    // Below 768: neither column query matches.
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    setActivePinia(createPinia());
  });
  afterEach(() => {
    app?.unmount();
    app = undefined;
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });
  async function mountPhone() {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: MonthView }],
    });
    await router.push('/');
    const bar = document.createElement('div');
    bar.id = 'top-bar-actions';
    document.body.appendChild(bar);
    app = createApp(MonthView);
    app.use(createPinia()).use(router).mount(el);
    await flush();
    return el;
  }
  const trigger = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>('button[aria-label="Actions for Shop"]')!;
  const choose = async (el: HTMLElement, label: string) => {
    trigger(el).click();
    await flush();
    [...el.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
      .find((b) => b.textContent?.trim() === label)!
      .click();
    await flush();
  };
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const escape = async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await flush();
  };

  it('is one menu per entry, not two icon buttons', async () => {
    const el = await mountPhone();
    expect(trigger(el)).not.toBeNull();
    expect(el.querySelector('button[aria-label="Edit"]')).toBeNull();
    expect(el.querySelector('button[aria-label="Delete"]')).toBeNull();
  });

  it.each(['Edit', 'Delete'])(
    '%s opens its dialog and Escape returns to the menu',
    async (item) => {
      const el = await mountPhone();
      await choose(el, item);
      expect(dialog()).not.toBeNull();
      await escape();
      // It fades out over animation frames, which a fixed wait can miss.
      await vi.waitFor(() => expect(dialog()).toBeNull());
      expect(document.activeElement).toBe(trigger(el));
    },
  );

  it('Delete confirms, deletes and offers Undo', async () => {
    const el = await mountPhone();
    await choose(el, 'Delete');
    [...dialog()!.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Delete')!
      .click();
    await flush();
    expect(el.querySelector('.desk-undo-banner')!.textContent).toContain('Deleted "Shop".');
  });
});

describe('MonthView styles', () => {
  const src = readFileSync(resolve(__dirname, 'MonthView.vue'), 'utf-8');

  it('draws the shortcut hint at full strength', () => {
    expect(src.match(/\.desk-key-hint \{[^}]*\}/)![0]).not.toContain('opacity: 0.8');
  });

  it('gives Edit and Delete 44px each between 768 and 1023', () => {
    expect(src).toMatch(
      /@media \(min-width: 768px\) and \(max-width: 1023\.98px\) \{[^@]*\.desk-row-action\) \{\s*min-width: var\(--target-min\);/,
    );
  });

  it('opens a row menu upward, inside the panel that clips', () => {
    expect(src).toMatch(/\.desk-row-menu :deep\(\.desk-menu-list\) \{\s*inset-block-end: 100%;/);
  });

  it('sizes the entry columns for Glassy only, with room for the name from 1024', () => {
    const rules = src.match(/:root:not\(\[data-design\]\)[^{]*\{/g) ?? [];
    expect(rules.length).toBeGreaterThan(0);
    expect(src).toContain('min-inline-size: 11ch;');
    // :deep after :root would scope :root itself, and the column would stay.
    expect(src).toContain(':global(:root:not([data-design]) .desk-entries-table .desk-col--md)');
  });
});

describe('MonthView entries table at 1024 to 1279 (Glassy)', () => {
  let app: ReturnType<typeof createApp> | undefined;
  afterEach(() => {
    app?.unmount();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('spans the four columns that show when the category column is hidden', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    setActivePinia(createPinia());
    money.rows = [
      {
        id: 'e1',
        description: 'Shop',
        date: '2026-10-02',
        categoryId: 'c1',
        amountOriginal: 1234,
        currencyOriginal: 'EUR',
        amountDefault: 1000,
        rateToDefault: '0.81',
        rateDate: '2026-10-02',
        rateSource: 'ecb',
      },
    ] as never;
    const el = document.createElement('div');
    document.body.appendChild(el);
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: MonthView }],
    });
    await router.push('/');
    const bar = document.createElement('div');
    bar.id = 'top-bar-actions';
    document.body.appendChild(bar);
    app = createApp(MonthView);
    app.use(createPinia()).use(router).mount(el);
    await flush();
    money.rows = null;
    expect(el.querySelector('.desk-entries-rate-row td')!.getAttribute('colspan')).toBe('4');
  });
});

import { createApp } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../api/client.js';
import { useFlagsStore } from '../stores/flags.js';
import YearView from './YearView.vue';

let routerPush: (...a: unknown[]) => unknown = () => undefined;
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: (...a: unknown[]) => routerPush(...a) }),
}));
vi.mock('../api/client.js', () => ({
  ApiError: class extends Error {},
  apiFetch: vi.fn(),
}));

const months = (spent: Record<number, number>) =>
  Array.from({ length: 12 }, (_, i) => ({
    month: `2026-${String(i + 1).padStart(2, '0')}`,
    spent: spent[i + 1] ?? 0,
    budgeted: 0,
  }));

function serve(spent: Record<number, number>) {
  vi.mocked(apiFetch).mockImplementation((async (url: string) => {
    if (url.startsWith('/summary/year'))
      return { year: '2026', currency: 'GBP', months: months(spent), categories: [] };
    return { categories: [], byCategory: [] };
  }) as never);
}

async function mount() {
  document.querySelector('#top-bar-actions')?.remove();
  const bar = document.createElement('div');
  bar.id = 'top-bar-actions';
  document.body.appendChild(bar);
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp(YearView);
  app.use(createPinia());
  app.mount(el);
  await vi.waitFor(() => expect(el.querySelector('[data-tile], .desk-empty-state')).not.toBeNull());
  return { el, app };
}

describe('YearView summary tiles', () => {
  let app: ReturnType<typeof createApp> | undefined;
  afterEach(() => {
    app?.unmount();
    document.body.innerHTML = '';
  });

  it('shows Year total, Monthly average and Highest month for a known year', async () => {
    serve({ 1: 10000, 3: 30000, 6: 20000 });
    const m = await mount();
    app = m.app;
    const tiles = [...m.el.querySelectorAll('[data-tile]')];
    expect(tiles).toHaveLength(3);
    const text = tiles.map((t) => t.textContent ?? '');
    expect(text[0]).toContain('Year total');
    expect(text[0]).toContain('£600.00');
    expect(text[1]).toContain('Monthly average');
    expect(text[1]).toContain('£200.00');
    expect(text[1]).toContain('Over 3 months with spend');
    expect(text[2]).toContain('Highest month');
    expect(text[2]).toContain('Mar');
    expect(text[2]).toContain('£300.00');
  });

  it('shows only the empty state when nothing was spent', async () => {
    serve({});
    const m = await mount();
    app = m.app;
    expect(m.el.querySelectorAll('[data-tile]')).toHaveLength(0);
    expect(m.el.textContent).toContain('No expenses this year');
  });
});

describe('YearView top bar and table (finish review)', () => {
  let app: ReturnType<typeof createApp> | undefined;
  afterEach(() => {
    app?.unmount();
    document.body.innerHTML = '';
  });

  it('puts the year switcher in the top bar actions, with chevron buttons labelled by year', async () => {
    serve({ 1: 10000 });
    const m = await mount();
    app = m.app;
    const bar = document.querySelector('#top-bar-actions')!;
    expect(m.el.querySelector('.desk-year-switcher')).toBeNull();
    expect(bar.querySelector('button[aria-label="Previous year"] svg')).not.toBeNull();
    expect(bar.querySelector('button[aria-label="Next year"] svg')).not.toBeNull();
    expect(bar.querySelector('.desk-year-label')?.textContent).toMatch(/^\d{4}$/);
  });

  it('shows the table month as "Jan 2026"', async () => {
    serve({ 1: 10000 });
    const m = await mount();
    app = m.app;
    expect(m.el.querySelector('.desk-year-bars-table tbody th')?.textContent).toBe('Jan 2026');
  });
});

describe('YearView Bars | Line switch (spec 009)', () => {
  let app: ReturnType<typeof createApp> | undefined;
  const cat = (id: string, n: number) => ({
    id,
    name: `Cat ${id}`,
    colour: '#336699',
    total: 1000 - n,
    months: Array.from({ length: 12 }, (_, i) => (i === 0 ? 1000 - n : 0)),
  });
  const cats = ['a', 'b', 'c', 'd', 'e', 'f'].map(cat);
  const push = vi.fn();

  async function mountWith(flagOn: boolean) {
    vi.mocked(apiFetch).mockImplementation((async (url: string) => {
      if (url.startsWith('/summary/year'))
        return { year: '2026', currency: 'GBP', months: months({ 1: 10000 }), categories: cats };
      return { categories: [], byCategory: [] };
    }) as never);
    const pinia = createPinia();
    setActivePinia(pinia);
    useFlagsStore().flags = flagOn ? { 'charts.year_lines': true } : {};
    document.querySelector('#top-bar-actions')?.remove();
    const bar = document.createElement('div');
    bar.id = 'top-bar-actions';
    document.body.appendChild(bar);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const a = createApp(YearView);
    a.use(pinia);
    a.mount(el);
    app = a;
    await vi.waitFor(() => expect(el.querySelector('[data-tile]')).not.toBeNull());
    return el;
  }
  const lineTab = (el: Element) =>
    [...el.querySelectorAll<HTMLElement>('[role="tab"]')].find(
      (t) => t.textContent?.trim() === 'Line',
    )!;
  const pressed = (el: Element) =>
    [...el.querySelectorAll('.desk-year-lines-chip[aria-pressed="true"]')].map((c) =>
      c.getAttribute('data-chip'),
    );

  beforeEach(() => {
    localStorage.clear();
    push.mockClear();
    routerPush = push;
  });
  afterEach(() => {
    app?.unmount();
    document.body.innerHTML = '';
  });

  it('has no switch and draws bars with the flag off', async () => {
    const el = await mountWith(false);
    expect(el.querySelector('[role="tablist"]')).toBeNull();
    expect(el.querySelector('.desk-year-bars')).not.toBeNull();
  });

  it('shows Bars selected by default with the flag on', async () => {
    const el = await mountWith(true);
    const selected = el.querySelector('[role="tab"][aria-selected="true"]');
    expect(selected?.textContent?.trim()).toBe('Bars');
    expect(el.querySelector('.desk-year-lines')).toBeNull();
  });

  it('keeps the active chart inside the panel the selected tab controls', async () => {
    const el = await mountWith(true);
    const panelOf = () =>
      el.querySelector(
        `#${CSS.escape(el.querySelector('[role="tab"][aria-selected="true"]')!.getAttribute('aria-controls')!)}`,
      )!;
    expect(panelOf().getAttribute('role')).toBe('tabpanel');
    expect(panelOf().querySelector('.desk-year-bars')).not.toBeNull();
    lineTab(el).click();
    await vi.waitFor(() => expect(panelOf().querySelector('.desk-year-lines')).not.toBeNull());
  });

  it('choosing Line draws the top five categories with the default lines and remembers it', async () => {
    const el = await mountWith(true);
    lineTab(el).click();
    await vi.waitFor(() => expect(el.querySelector('.desk-year-lines')).not.toBeNull());
    expect(el.querySelectorAll('.desk-year-lines-chip')).toHaveLength(6);
    expect(pressed(el)).toEqual(['total', 'a', 'b', 'c']);
    expect(localStorage.getItem('desk.year.chart')).toBe('line');
  });

  it('honours stored chart and line choices on mount', async () => {
    localStorage.setItem('desk.year.chart', 'line');
    localStorage.setItem('desk.year.lines', JSON.stringify(['e', 'total', 'gone']));
    const el = await mountWith(true);
    await vi.waitFor(() => expect(el.querySelector('.desk-year-lines')).not.toBeNull());
    expect(pressed(el).sort()).toEqual(['e', 'total']);
  });

  it('ignores a stored line choice when the flag is off', async () => {
    localStorage.setItem('desk.year.chart', 'line');
    const el = await mountWith(false);
    expect(el.querySelector('.desk-year-lines')).toBeNull();
  });

  it('writes the lines when a chip is toggled', async () => {
    const el = await mountWith(true);
    lineTab(el).click();
    await vi.waitFor(() => expect(el.querySelector('.desk-year-lines')).not.toBeNull());
    el.querySelector<HTMLElement>('[data-chip="d"]')!.click();
    await vi.waitFor(() =>
      expect(JSON.parse(localStorage.getItem('desk.year.lines')!)).toContain('d'),
    );
  });

  it('routes to the month chosen in the line view', async () => {
    const el = await mountWith(true);
    lineTab(el).click();
    await vi.waitFor(() => expect(el.querySelector('.desk-year-lines')).not.toBeNull());
    el.querySelector<HTMLElement>('.desk-year-lines-chart button[aria-label]')!.click();
    expect(push).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'home',
        query: { month: expect.stringMatching(/^2026-\d\d$/) },
      }),
    );
  });
});

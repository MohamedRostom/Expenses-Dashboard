// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import DataTable from './DataTable.vue';

const categories = [
  { id: 'a', name: 'Rent', spent: 500, budget: 1000 },
  { id: 'b', name: 'Food', spent: 100, budget: null },
];

async function mount(props: Record<string, unknown> = {}) {
  const el = document.createElement('div');
  createApp({ render: () => h(DataTable, { categories, ...props }) }).mount(el);
  await nextTick();
  return el;
}

describe('DataTable', () => {
  it("renders today's markup by default: no caption, plain headers, no dense class", async () => {
    const el = await mount();
    expect(el.querySelector('caption')).toBeNull();
    expect(el.querySelector('th button')).toBeNull();
    expect(el.querySelector('table')?.classList.contains('desk-data-table--dense')).toBe(false);
    expect(el.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(el.textContent).toContain('5.00');
  });

  it('renders a caption', async () => {
    const el = await mount({ caption: 'Spend by category' });
    expect(el.querySelector('caption')?.textContent).toBe('Spend by category');
  });

  it('adds the dense class', async () => {
    const el = await mount({ dense: true });
    expect(el.querySelector('table')?.classList.contains('desk-data-table--dense')).toBe(true);
  });

  it('sortable headers are buttons with aria-sort and toggle on click', async () => {
    const el = await mount({ sortable: true });
    const ths = [...el.querySelectorAll('thead th')];
    expect(ths.every((th) => th.querySelector('button'))).toBe(true);
    expect(ths.map((th) => th.getAttribute('aria-sort'))).toEqual(['none', 'none', 'none', 'none']);
    ths[1]!.querySelector('button')!.click();
    await nextTick();
    expect(el.querySelectorAll('thead th')[1]!.getAttribute('aria-sort')).toBe('ascending');
    // ascending by spent: Food (100) before Rent (500)
    expect(el.querySelector('tbody th')?.textContent).toBe('Food');
    el.querySelectorAll('thead th')[1]!.querySelector('button')!.click();
    await nextTick();
    expect(el.querySelectorAll('thead th')[1]!.getAttribute('aria-sort')).toBe('descending');
    expect(el.querySelector('tbody th')?.textContent).toBe('Rent');
  });
});

describe('DataTable board mode (T032)', () => {
  it('renders the given columns as heads and the default slot as the body', async () => {
    const el = document.createElement('div');
    createApp({
      render: () =>
        h(
          DataTable,
          {
            categories: [],
            caption: 'Entries',
            columns: [
              { key: 'date', label: 'Date' },
              { key: 'amount', label: 'Amount', align: 'end' },
            ],
          },
          { default: () => h('tr', [h('td', '15 Sep'), h('td', '£1.00')]) },
        ),
    }).mount(el);
    await nextTick();
    expect([...el.querySelectorAll('thead th')].map((t) => t.textContent)).toEqual([
      'Date',
      'Amount',
    ]);
    expect(el.querySelector('caption')?.textContent).toBe('Entries');
    expect(el.querySelectorAll('tbody tr')).toHaveLength(1);
  });
});

describe('DataTable board column sizing (T048)', () => {
  it('the category column is a fixed rem width so the item column takes the free width', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/components/DataTable.vue', 'utf8');
    expect(src).not.toContain('width: 30%');
    expect(src).toMatch(/td\.desk-col--md\) \{[^}]*width: 8rem/);
  });
});

describe('DataTable phone rows (finish review)', () => {
  it('puts date and category on one ellipsised meta line below 480, so a row stays short', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/components/DataTable.vue', 'utf8');
    const phone = src.slice(src.indexOf('@media (max-width: 479px)'), src.indexOf('/* Heads take'));
    expect(phone).toMatch(/\.desk-item--meta\) \{[^}]*display: grid/);
    expect(phone).toMatch(/\.desk-item--meta > \.desk-item-cat\) \{[^}]*white-space: nowrap/);
    expect(phone).toMatch(/\.desk-item--meta > \.desk-item-cat\) \{[^}]*text-overflow: ellipsis/);
  });
});

describe('DataTable column-mode sorting (BUG-010)', () => {
  const columns = [
    { key: 'date', label: 'Date', sortable: true },
    { key: 'item', label: 'Item' },
    { key: 'amount', label: 'Amount', sortable: true },
  ];
  async function mountCols(sort: { key: string; dir: 'asc' | 'desc' } | null) {
    const el = document.createElement('div');
    const calls: unknown[] = [];
    createApp({
      render: () =>
        h(DataTable, { columns, sort, 'onUpdate:sort': (v: unknown) => calls.push(v) }, () => []),
    }).mount(el);
    await nextTick();
    return { el, calls };
  }

  it('sortable heads are buttons with aria-sort; others are plain', async () => {
    const { el } = await mountCols({ key: 'date', dir: 'desc' });
    const ths = [...el.querySelectorAll('thead th')];
    expect(ths.map((t) => t.getAttribute('aria-sort'))).toEqual(['descending', null, 'none']);
    expect(ths.map((t) => !!t.querySelector('button'))).toEqual([true, false, true]);
  });

  it('shows ascending on the current column', async () => {
    const { el } = await mountCols({ key: 'amount', dir: 'asc' });
    expect(el.querySelectorAll('thead th')[2]!.getAttribute('aria-sort')).toBe('ascending');
  });

  it('a new column emits desc; the current one flips', async () => {
    const { el, calls } = await mountCols({ key: 'date', dir: 'desc' });
    el.querySelectorAll('thead th')[2]!.querySelector('button')!.click();
    el.querySelectorAll('thead th')[0]!.querySelector('button')!.click();
    expect(calls).toEqual([
      { key: 'amount', dir: 'desc' },
      { key: 'date', dir: 'asc' },
    ]);
  });
});

describe('DataTable borders', () => {
  // Collapsed borders are painted by the table, so they stay put while a row glides over them.
  it('belong to the cells, so a moving row takes its divider with it', () => {
    const source = readFileSync('src/components/DataTable.vue', 'utf8');
    expect(source).toMatch(
      /\.desk-data-table \{[^}]*border-collapse: separate;\s*border-spacing: 0;/,
    );
  });
});

// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import YearLines from './YearLines.vue';

const total = Array.from({ length: 12 }, (_, i) => ({
  month: `2026-${String(i + 1).padStart(2, '0')}`,
  spent: 100000 + i * 1000,
  budgeted: 200000,
}));
total[2] = { month: '2026-03', spent: 123400, budgeted: 100000 };
const mk = (id: string, name: string, colour: string, base: number) => ({
  id,
  name,
  colour,
  months: Array.from({ length: 12 }, (_, i) => (i === 2 ? 21000 : base)),
});
const cats = [mk('g', 'Groceries', '#112233', 20000), mk('t', 'Transport', '#445566', 5000)];

async function mount(over: Record<string, unknown> = {}) {
  const el = document.createElement('div');
  const emitted: Record<string, unknown[][]> = {};
  const props = {
    total,
    categories: cats,
    visible: ['total', 'g', 't'],
    currency: 'GBP',
    currentMonth: '2026-12',
    formatMoney: (m: number) =>
      `£${(m / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 })}`,
    formatMonth: (m: string) => (m === '2026-03' ? 'Mar 2026' : m === '2026-12' ? 'Dec 2026' : m),
    onSelect: (...a: unknown[]) => (emitted.select ??= []).push(a),
    'onUpdate:visible': (...a: unknown[]) => (emitted.visible ??= []).push(a),
    ...over,
  };
  createApp({ render: () => h(YearLines, props) }).mount(el);
  await nextTick();
  return { el, emitted };
}
const pts = (el: Element, id: string) =>
  el
    .querySelector(`polyline[data-series="${id}"]`)!
    .getAttribute('points')!
    .trim()
    .split(/\s+/)
    .map((p) => p.split(',').map(Number) as [number, number]);

describe('YearLines', () => {
  it('draws one polyline per visible id and none for hidden ids', async () => {
    const { el } = await mount({ visible: ['total', 'g'] });
    expect([...el.querySelectorAll('polyline')].map((p) => p.dataset.series).sort()).toEqual([
      'g',
      'total',
    ]);
  });

  it('draws Total thicker and last among the polylines', async () => {
    const { el } = await mount();
    const lines = [...el.querySelectorAll('polyline')];
    expect(lines.at(-1)!.dataset.series).toBe('total');
    expect(lines.at(-1)!.getAttribute('class')).toContain('desk-year-lines-total');
    expect(lines[0]!.getAttribute('class')).not.toContain('desk-year-lines-total');
  });

  it('strokes category lines in the category colour', async () => {
    const { el } = await mount();
    expect(el.querySelector('polyline[data-series="g"]')!.getAttribute('stroke')).toBe('#112233');
  });

  it('fits the scale to the visible lines: hiding the largest makes the rest taller', async () => {
    const all = await mount();
    const only = await mount({ visible: ['g', 't'] });
    const before = pts(all.el, 'g');
    const after = pts(only.el, 'g');
    expect(after[0]![1]).toBeLessThan(before[0]![1]);
  });

  it('keeps coordinates finite when every visible line is zero', async () => {
    const zero = { ...cats[0]!, months: Array(12).fill(0) };
    const { el } = await mount({ categories: [zero], visible: ['g'] });
    for (const [x, y] of pts(el, 'g')) {
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
    }
  });

  it('draws no point after the current month', async () => {
    const n = async (currentMonth: string) =>
      (await mount({ currentMonth })).el.querySelectorAll('[data-point][data-series="g"]').length;
    expect(await n('2026-03')).toBe(3);
    expect(await n('2025-12')).toBe(0);
    expect(await n('2027-01')).toBe(12);
  });

  it('marks an over-budget month on Total and in its label', async () => {
    const { el } = await mount();
    expect(el.querySelectorAll('[data-point][data-over-budget]').length).toBe(1);
    expect(el.querySelector('button[data-month="2026-03"]')!.getAttribute('aria-label')).toContain(
      'over budget',
    );
  });

  it('does not mark a month that spends exactly its budget', async () => {
    const onBudget = total.map((m, i) => (i === 4 ? { ...m, spent: 200000 } : m));
    const { el } = await mount({ total: onBudget });
    expect(el.querySelectorAll('[data-point][data-over-budget]').length).toBe(1);
    expect(
      el.querySelector('button[data-month="2026-05"]')!.getAttribute('aria-label'),
    ).not.toContain('over budget');
  });

  it('labels month buttons with every visible value, or "no data yet"', async () => {
    const { el } = await mount({ visible: ['total', 'g'], currentMonth: '2026-03' });
    expect(el.querySelector('button[data-month="2026-03"]')!.getAttribute('aria-label')).toContain(
      'Mar 2026: Total £1,234.00, Groceries £210.00',
    );
    expect(el.querySelector('button[data-month="2026-12"]')!.getAttribute('aria-label')).toBe(
      'Dec 2026: no data yet',
    );
  });

  it('emits select with the month', async () => {
    const { el, emitted } = await mount();
    (el.querySelector('button[data-month="2026-03"]') as HTMLElement).click();
    expect(emitted.select).toEqual([['2026-03']]);
  });

  it('toggles chips and keeps the last line on', async () => {
    const { el, emitted } = await mount();
    expect(el.querySelectorAll('button[data-chip]').length).toBe(3);
    (el.querySelector('button[data-chip="g"]') as HTMLElement).click();
    expect(emitted.visible).toEqual([[['total', 't']]]);

    const one = await mount({ visible: ['total'] });
    const chip = one.el.querySelector('button[data-chip="total"]') as HTMLElement;
    expect(chip.getAttribute('aria-disabled')).toBe('true');
    expect(chip.getAttribute('title')).toBe('At least one line stays on');
    chip.click();
    expect(one.emitted.visible).toBeUndefined();
  });

  it('renders only Total with no categories', async () => {
    const { el } = await mount({ categories: [], visible: ['total'] });
    expect(el.querySelectorAll('button[data-chip]').length).toBe(1);
    expect(el.querySelectorAll('polyline').length).toBe(1);
  });

  it('exposes the full name of a long category on its chip', async () => {
    const name = 'N'.repeat(60);
    const { el } = await mount({ categories: [mk('x', name, '#000', 1)], visible: ['total'] });
    expect(el.querySelector('button[data-chip="x"]')!.textContent).toContain(name);
  });

  it('has a table with Month, Total, Budgeted and visible categories in chip order', async () => {
    const { el } = await mount({ visible: ['t', 'total'] });
    expect([...el.querySelectorAll('thead th')].map((t) => t.textContent!.trim())).toEqual([
      'Month',
      'Total',
      'Budgeted',
      'Transport',
    ]);
  });

  it('keeps the svg, tick labels and markers in one plot box with matching coordinates', async () => {
    const { el } = await mount();
    const plot = el.querySelector('.desk-year-lines-plot')!;
    expect(plot.querySelector('svg')).not.toBeNull();
    expect(plot.querySelectorAll('.desk-year-lines-tick').length).toBe(3);
    expect(plot.querySelectorAll('[data-point]').length).toBe(
      el.querySelectorAll('[data-point]').length,
    );
    const dot = plot.querySelector('[data-point][data-series="g"]') as HTMLElement;
    expect(parseFloat(dot.style.top)).toBeCloseTo(pts(el, 'g')[0]![1], 5);
    expect(parseFloat(dot.style.left)).toBeCloseTo((pts(el, 'g')[0]![0] / 120) * 100, 5);
  });

  it('puts the table in a named, scrollable region', async () => {
    const { el } = await mount();
    const region = el.querySelector('[role="region"]')!;
    expect(region.getAttribute('aria-label')).toBeTruthy();
    expect(region.getAttribute('tabindex')).toBe('0');
    expect(region.querySelector('table')).not.toBeNull();
  });

  it('draws Total points after every category point', async () => {
    const { el } = await mount();
    const ids = [...el.querySelectorAll('[data-point]')].map((d) => d.getAttribute('data-series'));
    expect(ids.lastIndexOf('g')).toBeLessThan(ids.indexOf('total'));
    expect(ids.lastIndexOf('t')).toBeLessThan(ids.indexOf('total'));
  });

  it('shows an Over budget legend only when a drawn month is over budget', async () => {
    const { el } = await mount();
    expect(el.querySelector('[data-legend="over-budget"]')?.textContent).toContain('Over budget');
    const calm = await mount({ total: total.map((m) => ({ ...m, budgeted: 0 })) });
    expect(calm.el.querySelector('[data-legend="over-budget"]')).toBeNull();
  });

  it('drops the Over budget legend and label suffix when Total is off', async () => {
    const { el } = await mount({ visible: ['g'] });
    expect(el.querySelector('[data-legend="over-budget"]')).toBeNull();
    const labels = [...el.querySelectorAll('[data-month]')].map((b) =>
      b.getAttribute('aria-label'),
    );
    expect(labels.join('|')).not.toContain('over budget');
  });

  it('places the chips after the chart and before the table', async () => {
    const { el } = await mount();
    const chips = el.querySelector('.desk-year-lines-chips')!;
    const chart = el.querySelector('.desk-year-lines-chart')!;
    const table = el.querySelector('table')!;
    expect(chart.compareDocumentPosition(chips) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chips.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens a month from its table row, except months with no data yet', async () => {
    const { el, emitted } = await mount({ currentMonth: '2026-06' });
    const rows = [...el.querySelectorAll('tbody tr')];
    (rows[2]!.querySelector('th button') as HTMLButtonElement).click();
    expect(emitted.select).toEqual([['2026-03']]);
    expect(rows[8]!.querySelector('th button')).toBeNull();
    expect(rows[8]!.querySelector('th')!.textContent).toContain('2026-09');
  });
});

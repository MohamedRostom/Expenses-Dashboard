import { createPinia, setActivePinia } from 'pinia';
import { createApp, nextTick, type Component } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it, vi } from 'vitest';
import type { WidgetT } from '@desk/contracts';

vi.mock('../../api/client.js', () => ({ apiFetch: vi.fn(), ApiError: class extends Error {} }));

type Figures = NonNullable<Extract<WidgetT, { kind: 'spend_pace' }>['figures']>;
const BASE: Figures = {
  spentMinor: 62000,
  budgetMinor: 100000,
  pct: 62,
  daysLeft: 9,
  dailyToBudgetMinor: 4222,
  overBudget: false,
};

async function mount(figures: Figures) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { useSessionStore } = await import('../../stores/session.js');
  useSessionStore().user = { defaultCurrency: 'GBP' } as never;
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/categories', component: {} as Component }],
  });
  const { default: W } = await import('./SpendPaceWidget.vue');
  const el = document.createElement('div');
  createApp(W, { figures }).use(pinia).use(router).mount(el);
  await nextTick();
  return el;
}

const MONTH: Figures = { ...BASE, daysInMonth: 30 };
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
const part = (el: Element, c: string) => el.querySelector<HTMLElement>(`.desk-range-bar${c}`);

describe('SpendPaceWidget', () => {
  it('shows spent, percent, the bar with today marked, budget, days left and daily amount', async () => {
    const el = await mount(MONTH);
    expect(text(el)).toContain('£620.00 GBP');
    expect(text(el)).toContain('62%');
    expect(text(el)).toContain('of £1,000.00 GBP · 9 days left');
    expect(text(el)).toContain('£42.22 GBP a day to stay on budget');
    expect(text(el)).toContain('Day 22 of 30');
    expect(part(el, '-fill')!.style.right).toBe('38%');
    expect(part(el, '-fill')!.style.background).toBe('var(--color-accent)');
    expect(parseFloat(part(el, '-tick')!.style.left)).toBeCloseTo((22 / 30) * 100);
    expect(el.querySelector('.desk-over')).toBeNull();
  });

  it('has no day mark when the length of the month is unknown', async () => {
    const el = await mount(BASE);
    expect(part(el, '')).not.toBeNull();
    expect(part(el, '-tick')).toBeNull();
    expect(text(el)).not.toContain('Day ');
  });

  it('says by how much the budget is passed, on a full critical bar', async () => {
    const el = await mount({
      ...MONTH,
      spentMinor: 120000,
      pct: 120,
      overBudget: true,
      dailyToBudgetMinor: 0,
    });
    expect(text(el)).toContain('Over budget by £200.00 GBP');
    expect(text(el)).not.toContain('a day to stay');
    expect(el.querySelector('.desk-over')).not.toBeNull();
    expect(part(el, '-fill')!.style.right).toBe('0%');
    expect(part(el, '-fill')!.style.background).toBe('var(--color-critical)');
  });

  it('fills the bar and shows no percent for a budget of 0 that is passed', async () => {
    const el = await mount({
      ...MONTH,
      budgetMinor: 0,
      pct: null,
      overBudget: true,
      dailyToBudgetMinor: null,
    });
    expect(part(el, '-fill')!.style.right).toBe('0%');
    expect(text(el)).not.toMatch(/%|null|NaN/);
  });

  it.each([
    ['refunds take spending below 0', { spentMinor: -5000, pct: -5 }],
    ['a budget of 0 has nothing spent', { spentMinor: 0, budgetMinor: 0, pct: null }],
  ])('draws no filled stretch when %s', async (_name, change) => {
    const el = await mount({ ...MONTH, ...change });
    expect(part(el, '')).not.toBeNull();
    expect(part(el, '-fill')).toBeNull();
    expect(text(el)).not.toMatch(/null|NaN/);
  });

  it('links to categories when there is no budget, with no bar', async () => {
    const el = await mount({ ...MONTH, budgetMinor: null, pct: null, dailyToBudgetMinor: null });
    expect(el.querySelector('a')?.getAttribute('href')).toBe('/categories');
    expect(text(el)).toContain('£620.00 GBP');
    expect(part(el, '')).toBeNull();
  });
});

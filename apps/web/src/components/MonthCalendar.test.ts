import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import MonthCalendar from './MonthCalendar.vue';
import { useExpensesStore } from '../stores/expenses.js';

const row = (id: string, date: string, amountDefault: number | null) => ({
  id,
  date,
  amountDefault,
  amountOriginal: 500,
  currencyOriginal: 'EUR',
});

describe('MonthCalendar', () => {
  afterEach(() => (document.body.innerHTML = ''));

  async function mount() {
    const pinia = createPinia();
    setActivePinia(pinia);
    useExpensesStore().expenses = [
      row('a', '2026-08-03', 1270000),
      row('b', '2026-08-05', null),
      row('c', '2026-08-25', 100),
    ] as never;
    const el = document.createElement('div');
    document.body.appendChild(el);
    createApp(() => h(MonthCalendar, { month: '2026-08', currency: 'GBP', today: '2026-08-15' }))
      .use(pinia)
      .mount(el);
    await nextTick();
    const day = (n: number) => el.querySelector(`td[data-date$="-${String(n).padStart(2, '0')}"]`)!;
    return {
      figure: (n: number) => day(n).querySelector('.desk-calendar-figure')?.textContent ?? null,
      words: (n: number) => day(n).querySelector('.desk-calendar-words')!.textContent!,
    };
  }

  it('reads a past day with no spend as zero, and leaves a day ahead blank', async () => {
    const { figure, words } = await mount();
    expect(figure(4)).toBe('0');
    expect(words(4)).toContain('nothing spent');
    expect(figure(20)).toBeNull();
    expect(words(20)).not.toContain('nothing spent');
    expect(figure(25)).toBe('1'); // already entered, so shown
  });

  it('does not say nothing was spent on a day with only a pending rate', async () => {
    const { words } = await mount();
    expect(words(5)).toContain('1 rate pending, not in the total');
    expect(words(5)).not.toContain('nothing spent');
  });

  it('writes the short figure in English, whatever the browser, so it fits its square', async () => {
    const { figure } = await mount();
    expect(figure(3)).toBe('12.7K');
  });
});

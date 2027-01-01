import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick, reactive } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MonthCalendar from './MonthCalendar.vue';
import { useExpensesStore } from '../stores/expenses.js';

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('../api/client.js', () => ({ apiFetch: api.fetch, ApiError: class extends Error {} }));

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

describe('MonthCalendar over more than one page', () => {
  let app: ReturnType<typeof createApp> | undefined;
  afterEach(() => {
    app?.unmount();
    document.body.innerHTML = '';
    api.fetch.mockReset();
  });

  /** A request the test answers by hand. */
  function held() {
    let answer!: (rows: unknown[]) => void;
    const promise = new Promise((res) => {
      answer = (rows) => res({ expenses: rows, nextCursor: null });
    });
    api.fetch.mockReturnValueOnce(promise);
    return answer;
  }
  const settle = async () => {
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
  };

  function mount() {
    const pinia = createPinia();
    setActivePinia(pinia);
    const store = useExpensesStore();
    const props = reactive({ month: '2026-08', currency: 'GBP', today: '2026-12-01' });
    /** What loadMonth does: rows, summary and cursor of one month at once. */
    const load = (month: string, cursor: string | null) => {
      props.month = month;
      store.expenses = [row(`first-${month}`, `${month}-01`, 100)] as never;
      store.summary = { month } as never;
      store.nextCursor = cursor;
    };
    load('2026-08', 'c1');
    const el = document.createElement('div');
    document.body.appendChild(el);
    app = createApp(() => h(MonthCalendar, { ...props }));
    app.use(pinia).mount(el);
    const figure = () =>
      el.querySelector('td[data-date$="-01"] .desk-calendar-figure')?.textContent ?? null;
    return { el, load, figure };
  }

  it('drops the pages of a month left while they were still arriving', async () => {
    const august = held();
    const september = held();
    const { load, figure } = mount();
    load('2026-09', 's1');
    await settle();
    september([row('s2', '2026-09-01', 200)]);
    await settle();
    expect(figure()).toBe('3');
    august([row('a2', '2026-08-01', 900)]);
    await settle();
    expect(figure()).toBe('3');
  });

  it('shows no total from pages that started at another cursor', async () => {
    held()([row('a2', '2026-08-01', 900)]);
    const { load, figure } = mount();
    await settle();
    expect(figure()).toBe('10');
    const again = held();
    load('2026-08', 'c2'); // an entry added past the first page moves the cursor
    await settle();
    expect(figure()).toBeNull();
    again([row('a2', '2026-08-01', 900)]);
    await settle();
    expect(figure()).toBe('10');
  });

  it('reads the pages afresh on coming back to a month', async () => {
    held()([row('a2', '2026-08-01', 900)]);
    const { load, figure } = mount();
    await settle();
    load('2026-09', null);
    await settle();
    held();
    load('2026-08', 'c1');
    await settle();
    expect(figure()).toBeNull();
  });

  it('shows no earlier pages while a retry is reading them again', async () => {
    held()([row('a2', '2026-08-01', 900)]);
    const { el, load, figure } = mount();
    await settle();
    api.fetch.mockRejectedValueOnce(new Error('offline'));
    load('2026-08', 'c1');
    await settle();
    held();
    el.querySelector<HTMLButtonElement>('.desk-calendar-note button')!.click();
    await settle();
    expect(figure()).toBeNull();
  });
});

describe('MonthCalendar and entries waiting to sync', () => {
  afterEach(() => (document.body.innerHTML = ''));

  it('marks their day, leaves them out of its total and says so', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const props = { month: '2026-08', currency: 'GBP', today: '2026-08-15' };
    createApp(() => h(MonthCalendar, { ...props, queued: ['2026-08-04', '2026-08-20'] }))
      .use(pinia)
      .mount(el);
    await nextTick();
    for (const date of ['2026-08-04', '2026-08-20']) {
      const day = el.querySelector(`td[data-date="${date}"]`)!;
      expect(day.querySelector('.desk-calendar-waiting')).not.toBeNull();
      expect(day.textContent).toContain('1 entry waiting to sync, not in the total');
      expect(day.textContent).not.toContain('nothing spent');
    }
    expect(el.querySelector('.desk-calendar-note')!.textContent).toContain(
      '2 entries waiting to sync are left out',
    );
  });
});

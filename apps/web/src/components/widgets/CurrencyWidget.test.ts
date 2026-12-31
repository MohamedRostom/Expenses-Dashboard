import { createPinia, setActivePinia } from 'pinia';
import { createApp, nextTick } from 'vue';
import type { Component } from 'vue';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { CurrencyRowT, WidgetT } from '@desk/contracts';
import { formatTradingDay } from '../../utils/format.js';

vi.mock('../../api/widgets.js', () => ({
  patchWidget: vi.fn(),
  createWidget: vi.fn(),
}));
vi.mock('../../api/client.js', () => ({
  apiFetch: vi.fn(async () => ({
    currencies: ['GBP', 'EUR', 'USD', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD'].map((code) => ({
      code,
      name: code,
      exponent: 2,
    })),
  })),
  ApiError: class extends Error {},
}));

const flush = async () => {
  for (let i = 0; i < 5; i++) await nextTick();
  await new Promise((r) => setTimeout(r, 0));
  await nextTick();
};

// Cold-importing the sheet's component graph takes several seconds under full parallel load and
// was charged to the first settings test's 5 s timeout; warm the module cache once instead.
beforeAll(async () => {
  await Promise.all([import('./CurrencyWidget.vue'), import('./WidgetSettingsSheet.vue')]);
}, 60_000);

/** The file's single createApp call site (vue/one-component-per-file counts each call). */
const newApp = (c: Component, props: Record<string, unknown>) => createApp(c, props);

async function mountRows(rows: CurrencyRowT[]) {
  const { default: CurrencyWidget } = await import('./CurrencyWidget.vue');
  const el = document.createElement('div');
  const app = newApp(CurrencyWidget, { rows });
  app.mount(el);
  await nextTick();
  return { el, app };
}

const row = (over: Partial<Extract<CurrencyRowT, { rate: number }>> = {}): CurrencyRowT => ({
  code: 'EUR',
  rate: 1.1634,
  rateDate: '2026-10-02',
  prevChange: { pct: 0.4, direction: 'up' },
  monthChange: { pct: 1.2, direction: 'down', since: '2026-09-02' },
  ...over,
});

describe('CurrencyWidget', () => {
  it('shows rate, date, both changes as accessible text, and the since label', async () => {
    const { el, app } = await mountRows([row()]);
    const t = el.textContent ?? '';
    expect(t).toContain('EUR');
    expect(t).toContain('1.1634');
    expect(t).toContain(`Rate of ${formatTradingDay('2026-10-02')}`);
    expect(t).toContain('up 0.4%');
    expect(t).toContain('down 1.2%');
    expect(t).toContain('since 2026-09-02');
    app.unmount();
  });

  it('formats a whole-number change to one decimal', async () => {
    const { el, app } = await mountRows([row({ prevChange: { pct: 12, direction: 'up' } })]);
    expect(el.textContent).toContain('up 12.0%');
    app.unmount();
  });

  it('says "not available yet" for both changes when changes are pending', async () => {
    const { el, app } = await mountRows([
      row({ changesPending: true, prevChange: null, monthChange: null }),
    ]);
    expect(el.textContent?.match(/not available yet/g)).toHaveLength(2);
    app.unmount();
  });

  it('shows a pending row as its code with "rate not available yet"', async () => {
    const { el, app } = await mountRows([{ code: 'CAD', pending: true }]);
    expect(el.textContent).toContain('CAD');
    expect(el.textContent).toContain('rate not available yet');
    app.unmount();
  });

  it('shows the default currency row without figures', async () => {
    const { el, app } = await mountRows([{ code: 'GBP', isDefault: true }]);
    expect(el.textContent).toContain('your default currency');
    expect(el.textContent).not.toMatch(/\d\.\d/);
    app.unmount();
  });
});

const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

async function mountWithDefault(rows: CurrencyRowT[], defaultCode = 'USD') {
  const { default: CurrencyWidget } = await import('./CurrencyWidget.vue');
  const el = document.createElement('div');
  newApp(CurrencyWidget, { rows, defaultCode }).mount(el);
  await nextTick();
  const type = async (value: string) => {
    const input = el.querySelector<HTMLInputElement>('input')!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await nextTick();
  };
  return { el, type };
}

describe('CurrencyWidget leads with the rate', () => {
  it('says what one unit is worth, the date of the rate, and both changes in words', async () => {
    const { el } = await mountWithDefault([row()]);
    const tile = el.querySelector('.desk-currency-row')!;
    expect(text(tile)).toContain('1 EUR = 1.1634 USD');
    expect(text(tile)).toContain(`Rate of ${formatTradingDay('2026-10-02')}`);
    const changes = [...tile.querySelectorAll<HTMLElement>('.desk-currency-change')];
    expect(changes.map((c) => c.dataset.direction)).toEqual(['up', 'down']);
    expect(text(changes[0]!)).toBe('Day ▲ up 0.4%');
    expect(text(changes[1]!)).toContain('30 days ▼ down 1.2%');
    expect(changes[1]!.title).toBe('since 2026-09-02');
    expect(changes[1]!.querySelector('.desk-currency-since')?.textContent).toBe('since 2026-09-02');
  });
  it('without a default currency the lead is the bare rate', async () => {
    const { el } = await mountRows([row()]);
    expect(text(el)).toContain('1 EUR = 1.1634 Rate of');
  });
  it('an amount takes over the lead in place, and clearing it restores the rate', async () => {
    const { el, type } = await mountWithDefault([row()]);
    const shape = () =>
      [...el.querySelectorAll('.desk-currency-row, .desk-currency-row *')].map((e) => e.className);
    const before = shape();
    await type('10');
    expect(text(el)).toContain('10 EUR = 11.63 USD');
    expect(text(el)).toContain(`Rate 1.1634, ${formatTradingDay('2026-10-02')}`);
    expect(shape()).toEqual(before);
    await type('');
    expect(text(el)).toContain('1 EUR = 1.1634 USD');
  });
  it('says each result in a hidden status region that is there before any amount', async () => {
    const { el, type } = await mountWithDefault([row(), { code: 'CAD', pending: true }]);
    const status = el.querySelector('input ~ [role="status"]')!;
    expect(status.textContent).toBe('');
    await type('10');
    expect(el.querySelector('[role="status"]')).toBe(status);
    expect(status.textContent).toBe('10 EUR = 11.63 USD');
    await type('');
    expect(status.textContent).toBe('');
  });
  it('puts the converter, named "Convert", after the list', async () => {
    const { el } = await mountWithDefault([row()]);
    const input = el.querySelector('input')!;
    expect(el.querySelector(`label[for="${input.id}"]`)?.textContent).toBe('Convert');
    expect(
      el.querySelector('ul')!.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe('currency settings', () => {
  async function mountSettings(codes: string[]) {
    const api = await import('../../api/widgets.js');
    vi.mocked(api.patchWidget).mockResolvedValue({ widget: {} as WidgetT });
    const { useSessionStore } = await import('../../stores/session.js');
    const { default: Sheet } = await import('./WidgetSettingsSheet.vue');
    const pinia = createPinia();
    setActivePinia(pinia);
    useSessionStore().$patch({ user: { defaultCurrency: 'GBP' } as never });
    const widget = {
      id: 'w1',
      kind: 'currency',
      position: 0,
      starred: true,
      settings: { currencies: codes },
      state: 'ready',
      asOf: '2026-10-03T12:00:00Z',
    } as WidgetT;
    const app = newApp(Sheet, { open: true, widget }).use(pinia);
    app.mount(document.createElement('div'));
    await flush();
    return { app, api };
  }
  const box = (code: string) =>
    document.querySelector<HTMLInputElement>(`input[type="checkbox"][value="${code}"]`)!;

  it('patches settings when a currency is ticked, and disables the default with a reason', async () => {
    const { app, api } = await mountSettings(['EUR']);
    expect(box('GBP').disabled).toBe(true);
    expect(document.body.textContent).toContain('your default currency');
    box('USD').click();
    await flush();
    expect(api.patchWidget).toHaveBeenCalledWith('w1', {
      settings: { currencies: ['EUR', 'USD'] },
    });
    app.unmount();
  });

  it('caps at six with a message and no second-widget button', async () => {
    const { app } = await mountSettings(['EUR', 'USD', 'JPY', 'CHF', 'CAD', 'AUD']);
    expect(box('NZD').disabled).toBe(true);
    expect(document.body.textContent).toContain('six');
    expect(document.body.textContent).not.toContain('Add a second currency widget');
    app.unmount();
  });
});

describe('CurrencyWidget converter (review 2026-11-25)', () => {
  it('converts a typed amount of each currency into the default currency', async () => {
    const { default: CurrencyWidget } = await import('./CurrencyWidget.vue');
    const el = document.createElement('div');
    newApp(CurrencyWidget, { rows: [row({ rate: 0.85033 })], defaultCode: 'GBP' }).mount(el);
    await nextTick();
    const input = el.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
    expect(el.querySelector('label')?.textContent).toBe('Convert'); // not "Amount": the add-expense form owns that name
    input.value = '100';
    input.dispatchEvent(new Event('input'));
    await nextTick();
    expect(text(el)).toContain('100 EUR = 85.03 GBP');
  });
  it('without a default currency there is no converter', async () => {
    const { el } = await mountRows([row()]);
    expect(el.querySelector('input')).toBeNull();
  });
});

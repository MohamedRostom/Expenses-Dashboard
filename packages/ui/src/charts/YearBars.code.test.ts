// @vitest-environment jsdom
import { createApp, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import YearBars from './YearBars.vue';

describe('YearBars bar names', () => {
  it.each([
    ['$12.00 USD', (m: number) => `$${(m / 100).toFixed(2)} USD`],
    ['12.00 USD', undefined],
  ])('names the currency once: %s', async (want, formatMoney) => {
    const el = document.createElement('div');
    createApp(YearBars, {
      months: [{ month: '2026-01', spent: 1200 }],
      currency: 'USD',
      formatMoney,
    }).mount(el);
    await nextTick();
    expect(el.querySelector('[aria-label^="Jan"]')!.getAttribute('aria-label')).toBe(
      `Jan: ${want}`,
    );
  });
});

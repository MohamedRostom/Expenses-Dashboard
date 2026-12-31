import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createApp, h, nextTick } from 'vue';
import type { Component } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WidgetT } from '@desk/contracts';

vi.mock('./WidgetSettingsSheet.vue', () => ({
  default: (p: { open: boolean; widget: WidgetT | null }) =>
    p.open ? h('div', { 'data-testid': 'sheet' }, p.widget!.id) : null,
}));

const place = { name: 'Manchester', lat: 53.48, lon: -2.24 };
const widget = (kind: string, over: object = {}) =>
  ({ id: kind, kind, settings: {}, state: 'ready', ...over }) as WidgetT;

/** The file's single createApp call site (vue/one-component-per-file counts each call). */
const newApp = (c: Component, props: Record<string, unknown>) =>
  createApp({ render: () => h(c, props) });

async function mount(widgets: WidgetT[], props: Record<string, unknown> = {}, flags = {}) {
  const { default: C } = await import('./WidgetsSettings.vue');
  const { useWidgetsStore } = await import('../../stores/widgets.js');
  const { useFlagsStore } = await import('../../stores/flags.js');
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ['/', '/today', '/stocks', '/settings', '/settings/categories'].map((path) => ({
      path,
      component: { template: '<p />' },
    })),
  });
  await router.push('/settings');
  const pinia = createPinia();
  setActivePinia(pinia);
  useWidgetsStore().widgets = widgets;
  useFlagsStore().flags = flags;
  const el = document.createElement('div');
  document.body.appendChild(el);
  newApp(C, { listed: true, ...props })
    .use(pinia)
    .use(router)
    .mount(el);
  await nextTick();
  return el;
}
const rows = (el: HTMLElement) =>
  [...el.querySelectorAll('[data-testid="widget-row"]')].map((r) => ({
    name: r.querySelector('[data-testid="widget-row-name"]')!.textContent!.trim(),
    value: r.querySelector('[data-testid="widget-row-value"]')?.textContent?.trim() ?? '',
    action: r.querySelector('a, button'),
  }));

describe('WidgetsSettings', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('has a row per widget with its value and action', async () => {
    const el = await mount([
      widget('weather', { place }),
      widget('sunrise', { place }),
      widget('currency', { settings: { currencies: ['EUR', 'USD'] } }),
      widget('countdown', { settings: { dates: [{}, {}, {}] } }),
      widget('world_clock', { settings: { cities: [{ name: 'Tokyo' }, { name: 'Cairo' }] } }),
      widget('stocks'),
      widget('prayer_times', { place }),
      widget('spend_pace'),
      widget('fixed_costs'),
      widget('headlines'),
      widget('rain_uv', { state: 'unavailable' }),
      widget('moon_phase'),
    ]);
    expect(
      rows(el).map((r) => [
        r.name,
        r.value,
        r.action?.getAttribute('aria-label') ?? '',
        r.action?.getAttribute('href') ?? '',
      ]),
    ).toEqual([
      ['Weather', 'Manchester', 'Change Weather, Manchester', ''],
      ['Sunrise and sunset', 'Manchester', 'Change Sunrise and sunset, Manchester', ''],
      ['Currency', 'EUR, USD', 'Change Currency', ''],
      ['Countdown', '3 dates', 'Change Countdown', ''],
      ['World clock', 'Tokyo, Cairo', 'Change World clock', ''],
      ['Stocks', 'Your company list', 'Stocks tab for Stocks', '/stocks'],
      ['Prayer times', 'Manchester', 'Prayer times tab for Prayer times', '/settings#sg-prayer'],
      [
        'Spend pace',
        'From your category budgets',
        'Categories for Spend pace',
        '/settings/categories',
      ],
      [
        'Fixed costs',
        'From your fixed categories',
        'Categories for Fixed costs',
        '/settings/categories',
      ],
      ['Top headlines', 'Your news topics', 'News topics for Top headlines', '/settings#st-news'],
      ['Rain and UV', 'Unavailable right now', '', ''],
      ['Moon phase', 'Unavailable right now', '', ''],
    ]);
    expect(el.querySelectorAll('[data-testid="widget-place"]')).toHaveLength(3);
  });

  it('scrolls to News topics on every press, the hash already set or not', async () => {
    const el = await mount([widget('headlines')]);
    const news = document.body.appendChild(document.createElement('div'));
    news.id = 'st-news';
    news.scrollIntoView = vi.fn();
    const link = el.querySelector<HTMLAnchorElement>('a')!;
    link.click();
    link.click();
    expect(news.scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it('opens the widget’s own sheet from Change', async () => {
    const el = await mount([widget('weather', { place })]);
    el.querySelector<HTMLButtonElement>('button[aria-label^="Change"]')!.click();
    await nextTick();
    expect(el.querySelector('[data-testid="sheet"]')!.textContent).toBe('weather');
  });

  it('keeps the temperature unit', async () => {
    const el = await mount([]);
    expect(el.querySelector<HTMLInputElement>('input[value="C"]')!.checked).toBe(true);
  });

  it('links to Today, or the month view without it, when there is nothing', async () => {
    const el = await mount([], {}, { 'panels.today': true });
    expect(el.querySelector('a')!.getAttribute('href')).toBe('/today');
    document.body.innerHTML = '';
    expect((await mount([])).querySelector('a')!.getAttribute('href')).toBe('/');
  });

  it('shows loading until the list has arrived', async () => {
    const el = await mount([], { listed: false });
    expect(el.querySelector('.desk-skeleton, [aria-busy="true"]')).not.toBeNull();
    expect(el.querySelector('a')).toBeNull();
  });

  it('shows the error by code, with a way to try again', async () => {
    const onRetry = vi.fn();
    const { default: C } = await import('./WidgetsSettings.vue');
    const { useWidgetsStore } = await import('../../stores/widgets.js');
    const pinia = createPinia();
    setActivePinia(pinia);
    useWidgetsStore().error = 'offline';
    const el = document.createElement('div');
    newApp(C, { listed: false, onRetry }).use(pinia).mount(el);
    await nextTick();
    expect(el.textContent).toContain("You're offline");
    [...el.querySelectorAll('button')].find((b) => b.textContent!.includes('Try again'))!.click();
    expect(onRetry).toHaveBeenCalled();
  });
});

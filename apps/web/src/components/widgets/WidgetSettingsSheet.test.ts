import { createPinia, setActivePinia } from 'pinia';
import type { FunctionalComponent, SetupContext } from 'vue';
import { createApp, nextTick } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { WidgetT } from '@desk/contracts';

vi.mock('../../api/widgets.js', () => ({}));
vi.mock('./CurrencyPicker.vue', async () => {
  const { h } = await import('vue');
  // a functional stub: the one-component-per-file lint rule counts defineComponent calls
  const stub = (_p: unknown, { emit }: Pick<SetupContext, 'emit'>) =>
    h('button', { 'data-testid': 'fake-toggle', onClick: () => emit('toggle', 'EUR') });
  return { default: stub as FunctionalComponent };
});

const widget = {
  id: 'w1',
  kind: 'currency',
  position: 0,
  settings: { currencies: ['USD'] },
  state: 'ready',
  asOf: '2026-10-03T12:00:00Z',
} as unknown as WidgetT;

// Cold-importing the component graph takes several seconds under full parallel load and was
// being charged to the first test's 5 s timeout; warm the module cache once instead.
beforeAll(async () => {
  await import('./WidgetSettingsSheet.vue');
  await import('../../stores/widgets.js');
}, 60_000);

describe('WidgetSettingsSheet errors', () => {
  afterEach(() => (document.body.innerHTML = ''));

  it('a 401 saving currencies shows the sign-in prompt, not "Couldn\'t save that change"', async () => {
    const { ApiError } = await import('../../api/client.js');
    const pinia = createPinia();
    setActivePinia(pinia);
    const { useWidgetsStore } = await import('../../stores/widgets.js');
    vi.spyOn(useWidgetsStore(), 'patch').mockRejectedValue(
      new ApiError('unauthenticated', 'x', 401),
    );
    const { default: Sheet } = await import('./WidgetSettingsSheet.vue');
    const el = document.createElement('div');
    document.body.appendChild(el);
    createApp(Sheet, { open: true, widget }).use(pinia).mount(el);
    await nextTick();
    document.querySelector<HTMLButtonElement>('[data-testid="fake-toggle"]')!.click();
    await nextTick();
    await nextTick();
    expect(document.body.textContent).toContain('Session expired');
    expect(document.body.textContent).not.toContain("Couldn't save");
  });

  it('the stocks branch links to the Stocks tab and has no picker', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/stocks', component: {} }],
    });
    const { default: Sheet } = await import('./WidgetSettingsSheet.vue');
    const el = document.createElement('div');
    document.body.appendChild(el);
    createApp(Sheet, { open: true, widget: { ...widget, kind: 'stocks', settings: {} } })
      .use(pinia)
      .use(router)
      .mount(el);
    await nextTick();
    const a = [...document.querySelectorAll('a')].find((x) =>
      x.textContent?.includes('Manage companies on the Stocks tab'),
    )!;
    expect(a.getAttribute('href')).toBe('/stocks');
    expect(document.querySelector('input')).toBeNull();
  });

  it.each(['air_quality', 'prayer_times'])('%s settings change the place', async (kind) => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const { default: Sheet } = await import('./WidgetSettingsSheet.vue');
    const el = document.createElement('div');
    document.body.appendChild(el);
    const air = { ...widget, kind, settings: {}, place: { name: 'Leeds' } };
    createApp(Sheet, { open: true, widget: air }).use(pinia).mount(el);
    await nextTick();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Current place: Leeds'));
    expect(document.body.textContent).not.toContain('This widget has no options.');
  });

  it('top headlines settings link to News topics and close the sheet', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:rest(.*)*', component: {} }],
    });
    const { default: Sheet } = await import('./WidgetSettingsSheet.vue');
    const el = document.createElement('div');
    document.body.appendChild(el);
    const onClose = vi.fn();
    const headlines = { ...widget, kind: 'headlines', settings: {} };
    createApp(Sheet, { open: true, widget: headlines, onClose }).use(pinia).use(router).mount(el);
    await nextTick();
    const a = [...document.querySelectorAll('a')].find((x) =>
      x.textContent?.includes('Choose news topics'),
    )!;
    expect(a.getAttribute('href')).toBe('/settings#st-news');
    a.click();
    await nextTick();
    expect(onClose).toHaveBeenCalled();
  });

  it('a full currency widget offers no second-widget button', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const { default: Sheet } = await import('./WidgetSettingsSheet.vue');
    const el = document.createElement('div');
    document.body.appendChild(el);
    const full = { ...widget, settings: { currencies: ['A', 'B', 'C', 'D', 'E', 'F'] } };
    createApp(Sheet, { open: true, widget: full }).use(pinia).mount(el);
    await nextTick();
    expect(document.body.textContent).toContain('A currency widget shows up to six currencies.');
    expect(document.body.textContent).not.toContain('Add a second currency widget');
  });
});

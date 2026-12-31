import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick } from 'vue';
import type { Component, FunctionalComponent, SetupContext } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WidgetT } from '@desk/contracts';
import { useToast } from '@desk/ui';

vi.mock('../../api/widgets.js', () => ({
  createWidget: vi.fn(),
  patchWidget: vi.fn(),
}));
vi.mock('./PlacePicker.vue', () => ({
  default: ((_p: unknown, { emit }: Pick<SetupContext, 'emit'>) =>
    h('button', {
      'data-testid': 'fake-pick',
      onClick: () => emit('select', { name: 'Leeds' }),
    })) as FunctionalComponent,
}));

const created = { id: 'new', kind: 'prayer_times', settings: {}, state: 'ready' } as WidgetT;
const weather = {
  id: 'w',
  kind: 'weather',
  settings: {},
  state: 'ready',
  place: { name: 'Manchester' },
} as WidgetT;

/** The file's single createApp call site (vue/one-component-per-file counts each call). */
const newApp = (c: Component, props: Record<string, unknown>) =>
  createApp({ render: () => h(c, props) });

async function mount(widgets: WidgetT[], flags: Record<string, boolean>) {
  const { default: C } = await import('./PrayerTimesTab.vue');
  const { useWidgetsStore } = await import('../../stores/widgets.js');
  const { useFlagsStore } = await import('../../stores/flags.js');
  const pinia = createPinia();
  setActivePinia(pinia);
  const store = useWidgetsStore();
  store.open('today');
  store.widgets = widgets;
  useFlagsStore().flags = flags;
  const el = document.createElement('div');
  document.body.appendChild(el);
  newApp(C, { listed: true }).use(pinia).mount(el);
  await nextTick();
  return el;
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('PrayerTimesTab', () => {
  beforeEach(async () => {
    const api = await import('../../api/widgets.js');
    vi.mocked(api.createWidget).mockReset().mockResolvedValue({ widget: created });
    vi.mocked(api.patchWidget)
      .mockReset()
      .mockResolvedValue({ widget: { ...created, starred: true } });
    useToast().toasts.splice(0);
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('adds for the weather widget’s place in one press', async () => {
    const api = await import('../../api/widgets.js');
    const el = await mount([weather], { 'panels.today': true });
    expect(el.textContent).toContain('Add the Prayer times widget to set it up.');
    expect(el.querySelector('[data-testid="fake-pick"]')).toBeNull();
    [...el.querySelectorAll('button')]
      .find((b) => b.textContent!.trim() === 'Add for Manchester')!
      .click();
    await settle();
    expect(api.createWidget).toHaveBeenCalledWith({ kind: 'prayer_times', starred: false });
    expect(api.patchWidget).not.toHaveBeenCalled();
    expect(useToast().toasts.map((t) => t.text)).toContain('Added to Today.');
    // The settings show straight away.
    expect(el.querySelector('fieldset')).not.toBeNull();
  });

  it('searches for a place without a weather widget, and stars where there is no Today', async () => {
    const api = await import('../../api/widgets.js');
    const el = await mount([], {});
    el.querySelector<HTMLButtonElement>('[data-testid="fake-pick"]')!.click();
    await settle();
    expect(api.createWidget).toHaveBeenCalledWith({
      kind: 'prayer_times',
      place: { name: 'Leeds' },
      starred: true,
    });
    expect(api.patchWidget).not.toHaveBeenCalled();
    expect(useToast().toasts.map((t) => t.text)).toContain('Added to this month.');
  });

  it('says how to make room when this month is full', async () => {
    const api = await import('../../api/widgets.js');
    const { ApiError } = await import('../../api/client.js');
    vi.mocked(api.createWidget).mockRejectedValue(new ApiError('month_full', 'Full.', 409));
    const el = await mount([], {});
    el.querySelector<HTMLButtonElement>('[data-testid="fake-pick"]')!.click();
    await settle();
    expect(el.querySelector('[role="alert"]')!.textContent).toContain(
      'This month is full. Remove a widget there first.',
    );
  });

  it('says why an add failed', async () => {
    const api = await import('../../api/widgets.js');
    const { ApiError } = await import('../../api/client.js');
    vi.mocked(api.createWidget).mockRejectedValue(
      new ApiError('validation_failed', 'No place found.', 422),
    );
    const el = await mount([], {});
    el.querySelector<HTMLButtonElement>('[data-testid="fake-pick"]')!.click();
    await settle();
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('No place found.');
  });
});

import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TodayView from './TodayView.vue';
import { useTodayStore } from '../stores/today.js';
import { useFlagsStore } from '../stores/flags.js';

vi.mock('../components/widgets/WidgetStrip.vue', () => ({
  __esModule: true,
  default: Object.assign(
    (props: { page: string }) => h('div', { class: 'strip', 'data-page': props.page }),
    { props: ['page'] },
  ),
}));
vi.mock('../components/today/CalendarPanel.vue', () => ({
  default: () => h('div', { class: 'cal' }),
}));
vi.mock('../components/today/InboxPanel.vue', () => ({
  default: () => h('div', { class: 'inbox' }),
}));

const flushPromises = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

const ALL = ['google_calendar', 'google_mail', 'microsoft', 'standards'];

function mount(load: () => Promise<void>, providers = ALL) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const today = useTodayStore();
  today.load = load;
  today.refreshIfStale = vi.fn();
  useFlagsStore().flags = Object.fromEntries(providers.map((p) => [`panels.${p}`, true]));
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp(TodayView);
  app.config.errorHandler = () => {}; // load() rethrows; the rejection is expected in one test
  app.use(pinia).mount(el);
  return { el, app };
}

describe('TodayView widget strip (T063)', () => {
  let app: ReturnType<typeof createApp> | undefined;
  afterEach(() => {
    app?.unmount();
    document.body.innerHTML = '';
  });

  it('is absent while load is pending, then renders after the panels once load resolves', async () => {
    let resolve!: () => void;
    const m = mount(() => new Promise<void>((r) => (resolve = r)));
    app = m.app;
    await flushPromises();
    expect(m.el.querySelector('.strip')).toBeNull();
    resolve();
    await flushPromises();
    await nextTick();
    const strip = m.el.querySelector('.strip');
    expect(strip).not.toBeNull();
    expect(strip!.getAttribute('data-page')).toBe('today');
    const panels = m.el.querySelector('.panels')!;
    expect(panels.compareDocumentPosition(strip!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('still renders after load rejects (R14)', async () => {
    const m = mount(() => Promise.reject(new Error('boom')));
    app = m.app;
    await flushPromises();
    await nextTick();
    expect(m.el.querySelector('.strip')).not.toBeNull();
  });

  it('lays the calendar and inbox panels out on the shared .board-grid (T023)', async () => {
    const m = mount(() => Promise.resolve());
    app = m.app;
    await flushPromises();
    expect(m.el.querySelector('.panels')!.classList.contains('board-grid')).toBe(true);
  });

  it('with every provider on shows both panels and asks for their data', async () => {
    const load = vi.fn(() => Promise.resolve());
    const m = mount(load);
    app = m.app;
    await flushPromises();
    expect(m.el.querySelector('.cal')).not.toBeNull();
    expect(m.el.querySelector('.inbox')).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('with no provider on is the widgets alone, at once, and asks for no panel data', () => {
    const load = vi.fn(() => Promise.resolve());
    const m = mount(load, []);
    app = m.app;
    expect(m.el.querySelector('.panels')).toBeNull();
    expect(load).not.toHaveBeenCalled();
    expect(useTodayStore().refreshIfStale).not.toHaveBeenCalled();
    expect(m.el.textContent).not.toContain('Panels loaded');
    return flushPromises().then(() => expect(m.el.querySelector('.strip')).not.toBeNull());
  });

  it('with only Google Calendar on shows the calendar and no inbox', async () => {
    const m = mount(() => Promise.resolve(), ['google_calendar']);
    app = m.app;
    await flushPromises();
    expect(m.el.querySelector('.cal')).not.toBeNull();
    expect(m.el.querySelector('.inbox')).toBeNull();
  });
});

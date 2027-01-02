import { createApp, h } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lazyMonthCalendar } from './lazy-month-calendar.js';

describe('the lazy month calendar', () => {
  let app: ReturnType<typeof createApp> | undefined;
  afterEach(() => {
    app?.unmount();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  function mount(load: Parameters<typeof lazyMonthCalendar>[0]) {
    const Calendar = lazyMonthCalendar(load);
    const el = document.createElement('div');
    document.body.appendChild(el);
    app = createApp(() => h(Calendar));
    app.config.errorHandler = () => {};
    app.config.warnHandler = () => {};
    app.mount(el);
    return el;
  }

  it('shows a skeleton while its chunk is on the way', async () => {
    const el = mount(() => new Promise(() => {}));
    await vi.waitFor(() => expect(el.querySelector('.desk-skeleton')).not.toBeNull());
  });

  it('says so when the chunk fails, and Retry loads the page to fetch it again', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    const el = mount(() => Promise.reject(new Error('404')));
    await vi.waitFor(() => expect(el.querySelector('.desk-error-state')).not.toBeNull());
    el.querySelector<HTMLButtonElement>('.desk-error-state button')!.click();
    expect(reload).toHaveBeenCalledOnce();
  });
});

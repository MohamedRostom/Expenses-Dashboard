import { createApp } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsResponseT, NewsStoryT } from '@desk/contracts';
import { ApiError } from '../api/client.js';
import { getNews } from '../api/news.js';
import { useSessionStore } from '../stores/session.js';
import NewsView from './NewsView.vue';

vi.mock('../api/news.js', () => ({ getNews: vi.fn() }));

const NOW = new Date('2026-12-23T12:00:00Z');
const story = (headline: string, over: Partial<NewsStoryT> = {}): NewsStoryT => ({
  headline,
  byline: 'Alex Example',
  summary: null,
  url: `https://www.theguardian.com/${encodeURIComponent(headline)}`,
  publishedAt: '2026-12-23T10:00:00Z',
  ...over,
});
const news = (over: Partial<NewsResponseT> = {}): NewsResponseT => ({
  topics: [
    { id: 'business', stories: [story('Sales rise'), story('Ferry route')] },
    { id: 'world', stories: [story('Railway reopens')] },
  ],
  refreshing: false,
  cause: null,
  ...over,
});

const flush = async () => {
  for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(0);
};
const HOUR = 3_600_000;
const setVisibility = async (v: 'hidden' | 'visible') => {
  Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await flush();
};
let app: ReturnType<typeof createApp> | undefined;
let router: ReturnType<typeof createRouter>;
async function mount(at = '/news') {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:rest(.*)*', component: { template: '<div />' } }],
  });
  await router.push('/before');
  await router.push(at);
  const pinia = createPinia();
  setActivePinia(pinia);
  useSessionStore().user = { newsTopics: ['business', 'world'] } as never;
  const el = document.createElement('div');
  document.body.appendChild(el);
  app = createApp(NewsView).use(pinia).use(router);
  app.mount(el);
  await flush();
  return el;
}
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim();
const link = (el: Element, label: string) =>
  [...el.querySelectorAll('a')].find((a) => text(a) === label);
/** The closing transition leaves the dialog in the page for two (faked) animation frames. */
const transition = () => vi.advanceTimersByTimeAsync(100);
const popup = () => document.querySelector<HTMLElement>('[role="dialog"]');
/** A dialog's name is what its aria-labelledby points at. */
const popupName = () =>
  text(document.getElementById(popup()?.getAttribute('aria-labelledby') ?? ''));
const headline = (el: Element, name: string) =>
  [...el.querySelectorAll<HTMLButtonElement>('ol button')].find((b) => text(b) === name)!;
async function openStory(el: Element, name: string) {
  headline(el, name).click();
  await flush();
}
async function closePopup() {
  popup()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
  await flush();
  await transition();
}
const oneStory = (over: Partial<NewsStoryT>) =>
  vi
    .mocked(getNews)
    .mockResolvedValue(news({ topics: [{ id: 'world', stories: [story('A', over)] }] }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.mocked(getNews).mockReset().mockResolvedValue(news());
});
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = '';
  delete (document as { visibilityState?: unknown }).visibilityState;
  vi.useRealTimers();
});

describe('NewsView', () => {
  it('shows one skeleton panel per ticked topic while loading', async () => {
    vi.mocked(getNews).mockReturnValue(new Promise(() => {}));
    const el = await mount();
    expect([...el.querySelectorAll('h3')].map(text)).toEqual(['Business', 'World']);
    expect(el.querySelectorAll('.desk-skeleton')).toHaveLength(2);
  });

  it('renders topics in the order received and each headline as a button that opens a dialog', async () => {
    const el = await mount();
    expect([...el.querySelectorAll('h3')].map(text)).toEqual(['Business', 'World']);
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('ol button')];
    expect(buttons.map(text)).toEqual(['Sales rise', 'Ferry route', 'Railway reopens']);
    for (const h of buttons) {
      expect(h.type).toBe('button');
      expect(h.getAttribute('aria-haspopup')).toBe('dialog');
    }
  });

  it('shows the byline and the age, with the full time behind it', async () => {
    const el = await mount();
    const meta = el.querySelector('ol li p')!;
    expect(text(meta)).toBe('Alex Example · 2h');
    const time = meta.querySelector('time')!;
    expect(time.getAttribute('datetime')).toBe('2026-12-23T10:00:00Z');
    expect(time.title).toContain('2026');
  });

  it('leaves out the byline and its separator when it is null', async () => {
    vi.mocked(getNews).mockResolvedValue(
      news({ topics: [{ id: 'world', stories: [story('A', { byline: null })] }] }),
    );
    expect(text((await mount()).querySelector('ol li p'))).toBe('2h');
  });

  it('shows a headline containing <b> as text', async () => {
    vi.mocked(getNews).mockResolvedValue(
      news({ topics: [{ id: 'world', stories: [story('A <b>bold</b> claim')] }] }),
    );
    const el = await mount();
    expect(el.querySelector('ol b')).toBeNull();
    expect(el.querySelector('ol')!.textContent).toContain('A <b>bold</b> claim');
  });

  it('no topics chosen: says so and links to the Settings panel, without the logo', async () => {
    vi.mocked(getNews).mockResolvedValue(news({ topics: [] }));
    const el = await mount();
    expect(el.textContent).toContain('No topics chosen');
    expect(el.textContent).toContain('Pick the topics you want to read about.');
    expect(link(el, 'Choose topics')!.getAttribute('href')).toBe('/settings#st-news');
    expect([...el.querySelectorAll('a')]).toHaveLength(1);
    expect(el.querySelector('img')).toBeNull();
  });

  it('a topic without stories keeps its panel', async () => {
    vi.mocked(getNews).mockResolvedValue(news({ topics: [{ id: 'science', stories: [] }] }));
    const el = await mount();
    expect(text(el.querySelector('h3'))).toBe('Science');
    expect(el.textContent).toContain('No stories right now.');
  });

  it('nothing in memory: an error panel titled News, and Retry reads again', async () => {
    vi.mocked(getNews).mockResolvedValue(news({ topics: null, cause: 'source_unreachable' }));
    const el = await mount();
    expect(text(el.querySelector('h3'))).toBe('News');
    expect(text(el.querySelector('[role="alert"]'))).toContain("The Guardian can't be reached");
    expect(el.textContent).not.toContain('Showing');

    vi.mocked(getNews).mockResolvedValue(news());
    [...el.querySelectorAll('button')].find((b) => text(b) === 'Retry')!.click();
    await flush();
    expect(getNews).toHaveBeenCalledTimes(2);
    expect(el.querySelectorAll('ol button')).toHaveLength(3);
  });

  it('words the limit differently from an outage, and a failed request by its code', async () => {
    vi.mocked(getNews).mockResolvedValue(news({ topics: null, cause: 'source_limit_reached' }));
    expect((await mount()).textContent).toContain('The news limit is reached');
    app!.unmount();
    vi.mocked(getNews).mockRejectedValue(new ApiError('unauthenticated', 'x', 401));
    expect((await mount()).textContent).toContain('Session expired');
  });

  it.each([
    ['source_unreachable', "The Guardian can't be reached. Showing earlier stories."],
    ['source_limit_reached', 'The news limit is reached for now. Showing earlier stories.'],
  ] as const)('stale with %s: the stories stay under a note', async (cause, copy) => {
    vi.mocked(getNews).mockResolvedValue(news({ cause }));
    const el = await mount();
    expect(text(el.querySelector('[role="status"]'))).toBe(copy);
    expect(el.querySelectorAll('ol button')).toHaveLength(3);
  });

  it('ends with Choose topics, the linked logo and the copyright', async () => {
    const foot = (await mount()).querySelector('footer')!;
    expect(link(foot, 'Choose topics')!.getAttribute('href')).toBe('/settings#st-news');
    const logos = [...foot.querySelectorAll('img')];
    expect(logos.map((i) => i.alt)).toEqual(Array(2).fill('Powered by The Guardian'));
    expect(logos[0]!.closest('a')!.href).toBe('https://www.theguardian.com/');
    expect(foot.textContent).toContain('© Guardian News & Media Limited');
  });

  it('re-reads once, 10 seconds after refreshing true, and not again', async () => {
    vi.mocked(getNews).mockResolvedValue(news({ refreshing: true }));
    await mount();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(getNews).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(getNews).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getNews).toHaveBeenCalledTimes(2);
  });

  it('keeps the stories when the re-read fails', async () => {
    vi.mocked(getNews).mockResolvedValueOnce(news({ refreshing: true }));
    vi.mocked(getNews).mockRejectedValueOnce(new TypeError('offline'));
    const el = await mount();
    await vi.advanceTimersByTimeAsync(10_000);
    await flush();
    expect(getNews).toHaveBeenCalledTimes(2);
    expect(el.querySelectorAll('ol button')).toHaveLength(3);
  });

  it('reads again when the page becomes visible, without a skeleton, and moves the ages on', async () => {
    const el = await mount();
    await setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(3 * HOUR);
    expect(getNews).toHaveBeenCalledTimes(1);
    vi.mocked(getNews).mockReturnValueOnce(
      new Promise((done) => setTimeout(() => done(news()), 500)),
    );
    await setVisibility('visible');
    expect(getNews).toHaveBeenCalledTimes(2);
    expect(el.querySelector('.desk-skeleton')).toBeNull();
    await vi.advanceTimersByTimeAsync(500);
    await flush();
    expect(text(el.querySelector('time'))).toBe('5h');
  });

  it('picks up the refreshed stories 10 seconds after coming back', async () => {
    await mount();
    vi.mocked(getNews).mockResolvedValue(news({ refreshing: true }));
    await setVisibility('visible');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(getNews).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getNews).toHaveBeenCalledTimes(3);
  });

  it('a failed read on coming back keeps the stories for 4 hours, then says so instead', async () => {
    const el = await mount();
    vi.mocked(getNews).mockRejectedValue(new TypeError('offline'));
    await vi.advanceTimersByTimeAsync(3 * HOUR);
    await setVisibility('visible');
    expect(el.querySelectorAll('ol button')).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(HOUR);
    await setVisibility('visible');
    expect(el.querySelectorAll('ol button')).toHaveLength(0);
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    vi.mocked(getNews).mockResolvedValue(news());
    await setVisibility('visible');
    expect(el.querySelectorAll('ol button')).toHaveLength(3);
  });

  it("doesn't re-read after leaving the page", async () => {
    vi.mocked(getNews).mockResolvedValue(news({ refreshing: true }));
    await mount();
    app!.unmount();
    app = undefined;
    await vi.advanceTimersByTimeAsync(60_000);
    await setVisibility('visible');
    expect(getNews).toHaveBeenCalledTimes(1);
  });

  it('a headline opens a popup with its topic, byline, age, summary and article link', async () => {
    vi.mocked(getNews).mockResolvedValue(
      news({
        topics: [
          {
            id: 'business',
            stories: [story('Sales rise', { summary: 'Shops sold more in November.' })],
          },
        ],
      }),
    );
    const el = await mount();
    expect(popup()).toBeNull();
    await openStory(el, 'Sales rise');
    expect(popupName()).toBe('Sales rise');
    expect(text(popup()!.querySelector('p'))).toBe('Business · Alex Example · 2h');
    expect(popup()!.querySelector('time')!.title).toContain('2026');
    expect(popup()!.textContent).toContain('Shops sold more in November.');
    const read = link(popup()!, 'Read on the Guardian (opens in a new tab)')!;
    expect(read.href).toBe('https://www.theguardian.com/Sales%20rise');
    expect(read.target).toBe('_blank');
    expect(read.rel).toBe('noopener noreferrer');
    expect(popup()!.querySelector('img')!.alt).toBe('Powered by The Guardian');
    expect(popup()!.textContent).toContain('© Guardian News & Media Limited');
    expect(getNews).toHaveBeenCalledTimes(1);
  });

  it('says "No summary for this story." when there is none', async () => {
    const el = await mount();
    await openStory(el, 'Sales rise');
    expect(popup()!.textContent).toContain('No summary for this story.');
    expect(link(popup()!, 'Read on the Guardian (opens in a new tab)')).toBeDefined();
  });

  it('shows a summary containing <b> as text', async () => {
    oneStory({ summary: 'A <b>bold</b> claim' });
    await openStory(await mount(), 'A');
    expect(popup()!.querySelector('b')).toBeNull();
    expect(popup()!.textContent).toContain('A <b>bold</b> claim');
  });

  it('leaves the byline out of the popup when it is null', async () => {
    oneStory({ byline: null });
    await openStory(await mount(), 'A');
    expect(text(popup()!.querySelector('p'))).toBe('World · 2h');
  });

  it('a re-read that drops the story leaves the popup open, and closing it focuses main', async () => {
    const el = await mount();
    await openStory(el, 'Sales rise');
    vi.mocked(getNews).mockResolvedValue(
      news({ topics: [{ id: 'world', stories: [story('Newer story')] }] }),
    );
    await setVisibility('visible');
    expect(popupName()).toBe('Sales rise');
    await closePopup();
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(el.querySelector('main'));
  });

  it('closing returns focus to the headline', async () => {
    const el = await mount();
    await openStory(el, 'Ferry route');
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Close');
    await closePopup();
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(headline(el, 'Ferry route'));
  });

  it('closes when the stories expire, and stays closed when they come back', async () => {
    const el = await mount();
    await openStory(el, 'Sales rise');
    vi.mocked(getNews).mockRejectedValue(new TypeError('offline'));
    await vi.advanceTimersByTimeAsync(4 * HOUR);
    await setVisibility('visible');
    await transition();
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(el.querySelector('main'));
    vi.mocked(getNews).mockResolvedValue(news());
    await setVisibility('visible');
    expect(el.querySelectorAll('ol button')).toHaveLength(3);
    expect(popup()).toBeNull();
  });

  it('Back closes the popup and stays on News; the next Back leaves', async () => {
    const el = await mount();
    await openStory(el, 'Sales rise');
    expect(popup()).not.toBeNull();
    router.back();
    await flush();
    await transition();
    expect(popup()).toBeNull();
    expect(router.currentRoute.value.fullPath).toBe('/news');
    expect(document.activeElement).toBe(headline(el, 'Sales rise'));
    router.back();
    await flush();
    expect(router.currentRoute.value.fullPath).toBe('/before');
  });

  it('Forward after closing goes nowhere, so the next Back still leaves News', async () => {
    const el = await mount();
    await openStory(el, 'Sales rise');
    await closePopup();
    router.forward();
    await flush();
    expect(popup()).toBeNull();
    expect(router.currentRoute.value.fullPath).toBe('/news');
    router.back();
    await flush();
    expect(router.currentRoute.value.fullPath).toBe('/before');
  });

  it('closing twice at once goes back one step, so it never leaves News', async () => {
    const el = await mount();
    await openStory(el, 'Sales rise');
    const close = popup()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    close.click();
    close.click();
    await flush();
    await transition();
    expect(popup()).toBeNull();
    expect(router.currentRoute.value.fullPath).toBe('/news');
    await openStory(el, 'Ferry route');
    expect(popupName()).toBe('Ferry route');
  });

  it('a reload with the popup open shows the list, and a popup opened from there still closes', async () => {
    const el = await mount('/news#story');
    expect(popup()).toBeNull();
    expect(router.currentRoute.value.fullPath).toBe('/news');
    await openStory(el, 'Sales rise');
    await closePopup();
    expect(popup()).toBeNull();
    expect(router.currentRoute.value.fullPath).toBe('/news');
  });
});

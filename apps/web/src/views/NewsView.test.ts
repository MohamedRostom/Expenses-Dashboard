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
async function mount() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:rest(.*)*', component: { template: '<div />' } }],
  });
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

  it('renders topics in the order received and each headline as a link to its url', async () => {
    const el = await mount();
    expect([...el.querySelectorAll('h3')].map(text)).toEqual(['Business', 'World']);
    const links = [...el.querySelectorAll<HTMLAnchorElement>('ol a')];
    expect(links.map((a) => [text(a), a.href])).toEqual([
      ['Sales rise (opens in a new tab)', 'https://www.theguardian.com/Sales%20rise'],
      ['Ferry route (opens in a new tab)', 'https://www.theguardian.com/Ferry%20route'],
      ['Railway reopens (opens in a new tab)', 'https://www.theguardian.com/Railway%20reopens'],
    ]);
    for (const a of links) {
      expect(a.target).toBe('_blank');
      expect(a.rel).toBe('noopener noreferrer');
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
    expect(el.querySelectorAll('ol a')).toHaveLength(3);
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
    expect(el.querySelectorAll('ol a')).toHaveLength(3);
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
    expect(el.querySelectorAll('ol a')).toHaveLength(3);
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
    expect(el.querySelectorAll('ol a')).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(HOUR);
    await setVisibility('visible');
    expect(el.querySelectorAll('ol a')).toHaveLength(0);
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    vi.mocked(getNews).mockResolvedValue(news());
    await setVisibility('visible');
    expect(el.querySelectorAll('ol a')).toHaveLength(3);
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
});

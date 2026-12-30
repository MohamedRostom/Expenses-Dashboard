import { createApp, nextTick } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsResponseT, NewsStoryT } from '@desk/contracts';
import { getNews } from '../../api/news.js';
import { ApiError } from '../../api/client.js';
import { WIDGETS_CACHE_URL } from '../../pwa/widgetsCache.js';
import HeadlinesWidget from './HeadlinesWidget.vue';

vi.mock('../../api/news.js', () => ({ getNews: vi.fn() }));

const NOW = new Date('2026-12-30T12:00:00Z');
const story = (headline: string, hour: number, over: Partial<NewsStoryT> = {}): NewsStoryT => ({
  headline,
  byline: 'Alex Example',
  summary: null,
  url: `https://www.theguardian.com/${encodeURIComponent(headline)}`,
  publishedAt: `2026-12-30T${String(hour).padStart(2, '0')}:00:00Z`,
  ...over,
});
const both = story('In both', 9);
const news = (over: Partial<NewsResponseT> = {}): NewsResponseT => ({
  topics: [
    { id: 'business', stories: [story('Sales rise', 10), both, story('Oldest', 1)] },
    {
      id: 'world',
      stories: [
        story('Railway reopens', 11, { byline: null }),
        both,
        story('Ferry route', 8),
        story('Harbour plan', 7),
      ],
    },
  ],
  refreshing: false,
  cause: null,
  ...over,
});

let app: ReturnType<typeof createApp> | undefined;
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  await nextTick();
};
async function mount(props: { offline?: boolean } = {}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:rest(.*)*', component: { template: '<div />' } }],
  });
  const el = document.createElement('div');
  document.body.appendChild(el);
  app = createApp(HeadlinesWidget, { now: NOW, offline: false, ...props }).use(router);
  app.mount(el);
  await flush();
  return el;
}
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const links = (el: Element) => [...el.querySelectorAll<HTMLAnchorElement>('ol a')];
const retry = (el: Element) => [...el.querySelectorAll('button')].find((b) => text(b) === 'Retry')!;

beforeEach(() => {
  vi.mocked(getNews).mockReset().mockResolvedValue(news());
});
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('HeadlinesWidget', () => {
  it('lists the five newest stories across topics, each once', async () => {
    const el = await mount();
    expect(links(el).map((a) => a.firstChild!.textContent!.trim())).toEqual([
      'Railway reopens',
      'Sales rise',
      'In both',
      'Ferry route',
      'Harbour plan',
    ]);
  });

  it('links each headline to its article in a new tab, and says so', async () => {
    const [first] = links(await mount());
    expect(first!.href).toBe('https://www.theguardian.com/Railway%20reopens');
    expect(first!.target).toBe('_blank');
    expect(first!.rel).toBe('noopener noreferrer');
    expect(text(first!)).toBe('Railway reopens (opens in a new tab)');
    expect(first!.querySelector('.desk-sr-only')).not.toBeNull();
  });

  it('says topic, byline and age under each, with the Guardian credit', async () => {
    const el = await mount();
    const metas = [...el.querySelectorAll('ol li p')].map(text);
    expect(metas.slice(0, 2)).toEqual(['World · 1h', 'Business · Alex Example · 2h']);
    expect(el.querySelector('img')!.alt).toBe('Powered by The Guardian');
  });

  it('shows a skeleton while loading', async () => {
    vi.mocked(getNews).mockReturnValue(new Promise(() => {}));
    const el = await mount();
    expect(el.querySelector('.desk-skeleton')).not.toBeNull();
    expect(el.querySelector('img')).toBeNull();
  });

  it('no topics chosen: says so and links to News topics in Settings', async () => {
    vi.mocked(getNews).mockResolvedValue(news({ topics: [] }));
    const el = await mount();
    expect(text(el)).toContain('No topics chosen');
    expect(el.querySelector('a')!.getAttribute('href')).toBe('/settings#st-news');
    expect(el.querySelector('img')).toBeNull();
  });

  it('no stories: says so, without the credit', async () => {
    vi.mocked(getNews).mockResolvedValue(news({ topics: [{ id: 'world', stories: [] }] }));
    const el = await mount();
    expect(text(el)).toContain('No stories right now.');
    expect(el.querySelector('img')).toBeNull();
  });

  it('offline with nothing read says it in its own words', async () => {
    vi.mocked(getNews).mockRejectedValue(new TypeError('offline'));
    const el = await mount({ offline: true });
    expect(text(el)).toContain("You're offline. Headlines show when you're back online.");
    expect(retry(el)).toBeTruthy();
  });

  it('offline with stories keeps them and says they are earlier ones', async () => {
    const el = await mount({ offline: true });
    expect(text(el.querySelector('[role="status"]'))).toBe(
      "You're offline. Showing earlier headlines.",
    );
    expect(links(el)).toHaveLength(5);
  });

  it('source error: says why, and Retry reads again', async () => {
    vi.mocked(getNews).mockResolvedValue(news({ topics: null, cause: 'source_unreachable' }));
    const el = await mount();
    expect(text(el.querySelector('[role="alert"]'))).toContain("The Guardian can't be reached");
    vi.mocked(getNews).mockResolvedValue(news());
    retry(el).click();
    await flush();
    expect(links(el)).toHaveLength(5);
  });

  it('a failed request is worded by its code', async () => {
    vi.mocked(getNews).mockRejectedValue(new ApiError('unauthenticated', 'x', 401));
    expect(text(await mount())).toContain('Session expired');
  });

  it('keeps the stale-cause note over earlier stories', async () => {
    vi.mocked(getNews).mockResolvedValue(news({ cause: 'source_limit_reached' }));
    const el = await mount();
    expect(text(el.querySelector('[role="status"]'))).toBe(
      'The news limit is reached for now. Showing earlier stories.',
    );
    expect(links(el)).toHaveLength(5);
  });

  it('keeps no story in localStorage or the widgets cache', async () => {
    const put = vi.fn();
    vi.stubGlobal('caches', { open: vi.fn(async () => ({ put })) });
    const set = vi.spyOn(Storage.prototype, 'setItem');
    await mount();
    expect(set).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect(WIDGETS_CACHE_URL.test('https://desk.example/news/stories')).toBe(false);
    set.mockRestore();
  });
});

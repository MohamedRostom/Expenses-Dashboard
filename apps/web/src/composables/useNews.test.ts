import { createApp, h } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsResponseT } from '@desk/contracts';
import { getNews } from '../api/news.js';
import { useNews } from './useNews.js';

vi.mock('../api/news.js', () => ({ getNews: vi.fn() }));

const HOUR = 3_600_000;
const news: NewsResponseT = {
  topics: [
    {
      id: 'world',
      stories: [
        {
          headline: 'A',
          byline: null,
          summary: null,
          url: 'https://www.theguardian.com/a',
          publishedAt: '2026-12-23T10:00:00Z',
        },
      ],
    },
  ],
  refreshing: false,
  cause: null,
};

let app: ReturnType<typeof createApp> | undefined;
let api: ReturnType<typeof useNews>;
async function mount() {
  app = createApp({
    setup() {
      api = useNews();
      return () => h('div');
    },
  });
  app.mount(document.createElement('div'));
  await vi.advanceTimersByTimeAsync(0);
}
const leave = () => {
  app!.unmount();
  app = undefined;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-23T12:00:00Z'));
  vi.mocked(getNews).mockReset().mockResolvedValue(news);
});
afterEach(() => {
  app?.unmount();
  app = undefined;
  delete (document as { visibilityState?: unknown }).visibilityState;
  vi.useRealTimers();
});

describe('useNews on a page that stays visible', () => {
  it('reads again once the last read is an hour old', async () => {
    await mount();
    await vi.advanceTimersByTimeAsync(HOUR - 60_000);
    expect(getNews).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getNews).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(getNews).toHaveBeenCalledTimes(3);
  });

  it('asks a failing source once an hour and drops the stories after 4 hours', async () => {
    await mount();
    vi.mocked(getNews).mockRejectedValue(new TypeError('down'));
    await vi.advanceTimersByTimeAsync(4 * HOUR - 60_000);
    expect(getNews).toHaveBeenCalledTimes(4);
    expect(api.topics.value).toHaveLength(1);
    expect(api.error.value).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.news.value).toBeNull();
    expect(api.error.value).toEqual({ code: 'server_error' });
  });

  it('drops the stories after 4 hours while a read is still hanging', async () => {
    await mount();
    vi.mocked(getNews).mockReturnValue(new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(4 * HOUR);
    expect(api.news.value).toBeNull();
    expect(api.error.value).not.toBeNull();
  });

  it('keeps old stories up while the read made on coming back is on its way', async () => {
    await mount();
    const visibility = (v: string) => {
      Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    visibility('hidden');
    await vi.advanceTimersByTimeAsync(5 * HOUR);
    vi.mocked(getNews).mockReturnValueOnce(
      new Promise((done) => setTimeout(() => done(news), 500)),
    );
    visibility('visible');
    expect(api.error.value).toBeNull();
    await vi.advanceTimersByTimeAsync(500);
    expect(api.topics.value).toHaveLength(1);
    expect(getNews).toHaveBeenCalledTimes(2);
  });

  it('left during a read: nothing is kept and nothing is asked again', async () => {
    let answer!: (n: NewsResponseT) => void;
    vi.mocked(getNews).mockReturnValue(new Promise((done) => (answer = done)));
    await mount();
    leave();
    answer({ ...news, refreshing: true });
    await vi.advanceTimersByTimeAsync(5 * HOUR);
    expect(api.news.value).toBeNull();
    expect(getNews).toHaveBeenCalledTimes(1);
  });
});

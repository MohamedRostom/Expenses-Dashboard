import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsItem } from '@desk/core';
import { GuardianFake } from '@desk/connectors/guardian/fake';
import { SourceError, SourcePaused } from '@desk/connectors/guardian';
import { createNewsService } from '../src/services/news.js';
import type { LogEvent } from '../src/adapters/logger.js';
import { setGlobalFlag } from '@desk/db';
import { startHarness, type Harness } from './harness.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const START = Date.parse('2026-12-23T12:00:00Z');

const item = (id: string, section: string): NewsItem => ({
  id,
  section,
  headline: `Headline ${id}`,
  byline: null,
  summary: null,
  url: `https://www.theguardian.com/${id}`,
  publishedAt: '2026-12-23T10:00:00Z',
});

function setup(opts: { shareInFlight?: boolean } = {}) {
  let now = START;
  const source = new GuardianFake();
  const logs: LogEvent[] = [];
  const service = createNewsService({
    source,
    clock: { now: () => new Date(now) },
    logger: { log: (e) => void logs.push(e) },
    ...opts,
  });
  /** Reads, then runs the refresh the route would leave for after its response. */
  const visitWith = async (perTopic: number, ...chosen: Parameters<typeof service.read>[0]) => {
    const { body, refresh } = await service.read(chosen, perTopic);
    await refresh?.();
    return body;
  };
  const visit = (...chosen: Parameters<typeof service.read>[0]) => visitWith(3, ...chosen);
  return { source, service, logs, visit, at: (ms: number) => void (now = START + ms) };
}
const ids = (body: { topics: { id: string; stories: { url: string }[] }[] | null }) =>
  body.topics?.map((t) => [t.id, t.stories.length]);

describe('news service', () => {
  // The 20-hour timer must not outlive a test.
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => void vi.useRealTimers());

  it('fetches once and returns three per chosen topic in order', async () => {
    const { source, visit } = setup();
    const body = await visit('money', 'sport');
    expect(ids(body)).toEqual([
      ['money', 3],
      ['sport', 3],
    ]);
    expect(body.topics![0]!.stories[0]).toEqual({
      headline: 'Savers offered a fixed rate for the first time this winter',
      byline: 'Alex Example',
      url: 'https://www.theguardian.com/money/2026/dec/23/invented-story-1',
      publishedAt: '2026-12-23T11:00:00Z',
      summary: 'Banks are competing for deposits again, but the best rates come with conditions.',
    });
    expect(body).toMatchObject({ refreshing: false, cause: null });
    expect(source.calls).toHaveLength(1);
    expect(source.calls[0]!.limit).toBe(200);
    expect(source.calls[0]!.sections).toHaveLength(9);
  });

  it('ten people at once cause one call', async () => {
    const { source, visit } = setup();
    const bodies = await Promise.all(Array.from({ length: 10 }, () => visit('world')));
    expect(source.calls).toHaveLength(1);
    for (const b of bodies) expect(ids(b)).toEqual([['world', 3]]);
  });

  it('without sharing, each request makes its own call (Workers)', async () => {
    const { source, visit } = setup({ shareInFlight: false });
    await Promise.all([visit('world'), visit('world')]);
    expect(source.calls).toHaveLength(2);
  });

  it("at 59 minutes it doesn't refetch; at 61 it answers the old stories, then refetches once", async () => {
    const { source, service, visit, at } = setup();
    await visit('world');
    at(59 * MIN);
    expect((await visit('world')).refreshing).toBe(false);
    expect(source.calls).toHaveLength(1);

    at(61 * MIN);
    source.items = ['n1', 'n2', 'n3'].map((i) => item(i, 'world'));
    const [first, second] = [await service.read(['world'], 3), await service.read(['world'], 3)];
    expect(first.body.refreshing).toBe(true);
    expect(first.body.topics![0]!.stories[0]!.headline).toBe(
      'Coastal towns agree a shared flood warning system',
    );
    await first.refresh!();
    // The second visitor's refresh was handed out before the first finished: it must not refetch.
    await second.refresh!();
    expect(source.calls.filter((c) => c.limit === 200)).toHaveLength(2);
    const after = await visit('world');
    expect(after.refreshing).toBe(false);
    expect(after.topics![0]!.stories.map((s) => s.headline)).toEqual([
      'Headline n1',
      'Headline n2',
      'Headline n3',
    ]);
  });

  it('tops up a thin topic with one extra call', async () => {
    const { source, visit } = setup();
    const all = source.items;
    const real = source.latest.bind(source);
    // The shared answer holds one Culture story; asked for Culture alone, the source has four.
    source.latest = async (sections, limit) => {
      const items = await real(sections, limit);
      return limit === 200
        ? items
            .filter((i) => i.section !== 'culture')
            .concat(all.find((i) => i.section === 'culture')!)
        : items;
    };
    expect(ids(await visit('culture'))).toEqual([['culture', 3]]);
    expect(source.calls.slice(1)).toEqual([{ sections: ['culture'], limit: 10 }]);
  });

  it('logs a failed top-up, stops there, and still shows what there is', async () => {
    const { source, visit, logs } = setup();
    source.items = [item('c1', 'culture')];
    const real = source.latest.bind(source);
    source.latest = async (sections, limit) => {
      const items = await real(sections, limit);
      if (limit === 10) throw new SourceError('down');
      return items;
    };
    const body = await visit('culture');
    expect(ids(body)).toEqual([['culture', 1]]);
    expect(body.cause).toBeNull();
    // Every topic is thin, but the first failure ends the top-ups.
    expect(source.calls).toHaveLength(2);
    expect(logs).toMatchObject([{ route: 'news: guardian', message: 'down' }]);
  });

  /** Ten Culture stories in memory, then every shared answer has only `fresh` and top-ups fail. */
  async function thinAfterFull(fresh: NewsItem[]) {
    const t = setup();
    const culture = async () =>
      (await t.service.read(['culture'], 10)).body.topics?.[0]?.stories.map((s) => s.headline);
    const old = (await culture())!;
    expect(old).toHaveLength(10);
    t.source.latest = (_sections, limit) =>
      limit === 200 ? Promise.resolve(fresh) : Promise.reject(new SourceError('down'));
    const refreshAt = async (ms: number) => {
      t.at(ms);
      await (
        await t.service.read(['culture'], 10)
      ).refresh!();
    };
    return { ...t, culture, old, refreshAt };
  }

  it('a failed top-up keeps the earlier stories behind the new ones, for skipped topics too', async () => {
    // Money is topped up first and fails, so Culture's own call is never made.
    const { culture, old, refreshAt } = await thinAfterFull([item('new', 'culture')]);
    await refreshAt(61 * MIN);
    expect(await culture()).toEqual(['Headline new', ...old.slice(0, 9)]);
  });

  it('stories carried over a failed top-up still go 20 hours after their own fetch', async () => {
    const { culture, at, refreshAt } = await thinAfterFull([]);
    await refreshAt(61 * MIN);
    await refreshAt(19 * HOUR);
    expect(await culture()).toHaveLength(10);
    at(20 * HOUR);
    expect(await culture()).toEqual([]);
  });

  it('carried stories leave memory on their own timer, with nobody reading', async () => {
    const { culture, refreshAt } = await thinAfterFull([]);
    vi.advanceTimersByTime(19 * HOUR);
    await refreshAt(19 * HOUR);
    expect(await culture()).toHaveLength(10);
    vi.advanceTimersByTime(HOUR);
    expect(await culture()).toEqual([]);
  });

  it.each([
    [HOUR, HOUR],
    [30 * 24 * HOUR, 24 * HOUR],
  ])('told to wait %i ms, it asks again after %i ms', async (told, waits) => {
    const { source, visit, at } = setup();
    source.failWith = new SourcePaused(told);
    await visit('world');
    at(waits - MIN);
    await visit('world');
    expect(source.calls).toHaveLength(1);
    at(waits);
    await visit('world');
    expect(source.calls).toHaveLength(2);
  });

  it('returns as many as asked, and the same stories serve another number without a call', async () => {
    const { source, service } = setup();
    expect(ids((await service.read(['money'], 10)).body)).toEqual([['money', 10]]);
    expect(ids((await service.read(['money'], 1)).body)).toEqual([['money', 1]]);
    expect(source.calls).toHaveLength(1);
  });

  it('tops up a topic that holds fewer than ten', async () => {
    const { source, service } = setup();
    const real = source.latest.bind(source);
    // The shared answer holds nine Culture stories; asked for Culture alone, the source has ten.
    source.latest = async (sections, limit) => {
      const items = await real(sections, limit);
      const cut = items.find((i) => i.section === 'culture');
      return limit === 200 ? items.filter((i) => i !== cut) : items;
    };
    expect(ids((await service.read(['culture'], 10)).body)).toEqual([['culture', 10]]);
    expect(source.calls.slice(1)).toEqual([{ sections: ['culture'], limit: 10 }]);
  });

  it('a reader during a refresh gets the old full list until the top-ups finish', async () => {
    const { source, service, at } = setup();
    const headlines = async () => {
      const { body } = await service.read(['culture'], 10);
      return { refreshing: body.refreshing, all: body.topics![0]!.stories.map((s) => s.headline) };
    };
    const old = (await headlines()).all;
    expect(old).toHaveLength(10);

    at(61 * MIN);
    const next = Array.from({ length: 10 }, (_, i) => item(`n${i}`, 'culture'));
    const real = source.latest.bind(source);
    let asked!: () => void;
    const toppingUp = new Promise<void>((resolve) => (asked = resolve));
    let release!: (items: NewsItem[]) => void;
    source.latest = async (sections, limit) => {
      if (limit !== 200) {
        asked();
        return new Promise((resolve) => (release = resolve));
      }
      const others = (await real(sections, limit)).filter((i) => i.section !== 'culture');
      return others.concat(next.slice(1));
    };
    const running = (await service.read(['culture'], 10)).refresh!();
    await toppingUp;
    expect(await headlines()).toEqual({ refreshing: true, all: old });

    release(next);
    await running;
    expect(await headlines()).toEqual({ refreshing: false, all: next.map((i) => i.headline) });
  });

  it.each([
    [new SourceError('guardian responded 500'), 'source_unreachable'],
    [new SourcePaused(1000), 'source_limit_reached'],
  ] as const)('%s with stories in memory: old stories and the cause', async (err, cause) => {
    const { source, visit, at, logs } = setup();
    await visit('world');
    at(61 * MIN);
    source.failWith = err;
    await visit('world');
    const body = await visit('world');
    expect(ids(body)).toEqual([['world', 3]]);
    // Backing off: no refresh runs, so the page isn't told to re-read.
    expect(body).toMatchObject({ cause, refreshing: false });
    expect(source.calls).toHaveLength(2);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ route: 'news: guardian', error: err.name });

    source.failWith = null;
    at(61 * MIN + 15 * MIN);
    await visit('world');
    expect((await visit('world')).cause).toBeNull();
  });

  it('Workers: a call that fails after another one succeeded leaves no note over fresh stories', async () => {
    const { source, service } = setup({ shareInFlight: false });
    const real = source.latest.bind(source);
    let fail!: (e: Error) => void;
    source.latest = () => new Promise((_, reject) => (fail = reject));
    const slow = service.read(['world'], 3);
    source.latest = real;
    expect(ids((await service.read(['world'], 3)).body)).toEqual([['world', 3]]);
    fail(new SourceError('down'));
    expect((await slow).body.cause).toBeNull();
  });

  it('Workers: a call that fails while another one is topping up leaves no note', async () => {
    const { source, service } = setup({ shareInFlight: false });
    const real = source.latest.bind(source);
    let asked!: () => void;
    const toppingUp = new Promise<void>((resolve) => (asked = resolve));
    let release!: (items: NewsItem[]) => void;
    // A's shared answer holds no Culture story, so it tops up, and is held there.
    source.latest = async (sections, limit) => {
      if (limit === 200)
        return (await real(sections, limit)).filter((i) => i.section !== 'culture');
      asked();
      return new Promise((resolve) => (release = resolve));
    };
    const a = service.read(['world'], 3);
    await toppingUp;
    source.latest = () => Promise.reject(new SourceError('down'));
    await service.read(['world'], 3);
    release([]);
    await a;
    expect((await service.read(['world'], 3)).body.cause).toBeNull();
  });

  it('source down with nothing in memory: topics null, and no second call for 15 minutes', async () => {
    const { source, visit, at } = setup();
    source.failWith = new SourceError('down');
    const down = { topics: null, refreshing: false, cause: 'source_unreachable' };
    expect(await visit('world')).toEqual(down);
    at(14 * MIN);
    expect(await visit('world')).toEqual(down);
    expect(source.calls).toHaveLength(1);
    at(15 * MIN);
    source.failWith = null;
    expect(ids(await visit('world'))).toEqual([['world', 3]]);
  });

  it('stories older than 20 hours are never returned, even while the source is down', async () => {
    const { source, visit, at } = setup();
    await visit('world');
    source.failWith = new SourceError('down');
    at(20 * HOUR - 1);
    expect((await visit('world')).topics).not.toBeNull();
    at(20 * HOUR);
    expect((await visit('world')).topics).toBeNull();
  });

  it('the 20-hour timer empties memory without a reader', async () => {
    const { source, visit } = setup();
    await visit('world');
    vi.advanceTimersByTime(20 * HOUR);
    // The clock hasn't moved, so only the timer can have dropped the stories.
    await visit('world');
    expect(source.calls).toHaveLength(2);
  });

  it("the timer doesn't keep the process alive", async () => {
    vi.useRealTimers();
    const spy = vi.spyOn(globalThis, 'setTimeout');
    try {
      await setup().visit('world');
      const timer = spy.mock.results.at(-1)!.value as NodeJS.Timeout;
      expect(timer.hasRef()).toBe(false);
      clearTimeout(timer);
    } finally {
      spy.mockRestore();
    }
  });

  it('no topics chosen: an empty list and no call to the source', async () => {
    const { source, visit } = setup();
    expect(await visit()).toEqual({ topics: [], refreshing: false, cause: null });
    expect(source.calls).toHaveLength(0);
  });
});

describe('GET /news/stories', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness();
  }, 120_000);
  afterAll(async () => {
    await h?.close();
  });

  it('is 401 signed out and 404 with both flags off', async () => {
    expect((await h.app.request('/news/stories')).status).toBe(401);
    // Migration 0029 switches widgets.headlines on, which also opens this route.
    await setGlobalFlag(h.db, 'widgets.headlines', false);
    const u = await h.asUser('news-off@example.com');
    expect((await u.get('/news/stories')).status).toBe(404);
  });

  it('leaves the /news page to the SPA fallback', async () => {
    // Signed out, a claimed path would answer 401; unclaimed means a plain 404.
    expect((await h.app.request('/news')).status).toBe(404);
  });

  it("answers the person's topics, and refreshes after the response when stale", async () => {
    await setGlobalFlag(h.db, 'news', true);
    const u = await h.asUser('news-on@example.com');
    const flags = (await (await u.get('/flags')).json()) as { flags: Record<string, boolean> };
    expect(flags.flags.news).toBe(true);
    const read = async () => {
      const res = await u.get('/news/stories');
      expect(res.status).toBe(200);
      return (await res.json()) as {
        topics: { id: string; stories: { url: string }[] }[];
        refreshing: boolean;
      };
    };
    expect(ids(await read())).toEqual([
      ['money', 3],
      ['business', 3],
      ['world', 3],
    ]);
    const before = h.newsFake.calls.length;
    h.clock.set(new Date(h.clock.now().getTime() + 61 * MIN));
    expect((await read()).refreshing).toBe(true);
    expect(h.newsFake.calls).toHaveLength(before + 1);
    expect((await read()).refreshing).toBe(false);
  });
});

describe('without GUARDIAN_API_KEY', () => {
  it('answers 503, and /flags reports news off even when the row is on', async () => {
    const h = await startHarness(undefined, { omitNews: true });
    try {
      await setGlobalFlag(h.db, 'news', true);
      const u = await h.asUser('news-nokey@example.com');
      const res = await u.get('/news/stories');
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ error: { code: 'feature_unavailable' } });
      const { flags } = (await (await u.get('/flags')).json()) as {
        flags: Record<string, boolean>;
      };
      expect(flags.news).toBe(false);
    } finally {
      await h.close();
    }
  }, 120_000);
});

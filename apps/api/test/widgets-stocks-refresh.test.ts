import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { setGlobalFlag } from '@desk/db';
import { startHarness, type Harness, type ApiClient } from './harness.js';
import { createStocksService } from '../src/services/stocks.js';
import { widgetsStocksRefreshJob } from '../src/jobs/widgets-stocks-refresh.js';
import { widgetsPurgeJob } from '../src/jobs/widgets-purge.js';
import { pauseUntil } from '../src/services/source-usage.js';
import { ensureWidgetJobs } from '../src/jobs/widgets-weather-refresh.js';
import { registerAllJobs } from '../src/jobs/register.js';
import { jobs } from '../src/jobs/index.js';

// T030: the daily stocks refresh job, its purge and its registration (spec 008 FR-011..013, 015, 017, SC-003).

const ctx = { updateProgress: async () => {} };
type Row = Record<string, unknown>;
const AAPL = 'AAPL.US';
const SNDL = 'SNDL.US';
const VOD = 'VOD.LSE';
const DAY = 86_400_000;

describe('widgets stocks refresh job', () => {
  let h: Harness;
  const enqueued: { name: string; runAfter?: Date | undefined }[] = [];
  const enqueue = async (name: string, _p: unknown, opts?: { runAfter?: Date }) => {
    enqueued.push({ name, runAfter: opts?.runAfter });
    return 'id';
  };
  const service = () =>
    createStocksService({
      db: h.db,
      source: h.stocksFake,
      clock: h.clock,
      logger: { log: () => undefined },
      dailyCalls: 20,
    });
  const run = () =>
    widgetsStocksRefreshJob({ db: h.db, stocks: service(), clock: h.clock, enqueue })({}, ctx);
  const rows = async (q: ReturnType<typeof sql>) => (await h.db.execute(q)) as unknown as Row[];
  const listing = (id: string, exchange: 'US' | 'LSE', attempt: Date, used: Date = attempt) =>
    h.db.execute(sql`
      INSERT INTO stock_listings (id, ticker, exchange, name, unit, last_attempt_at, last_ok_at, last_used_at)
      VALUES (${id}, ${id.split('.')[0]}, ${exchange}, ${id}, ${exchange === 'US' ? 'USD' : 'GBX'},
              ${attempt.toISOString()}::timestamptz, ${attempt.toISOString()}::timestamptz, ${used.toISOString()}::timestamptz)`);
  // Puts the ids on a person's Stocks list (T050: the list, not a widget, makes a listing wanted).
  const widget = async (userId: string, ids: string[]) => {
    for (const [i, id] of ids.entries()) {
      await h.db.execute(sql`
        INSERT INTO stock_list_entries (user_id, listing_id, position)
        VALUES (${userId}, ${id}, ${i}) ON CONFLICT DO NOTHING`);
    }
  };
  const close = (id: string, date: string) =>
    h.db.execute(
      sql`INSERT INTO stock_closes (listing_id, trade_date, close_units) VALUES (${id}, ${date}::date, 100)`,
    );

  beforeAll(async () => {
    h = await startHarness();
    await setGlobalFlag(h.db, 'widgets.stocks', true);
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    h.clock.set(new Date('2026-12-05T10:00:00Z'));
    h.stocksFake.calls.history = 0;
    h.stocksFake.failAll(false);
    h.stocksFake.failIds([]);
    h.stocksFake.pauseSource(0);
    enqueued.length = 0;
    await h.db.execute(sql`DELETE FROM widgets`);
    await h.db.execute(sql`DELETE FROM stock_list_entries`);
    await h.db.execute(sql`DELETE FROM stock_listings`);
    await h.db.execute(sql`TRUNCATE widget_source_usage`);
    await h.db.execute(sql`DELETE FROM flags WHERE key = 'widgets.stocks_paused_until'`);
  });

  // The two exchanges' refresh windows never overlap (US 00:00Z after the day, LSE 19:30Z), so a
  // day needs two passes: US listings first, then London's.
  describe.each([
    ['weekday', new Date('2026-12-07T10:00:00Z')],
    ['weekend', new Date('2026-12-05T10:00:00Z')],
  ])('SC-003 on a %s', (_label, added) => {
    it('50 users adding and reading 20 times each cost one call per listing on the add day and three on the next', async () => {
      // Added after both instants of the day (US 00:00Z, London 19:30Z): nothing is due until the next ones.
      h.clock.set(new Date(added.toISOString().slice(0, 10) + 'T23:00:00Z'));
      const clients: ApiClient[] = [];
      for (let i = 0; i < 50; i++) clients.push(await h.asUser(`sc3-${i}@example.com`));
      for (const q of ['apple', 'vodafone', 'vwrl']) {
        expect((await clients[0]!.get(`/stocks/search?q=${q}`)).status).toBe(200);
      }
      for (const c of clients) {
        const res = await c.post('/stocks/list', { ids: [AAPL, VOD, 'VWRL.LSE'] });
        expect(res.status).toBe(200);
      }
      expect(h.stocksFake.calls.history).toBe(3); // the first add only; the other 49 reuse the rows
      h.stocksFake.calls.history = 0;
      await Promise.all(
        clients.map(async (c) => {
          for (let i = 0; i < 20; i++) expect((await c.get('/widgets')).status).toBe(200);
        }),
      );
      expect(h.stocksFake.calls.history).toBe(0);

      const day = new Date(added.getTime() + DAY);
      h.clock.set(new Date(day.toISOString().slice(0, 10) + 'T01:00:00Z')); // past New York's instant
      await run();
      expect(h.stocksFake.calls.history).toBe(1);
      await run();
      expect(h.stocksFake.calls.history).toBe(1);

      h.clock.set(new Date(day.toISOString().slice(0, 10) + 'T20:00:00Z')); // past London's instant
      await run();
      expect(h.stocksFake.calls.history).toBe(3);
      await run();
      expect(h.stocksFake.calls.history).toBe(3);
    }, 120_000);
  });

  it('a delisted id is marked gone, keeps its closes and does not stop the others', async () => {
    const t = new Date('2026-12-05T10:00:00Z');
    await listing(AAPL, 'US', t);
    await listing(SNDL, 'US', t);
    await close(AAPL, '2026-12-01');
    const u = await h.asUser('gone@example.com');
    await widget(u.userId, [AAPL, SNDL]);
    h.stocksFake.delist(AAPL);
    h.clock.set(new Date('2026-12-06T01:00:00Z'));
    await run(); // the fake has no undelist: AAPL stays gone for the later tests, which don't read it
    const l = await rows(
      sql`SELECT id, gone_at IS NOT NULL AS gone FROM stock_listings ORDER BY id`,
    );
    expect(l).toEqual([
      { id: AAPL, gone: true },
      { id: SNDL, gone: false },
    ]);
    expect(
      await rows(
        sql`SELECT 1 FROM stock_closes WHERE listing_id = ${AAPL} AND trade_date = '2026-12-01'`,
      ),
    ).toHaveLength(1);
    expect(await rows(sql`SELECT 1 FROM stock_closes WHERE listing_id = ${SNDL}`)).not.toHaveLength(
      0,
    );
  });

  it('bumps last_used_at for referenced listings only', async () => {
    const old = new Date('2026-11-01T00:00:00Z');
    await listing(AAPL, 'US', old);
    await listing(VOD, 'LSE', old);
    const u = await h.asUser('used@example.com');
    await widget(u.userId, [AAPL]);
    await run();
    const l = await rows(
      sql`SELECT id, last_used_at = ${h.clock.now().toISOString()}::timestamptz AS bumped FROM stock_listings ORDER BY id`,
    );
    expect(l).toEqual([
      { id: AAPL, bumped: true },
      { id: VOD, bumped: false },
    ]);
  });

  it('a listed listing 40 days old survives the purge and is bumped; an unlisted one is purged', async () => {
    const old = new Date(h.clock.now().getTime() - 40 * DAY);
    await listing(AAPL, 'US', old, old);
    await listing(VOD, 'LSE', old, old);
    const u = await h.asUser('listed@example.com');
    await widget(u.userId, [AAPL]);
    await run();
    const bumped = await rows(
      sql`SELECT last_used_at = ${h.clock.now().toISOString()}::timestamptz AS b FROM stock_listings WHERE id = ${AAPL}`,
    );
    expect(bumped).toEqual([{ b: true }]);
    await widgetsPurgeJob({ db: h.db, clock: h.clock, enqueue })({}, ctx);
    expect((await rows(sql`SELECT id FROM stock_listings`)).map((r) => r['id'])).toEqual([AAPL]);
  });

  it('dueListings returns list entries and ignores widget settings', async () => {
    const t = new Date('2026-12-05T10:00:00Z');
    await listing(AAPL, 'US', t);
    await listing(SNDL, 'US', t);
    const u = await h.asUser('due-list@example.com');
    // A widget naming SNDL (as old rows did) adds nothing; only the list entry counts.
    await h.db.execute(sql`INSERT INTO widgets (user_id, kind, position, settings)
      VALUES (${u.userId}, 'stocks', 0, '{"listings":["SNDL.US"]}'::jsonb)`);
    await widget(u.userId, [AAPL]);
    expect(await service().dueListings(new Date('2026-12-06T12:00:00Z'))).toEqual([AAPL]);
  });

  it('re-enqueues itself one hour later, even when a pass throws', async () => {
    const boom = {
      ...service(),
      dueListings: async () => {
        throw new Error('boom');
      },
    };
    await expect(
      widgetsStocksRefreshJob({ db: h.db, stocks: boom, clock: h.clock, enqueue })({}, ctx),
    ).resolves.toBeUndefined();
    expect(enqueued).toEqual([
      { name: 'widgets.stocks_refresh', runAfter: new Date(h.clock.now().getTime() + 3600_000) },
    ]);
  });

  describe('retry and due window', () => {
    const lastOk = async (id: string) =>
      new Date(
        (await rows(sql`SELECT last_ok_at FROM stock_listings WHERE id = ${id}`))[0]![
          'last_ok_at'
        ] as string,
      ).toISOString();

    // SNDL: the delist test above leaves AAPL gone in the shared fake.
    it('a failed pass is retried 6 hours later, not hourly', async () => {
      const t = new Date('2026-12-05T10:00:00Z');
      await listing(SNDL, 'US', t);
      const u = await h.asUser('retry-fail@example.com');
      await widget(u.userId, [SNDL]);
      h.clock.set(new Date('2026-12-06T01:00:00Z'));
      h.stocksFake.failAll(true);
      await run();
      expect(h.stocksFake.calls.history).toBe(1);
      h.stocksFake.failAll(false);
      h.clock.set(new Date('2026-12-06T02:00:00Z'));
      await run();
      expect(h.stocksFake.calls.history).toBe(1);
      h.clock.set(new Date('2026-12-06T07:00:00Z'));
      await run();
      expect(h.stocksFake.calls.history).toBe(2);
      expect(await lastOk(SNDL)).toBe('2026-12-06T07:00:00.000Z');
    });

    it('a stored pause that lifts does not spend the day either', async () => {
      const t = new Date('2026-12-05T10:00:00Z');
      await listing(SNDL, 'US', t);
      const u = await h.asUser('retry-pause@example.com');
      await widget(u.userId, [SNDL]);
      h.clock.set(new Date('2026-12-06T01:00:00Z'));
      h.stocksFake.pauseSource(60_000);
      await run();
      h.stocksFake.pauseSource(0);
      h.clock.set(new Date('2026-12-06T02:00:00Z'));
      await run();
      expect(await lastOk(SNDL)).toBe('2026-12-06T02:00:00.000Z');
    });

    it('recovers a missed window after the exchange has passed local midnight', async () => {
      await listing(AAPL, 'US', new Date('2026-12-04T10:00:00Z')); // missed Dec 5 00:00Z and Dec 6 00:00Z
      await listing(SNDL, 'US', new Date('2026-12-06T00:30:00Z')); // attempted after the latest instant
      const u = await h.asUser('missed@example.com');
      await widget(u.userId, [AAPL, SNDL]);
      // 12:00Z is New York 07:00 on Dec 6: today's instant (Dec 7 00:00Z) is still ahead.
      expect(await service().dueListings(new Date('2026-12-06T12:00:00Z'))).toEqual([AAPL]);
    });

    it('does not return listings marked gone', async () => {
      await listing(AAPL, 'US', new Date('2026-12-04T10:00:00Z'));
      await h.db.execute(sql`UPDATE stock_listings SET gone_at = now() WHERE id = ${AAPL}`);
      const u = await h.asUser('goneskip@example.com');
      await widget(u.userId, [AAPL]);
      expect(await service().dueListings(new Date('2026-12-07T01:00:00Z'))).toEqual([]);
    });
  });

  describe('job resilience and logging', () => {
    it('one throwing listing does not stop the others, and outcomes are logged without user ids', async () => {
      const t = new Date('2026-12-05T10:00:00Z');
      await listing(AAPL, 'US', t);
      await listing(SNDL, 'US', t);
      const u = await h.asUser('throws@example.com');
      await widget(u.userId, [AAPL, SNDL]);
      h.clock.set(new Date('2026-12-06T01:00:00Z'));
      const real = service();
      const stocks = {
        dueListings: real.dueListings,
        refreshListing: async (id: string) => {
          if (id === AAPL) throw new Error('plain');
          return real.refreshListing(id);
        },
      };
      const events: Record<string, unknown>[] = [];
      await widgetsStocksRefreshJob({
        db: h.db,
        stocks,
        clock: h.clock,
        enqueue,
        logger: { log: (e) => void events.push(e) },
      })({}, ctx);
      expect(h.stocksFake.calls.history).toBe(1); // SNDL still refreshed
      expect(events).toContainEqual(expect.objectContaining({ listingId: AAPL, outcome: 'error' }));
      expect(JSON.stringify(events)).not.toContain(u.userId);
    });

    it('logs failed and gone outcomes', async () => {
      const t = new Date('2026-12-05T10:00:00Z');
      await listing(AAPL, 'US', t);
      const u = await h.asUser('logout@example.com');
      await widget(u.userId, [AAPL]);
      h.clock.set(new Date('2026-12-06T01:00:00Z'));
      h.stocksFake.failAll(true);
      const events: Record<string, unknown>[] = [];
      await widgetsStocksRefreshJob({
        db: h.db,
        stocks: service(),
        clock: h.clock,
        enqueue,
        logger: { log: (e) => void events.push(e) },
      })({}, ctx);
      expect(events).toContainEqual(
        expect.objectContaining({ listingId: AAPL, outcome: 'failed' }),
      );
    });
  });

  // T041: an outage is named as an outage and cannot spend the day's budget.
  describe('outage', () => {
    const T0 = new Date('2026-12-06T20:00:00Z'); // both exchanges' instants have passed
    const HOUR = 3600_000;
    const seedState = (n: number, lastFailure: Date | null) =>
      h.db.execute(sql`
        INSERT INTO widget_source_state (source, consecutive_failures, last_failure_at)
        VALUES ('eodhd', ${n}, ${lastFailure?.toISOString() ?? null}::timestamptz)
        ON CONFLICT (source) DO UPDATE SET consecutive_failures = EXCLUDED.consecutive_failures,
          last_failure_at = EXCLUDED.last_failure_at`);
    const spendBudget = () =>
      h.db.execute(sql`INSERT INTO widget_source_usage (day, source, calls, failures)
        VALUES (${h.clock.now().toISOString().slice(0, 10)}, 'eodhd', 20, 0)`);
    const causeOf = async (c: ApiClient) => {
      const body = (await (await c.get('/widgets')).json()) as {
        widgets: { kind: string; cause?: string }[];
      };
      return body.widgets.find((w) => w.kind === 'stocks')?.cause;
    };
    const track = async (email: string, ids: [string, 'US' | 'LSE'][]) => {
      const prev = new Date('2026-12-05T10:00:00Z');
      for (const [id, ex] of ids) await listing(id, ex, prev);
      const u = await h.asUser(email);
      await widget(
        u.userId,
        ids.map(([id]) => id),
      );
      // causeOf reads the person's Stocks widget; the list alone shows nothing on GET /widgets.
      await h.db.execute(sql`INSERT INTO widgets (user_id, kind, position, settings)
        VALUES (${u.userId}, 'stocks', 0, '{}'::jsonb)`);
      return u;
    };
    const three: [string, 'US' | 'LSE'][] = [
      [SNDL, 'US'],
      [VOD, 'LSE'],
      ['VWRL.LSE', 'LSE'],
    ];
    beforeEach(async () => {
      await h.db.execute(sql`TRUNCATE widget_source_state`);
    });

    it('a spent budget with a failing streak is an outage, not a limit', async () => {
      const u = await track('outage-1@example.com', [[SNDL, 'US']]);
      await spendBudget();
      await seedState(3, new Date(h.clock.now().getTime() - HOUR));
      expect(await causeOf(u)).toBe('source_unreachable');
    });

    it('a stored pause wins over a failing streak', async () => {
      const u = await track('outage-2@example.com', [[SNDL, 'US']]);
      await seedState(3, new Date(h.clock.now().getTime() - HOUR));
      await pauseUntil(h.db, 'stocks', new Date(h.clock.now().getTime() + HOUR));
      expect(await causeOf(u)).toBe('source_limit_reached');
    });

    it('a spent budget with no streak is still a limit', async () => {
      const u = await track('outage-3@example.com', [[SNDL, 'US']]);
      await spendBudget();
      expect(await causeOf(u)).toBe('source_limit_reached');
    });

    it('a day-long outage costs at most 6 calls and is never called a limit', async () => {
      const u = await track('outage-4@example.com', three);
      h.stocksFake.failAll(true);
      for (let hr = 0; hr < 24; hr++) {
        h.clock.set(new Date(T0.getTime() + hr * HOUR));
        await run();
        expect(await causeOf(u), `hour ${hr}`).toBe('source_unreachable');
      }
      expect(h.stocksFake.calls.history).toBeLessThanOrEqual(6);
    }, 120_000);

    const streak = async () =>
      (
        await rows(
          sql`SELECT consecutive_failures AS n FROM widget_source_state WHERE source = 'eodhd'`,
        )
      )[0]?.['n'] as number;
    const lastOkOf = async (id: string) =>
      new Date(
        (await rows(sql`SELECT last_ok_at FROM stock_listings WHERE id = ${id}`))[0]![
          'last_ok_at'
        ] as string,
      ).toISOString();

    it('a listing that always fails does not starve the others during a probe', async () => {
      const t = (ms: number) => new Date(T0.getTime() + ms).toISOString();
      // BARC sorts first by id; its last attempt was 7 h ago, so it queues behind the older ones.
      const prev = new Date('2026-12-05T10:00:00Z');
      await listing(VOD, 'LSE', prev);
      await listing('VWRL.LSE', 'LSE', prev);
      await listing('BARC.LSE', 'LSE', new Date(T0.getTime() - 7 * HOUR));
      const u = await h.asUser('starve@example.com');
      await widget(u.userId, ['BARC.LSE', VOD, 'VWRL.LSE']);
      await seedState(3, new Date(T0.getTime() - 7 * HOUR));
      h.stocksFake.failIds(['BARC.LSE']);
      h.clock.set(T0);
      await run();
      expect(await lastOkOf(VOD)).toBe(t(0));
      expect(await lastOkOf('VWRL.LSE')).toBe(t(0));
      expect(await streak()).toBeLessThan(3);
    });

    it('one always-failing listing costs at most 5 calls a day and the healthy ones exactly 1 each', async () => {
      await track('leak@example.com', [
        ['BARC.LSE', 'LSE'],
        [VOD, 'LSE'],
        ['VWRL.LSE', 'LSE'],
      ]);
      h.stocksFake.failIds(['BARC.LSE']);
      const seen: Record<string, number> = {};
      const real = h.stocksFake.history.bind(h.stocksFake);
      const spy = vi.spyOn(h.stocksFake, 'history').mockImplementation((id, from, to) => {
        seen[id] = (seen[id] ?? 0) + 1;
        return real(id, from, to);
      });
      try {
        for (let hr = 0; hr < 24; hr++) {
          h.clock.set(new Date(T0.getTime() + hr * HOUR));
          await run();
        }
      } finally {
        spy.mockRestore();
      }
      expect(seen['BARC.LSE']).toBeLessThanOrEqual(5);
      expect(seen[VOD]).toBe(1);
      expect(seen['VWRL.LSE']).toBe(1);
    }, 120_000);

    it('a successful upstream call (a search) proves the source is reachable', async () => {
      const u = await track('search-clears@example.com', [[SNDL, 'US']]);
      await seedState(3, new Date(h.clock.now().getTime() - HOUR));
      expect(await causeOf(u)).toBe('source_unreachable');
      const before = h.stocksFake.calls.search;
      expect((await u.get('/stocks/search?q=zzqxnotcached')).status).toBe(200);
      expect(h.stocksFake.calls.search).toBe(before + 1);
      expect(await causeOf(u)).toBeUndefined();
    });

    it('a pass skipped for back-off logs it once, without a listing id', async () => {
      await track('backoff-log@example.com', three);
      await seedState(3, new Date(T0.getTime() - HOUR));
      h.clock.set(T0);
      const events: Record<string, unknown>[] = [];
      await widgetsStocksRefreshJob({
        db: h.db,
        stocks: service(),
        clock: h.clock,
        enqueue,
        logger: { log: (e) => void events.push(e) },
      })({}, ctx);
      expect(h.stocksFake.calls.history).toBe(0);
      const logged = events.filter((e) => e['outcome'] === 'backing_off');
      expect(logged).toHaveLength(1);
      expect(logged[0]).not.toHaveProperty('listingId');
    });

    it('a stored pause makes no history calls and does not spend the listing', async () => {
      await track('paused-job@example.com', three);
      h.clock.set(T0);
      await pauseUntil(h.db, 'stocks', new Date(T0.getTime() + HOUR));
      await run();
      expect(h.stocksFake.calls.history).toBe(0);
      expect(
        await rows(sql`SELECT 1 FROM stock_listings WHERE last_attempt_at >= ${T0.toISOString()}`),
      ).toHaveLength(0);
    });

    it('on a weekend, a failing streak with data under 30 h old is ready with the outage cause', async () => {
      const u = await track('weekend@example.com', [[SNDL, 'US']]);
      h.clock.set(new Date('2026-12-06T12:00:00Z')); // Sunday, 26 h after the seeded refresh
      await seedState(3, new Date(h.clock.now().getTime() - HOUR));
      const body = (await (await u.get('/widgets')).json()) as {
        widgets: { kind: string; state: string; cause?: string }[];
      };
      const w = body.widgets.find((x) => x.kind === 'stocks');
      expect(w).toMatchObject({ state: 'ready', cause: 'source_unreachable' });
    });

    it('after recovery and 6 hours, one pass refreshes all three listings', async () => {
      await track('outage-5@example.com', three);
      await seedState(3, new Date(T0.getTime() - 5 * HOUR));
      h.clock.set(T0);
      await run(); // 5 h since the last failure: skipped
      expect(h.stocksFake.calls.history).toBe(0);
      h.clock.set(new Date(T0.getTime() + HOUR));
      await run();
      expect(h.stocksFake.calls.history).toBe(3);
      expect(
        await rows(
          sql`SELECT consecutive_failures AS n FROM widget_source_state WHERE source = 'eodhd'`,
        ),
      ).toEqual([{ n: 0 }]);
    });
  });

  describe('purge', () => {
    it('drops search-cache rows older than 30 days and keeps newer ones', async () => {
      const at = (d: number) => new Date(h.clock.now().getTime() - d * DAY).toISOString();
      await h.db.execute(sql`DELETE FROM stock_search_cache`);
      await h.db.execute(sql`INSERT INTO stock_search_cache (query, results, fetched_at) VALUES
        ('old', '[]'::jsonb, ${at(31)}::timestamptz), ('recent', '[]'::jsonb, ${at(29)}::timestamptz)`);
      await widgetsPurgeJob({ db: h.db, clock: h.clock, enqueue })({}, ctx);
      expect(
        (await rows(sql`SELECT query FROM stock_search_cache`)).map((r) => r['query']),
      ).toEqual(['recent']);
    });

    it('keeps a listing a widget references even when the refresh job has not run; deletes an unreferenced one', async () => {
      const ago31 = new Date(h.clock.now().getTime() - 31 * DAY);
      await listing(AAPL, 'US', ago31, ago31);
      await listing(VOD, 'LSE', ago31, ago31);
      await close(AAPL, '2026-12-01');
      const u = await h.asUser('purge-ref@example.com');
      await widget(u.userId, [AAPL]);
      await widgetsPurgeJob({ db: h.db, clock: h.clock, enqueue })({}, ctx); // no run() first
      expect((await rows(sql`SELECT id FROM stock_listings`)).map((r) => r['id'])).toEqual([AAPL]);
      expect(await rows(sql`SELECT 1 FROM stock_closes WHERE listing_id = ${AAPL}`)).toHaveLength(
        1,
      );
    });

    it('drops listings unused for 30 days and closes over 400 days old; keeps referenced ones', async () => {
      const now = h.clock.now();
      const ago = (d: number) => new Date(now.getTime() - d * DAY);
      const date = (d: number) => ago(d).toISOString().slice(0, 10);
      await listing(AAPL, 'US', ago(1), ago(31)); // unused 31 days
      await listing(VOD, 'LSE', ago(1), ago(31)); // unused 31 days, but a widget refers to it
      await listing(SNDL, 'US', ago(1), ago(29)); // used 29 days ago
      const u = await h.asUser('purge@example.com');
      await widget(u.userId, [VOD]);
      await close(SNDL, date(401));
      await close(SNDL, date(399));
      await run(); // bumps VOD
      await widgetsPurgeJob({ db: h.db, clock: h.clock, enqueue })({}, ctx);
      expect(
        (await rows(sql`SELECT id FROM stock_listings ORDER BY id`)).map((r) => r['id']),
      ).toEqual([SNDL, VOD]);
      expect(
        (
          await rows(sql`SELECT trade_date::text AS d FROM stock_closes WHERE listing_id = ${SNDL}`)
        ).map((r) => r['d']),
      ).toEqual([date(399)]);
      expect(enqueued).toContainEqual({
        name: 'widgets.purge',
        runAfter: new Date(now.getTime() + DAY),
      });
    });
  });

  describe('registration (FR-017)', () => {
    const base = () => ({
      db: h.db,
      getRate: (async () => undefined) as never,
      ratesProvider: {} as never,
      limiter: {} as never,
      weather: h.weatherFake,
      enqueue,
    });
    it('is registered only when stocks is given', () => {
      jobs.delete('widgets.stocks_refresh');
      registerAllJobs(base());
      expect(jobs.has('widgets.stocks_refresh')).toBe(false);
      registerAllJobs({ ...base(), stocks: { source: h.stocksFake, dailyCalls: 20 } });
      expect(jobs.has('widgets.stocks_refresh')).toBe(true);
    });

    it('ensureWidgetJobs queues it once, including two concurrent calls, and only once registered', async () => {
      const queued = () =>
        rows(sql`SELECT 1 FROM jobs WHERE name = 'widgets.stocks_refresh' AND status = 'queued'`);
      await h.db.execute(sql`DELETE FROM jobs WHERE name = 'widgets.stocks_refresh'`);
      jobs.delete('widgets.stocks_refresh');
      await ensureWidgetJobs(h.db, h.clock.now());
      expect(await queued()).toHaveLength(0);
      registerAllJobs({ ...base(), stocks: { source: h.stocksFake, dailyCalls: 20 } });
      await Promise.all([
        ensureWidgetJobs(h.db, h.clock.now()),
        ensureWidgetJobs(h.db, h.clock.now()),
      ]);
      await ensureWidgetJobs(h.db, h.clock.now());
      expect(await queued()).toHaveLength(1);
    });
  });
});

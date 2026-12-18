import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { setGlobalFlag } from '@desk/db';
import { startHarness, type Harness, type ApiClient } from './harness.js';
import { createStocksService } from '../src/services/stocks.js';
import { widgetsStocksRefreshJob } from '../src/jobs/widgets-stocks-refresh.js';
import { widgetsPurgeJob } from '../src/jobs/widgets-purge.js';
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
  const widget = (userId: string, ids: string[], position = 0) =>
    h.db.execute(sql`
      INSERT INTO widgets (user_id, kind, position, settings)
      VALUES (${userId}, 'stocks', ${position}, ${JSON.stringify({ listings: ids, period: '1M' })}::jsonb)`);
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
    h.stocksFake.pauseSource(0);
    enqueued.length = 0;
    await h.db.execute(sql`DELETE FROM widgets`);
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
    it('50 users reading 20 times each cost no source calls; one pass costs one call per listing', async () => {
      h.clock.set(added);
      await listing(AAPL, 'US', added);
      await listing(SNDL, 'US', added);
      // London's same-day instant (19:30Z) had already been served, so only the next one is due.
      await listing(VOD, 'LSE', new Date(added.toISOString().slice(0, 10) + 'T20:00:00Z'));
      const clients: ApiClient[] = [];
      for (let i = 0; i < 50; i++) {
        const u = await h.asUser(`sc3-${i}@example.com`);
        await widget(u.userId, [AAPL, VOD, SNDL]);
        clients.push(u);
      }
      await Promise.all(
        clients.map(async (c) => {
          for (let i = 0; i < 20; i++) expect((await c.get('/widgets')).status).toBe(200);
        }),
      );
      expect(h.stocksFake.calls.history).toBe(0);

      const day = new Date(added.getTime() + DAY);
      h.clock.set(new Date(day.toISOString().slice(0, 10) + 'T01:00:00Z')); // past New York's instant
      await run();
      expect(h.stocksFake.calls.history).toBe(2);
      await run();
      expect(h.stocksFake.calls.history).toBe(2);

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
    it('a failed pass does not spend the day: the next hourly pass fetches and stores', async () => {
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
      expect(h.stocksFake.calls.history).toBe(2);
      expect(await lastOk(SNDL)).toBe('2026-12-06T02:00:00.000Z');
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

  describe('purge', () => {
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

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { StocksFake } from '@desk/connectors/stocks/fake';
import { ListingGone, SourcePaused } from '@desk/connectors/stocks';
import { startHarness, type Harness } from './harness.js';
import { createStocksService, refreshInstant } from '../src/services/stocks.js';
import { pausedUntil } from '../src/services/source-usage.js';
import { ApiError } from '../src/lib/api-error.js';

// T010: shared search cache, daily budget, capacity, pause, refresh and due instants (FR-010..016).

const t0 = new Date('2026-12-05T10:00:00Z'); // a Saturday

describe('refreshInstant (close + 3 h in the exchange zone)', () => {
  it.each([
    ['US', '2026-07-01T12:00:00Z', '2026-07-01T23:00:00.000Z'], // EDT, 19:00 local
    ['US', '2026-12-01T12:00:00Z', '2026-12-02T00:00:00.000Z'], // EST, 19:00 local
    ['LSE', '2026-07-01T12:00:00Z', '2026-07-01T18:30:00.000Z'], // BST, 19:30 local
    ['LSE', '2026-12-01T12:00:00Z', '2026-12-01T19:30:00.000Z'], // GMT
    ['LSE', '2026-12-05T12:00:00Z', '2026-12-05T19:30:00.000Z'], // Saturday still has one
    ['US', '2026-12-06T12:00:00Z', '2026-12-07T00:00:00.000Z'], // Sunday
    ['US', '2026-03-08T12:00:00Z', '2026-03-08T23:00:00.000Z'], // spring forward, EDT by evening
    ['US', '2026-11-01T12:00:00Z', '2026-11-02T00:00:00.000Z'], // fall back, EST by evening
    ['LSE', '2026-03-29T12:00:00Z', '2026-03-29T18:30:00.000Z'], // BST begins
    ['LSE', '2026-10-25T12:00:00Z', '2026-10-25T19:30:00.000Z'], // GMT returns
  ] as const)('%s on %s is %s', (exchange, now, expected) => {
    expect(refreshInstant(exchange, new Date(now)).toISOString()).toBe(expected);
  });
});

describe('stocks service (T010)', () => {
  let h: Harness;
  let fake: StocksFake;
  const logs: unknown[] = [];
  const logger = { log: (e: unknown) => void logs.push(e) };
  const make = (dailyCalls = 20, source: StocksFake = fake) =>
    createStocksService({
      db: h.db,
      source,
      clock: h.clock,
      logger: logger as never,
      dailyCalls,
    });
  const usage = async () =>
    (
      (await h.db.execute(
        sql`SELECT coalesce(sum(calls), 0)::int AS n FROM widget_source_usage WHERE source = 'eodhd'`,
      )) as unknown as { n: number }[]
    )[0]!.n;
  // last_ok_at set: a row without it reads as "being added" (in flight or abandoned).
  const track = (id: string, exchange = 'US', lastAttemptAt: string | null = null) =>
    h.db
      .execute(sql`INSERT INTO stock_listings (id, ticker, exchange, name, unit, last_attempt_at, last_ok_at)
      VALUES (${id}, ${id.split('.')[0]}, ${exchange}, ${id}, 'USD', ${lastAttemptAt}, ${t0.toISOString()})`);

  beforeAll(async () => {
    h = await startHarness();
  });
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    fake = new StocksFake();
    logs.length = 0;
    h.clock.set(t0);
    await h.db.execute(sql`DELETE FROM stock_listings`);
    await h.db.execute(sql`DELETE FROM stock_search_cache`);
    await h.db.execute(sql`DELETE FROM widget_source_usage`);
    await h.db.execute(sql`DELETE FROM audit_log WHERE action = 'stocks.quota_pause'`);
    await h.db.execute(sql`DELETE FROM flags WHERE key = 'widgets.stocks_paused_until'`);
  });

  it('search is served from the 7-day cache, then refetched', async () => {
    const s = make();
    const first = await s.search('  Apple ');
    expect(first.map((r) => r.id)).toContain('AAPL.US');
    await s.search('apple');
    expect(fake.calls.search).toBe(1);
    h.clock.set(new Date(t0.getTime() + 6 * 86400_000));
    await s.search('apple');
    expect(fake.calls.search).toBe(1);
    h.clock.set(new Date(t0.getTime() + 8 * 86400_000));
    await s.search('apple');
    expect(fake.calls.search).toBe(2);
  });

  it('never exceeds the daily budget: the 21st call is refused without reaching the source', async () => {
    const s = make(20);
    for (let i = 0; i < 20; i++) await s.search(`q${i}`);
    expect(await usage()).toBe(20);
    expect(await s.withinBudget()).toBe(false);
    await expect(s.search('q20')).rejects.toMatchObject({ code: 'source_paused' });
    expect(fake.calls.search).toBe(20);
    expect(await usage()).toBe(20);
  });

  it('ensureListings fetches an untracked id found in the search cache and stores a year', async () => {
    const s = make();
    await s.search('apple');
    await s.ensureListings(['AAPL.US']);
    const rows = (await h.db.execute(
      sql`SELECT count(*)::int AS n FROM stock_closes WHERE listing_id = 'AAPL.US'`,
    )) as unknown as { n: number }[];
    expect(rows[0]!.n).toBe(40);
    expect(fake.calls.history).toBe(1);
    // already tracked: no second fetch
    await s.ensureListings(['AAPL.US']);
    expect(fake.calls.history).toBe(1);
  });

  it('two concurrent adds of the same untracked id both resolve with one history call', async () => {
    const s = make();
    await s.search('apple');
    await expect(
      Promise.all([1, 2, 3, 4].map(() => s.ensureListings(['AAPL.US']))),
    ).resolves.toBeDefined();
    expect(fake.calls.history).toBe(1);
    const n = (await h.db.execute(
      sql`SELECT count(*)::int AS n FROM stock_listings WHERE id = 'AAPL.US'`,
    )) as unknown as { n: number }[];
    expect(n[0]!.n).toBe(1);
  });

  it('a loser of the insert race fails too when the winner fetch fails, and the row is gone', async () => {
    let entered!: () => void;
    const inHistory = new Promise<void>((r) => (entered = r));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    class Gated extends StocksFake {
      override async history(id: string): Promise<never> {
        this.calls.history++;
        entered();
        await gate;
        throw new ListingGone(id);
      }
    }
    const gated = new Gated();
    const s = make(20, gated);
    await s.search('vodafone');
    const a = s.ensureListings(['VOD.LSE']).catch((e: unknown) => e);
    await inHistory;
    const b = s.ensureListings(['VOD.LSE']).catch((e: unknown) => e);
    release();
    expect(await a).toMatchObject({ code: 'not_found' });
    expect(await b).toMatchObject({ code: 'source_unreachable', status: 502 });
    expect(gated.calls.history).toBe(1);
    const left = (await h.db.execute(
      sql`SELECT count(*)::int AS n FROM stock_listings WHERE id = 'VOD.LSE'`,
    )) as unknown as { n: number }[];
    expect(left[0]!.n).toBe(0);
  });

  it('takes over a row abandoned (no last_ok_at, attempt older than 2 minutes)', async () => {
    const s = make();
    await s.search('vodafone');
    const old = new Date(t0.getTime() - 3 * 60_000).toISOString();
    await h.db
      .execute(sql`INSERT INTO stock_listings (id, ticker, exchange, name, unit, last_attempt_at)
      VALUES ('VOD.LSE', 'VOD', 'LSE', 'Vodafone', 'GBX', ${old})`);
    await expect(s.ensureListings(['VOD.LSE'])).resolves.toBeUndefined();
    expect(fake.calls.history).toBe(1);
    const row = (await h.db.execute(
      sql`SELECT last_ok_at FROM stock_listings WHERE id = 'VOD.LSE'`,
    )) as unknown as { last_ok_at: Date | null }[];
    expect(row[0]!.last_ok_at).not.toBeNull();
  });

  it('a refresh stores exactly the source history', async () => {
    const s = make();
    await track('AAPL.US');
    expect(await s.refreshListing('AAPL.US')).toBe('ok');
    const rows = (await h.db.execute(
      sql`SELECT trade_date::text AS d, close_units AS c FROM stock_closes WHERE listing_id = 'AAPL.US' ORDER BY trade_date`,
    )) as unknown as { d: string; c: number }[];
    const from = new Date(t0.getTime() - 370 * 86400_000).toISOString().slice(0, 10);
    const expected = await new StocksFake().history('AAPL.US', from, t0.toISOString().slice(0, 10));
    expect(rows.map((r) => [r.d, Number(r.c)])).toEqual(
      [...expected].sort((a, b) => a[0].localeCompare(b[0])),
    );
    expect(rows.length).toBeGreaterThan(0);
  });

  it('refuses an id that was never searched, and refuses with not_found when history is gone', async () => {
    const s = make();
    await expect(s.ensureListings(['AAPL.US'])).rejects.toMatchObject({
      code: 'validation_failed',
    });
    await s.search('vodafone');
    fake.delist('VOD.LSE');
    await expect(s.ensureListings(['VOD.LSE'])).rejects.toMatchObject({ code: 'not_found' });
    const left = (await h.db.execute(
      sql`SELECT count(*)::int AS n FROM stock_listings`,
    )) as unknown as { n: number }[];
    expect(left[0]!.n).toBe(0);
  });

  it('enforces capacity floor(budget * 0.7) for new ids but still allows a tracked one', async () => {
    const s = make(10); // capacity 7
    await s.search('apple');
    for (let i = 0; i < 6; i++) await track(`T${i}.US`);
    await track('VOD.LSE', 'LSE');
    const err = (await s.ensureListings(['AAPL.US']).catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'limit_reached', status: 409 });
    expect(err.details).toMatchObject({ reason: 'stocks_capacity' });
    await expect(s.ensureListings(['VOD.LSE'])).resolves.toBeUndefined();
    expect(fake.calls.history).toBe(0);
  });

  it('a 402 or 429 pauses the source, audits stocks.quota_pause and stops calling', async () => {
    const s = make();
    await s.search('apple');
    fake.pauseSource(60_000);
    await expect(s.search('tesla')).rejects.toMatchObject({ code: 'source_paused' });
    expect(await pausedUntil(h.db, 'stocks', t0)).not.toBeNull();
    const audit = (await h.db.execute(
      sql`SELECT subject FROM audit_log WHERE action = 'stocks.quota_pause'`,
    )) as unknown as { subject: string }[];
    expect(audit).toHaveLength(1);
    fake.pauseSource(0);
    const before = fake.calls.search;
    await expect(s.search('tesla')).rejects.toMatchObject({ code: 'source_paused' });
    expect(fake.calls.search).toBe(before);
  });

  it('the pause lasts exactly retryAfterMs and the audit row carries the same until', async () => {
    const stub = {
      search: async () => {
        throw new SourcePaused(90_000);
      },
    } as unknown as StocksFake;
    await expect(make(20, stub).search('apple')).rejects.toMatchObject({ code: 'source_paused' });
    const until = new Date(t0.getTime() + 90_000);
    expect(await pausedUntil(h.db, 'stocks', t0)).toEqual(until);
    const rows = (await h.db.execute(
      sql`SELECT details FROM audit_log WHERE action = 'stocks.quota_pause'`,
    )) as unknown as { details: { until: string } }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.details.until).toBe(until.toISOString());
  });

  it('a source failure maps to source_unreachable', async () => {
    fake.failAll(true);
    await expect(make().search('apple')).rejects.toMatchObject({
      code: 'source_unreachable',
      status: 502,
    });
  });

  it('refreshListing upserts, marks gone and brings it back', async () => {
    const s = make();
    await track('AAPL.US');
    expect(await s.refreshListing('AAPL.US')).toBe('ok');
    const row = async () =>
      (
        (await h.db.execute(
          sql`SELECT last_ok_at, last_attempt_at, gone_at FROM stock_listings WHERE id = 'AAPL.US'`,
        )) as unknown as {
          last_ok_at: Date | null;
          last_attempt_at: Date | null;
          gone_at: Date | null;
        }[]
      )[0]!;
    expect((await row()).last_ok_at).not.toBeNull();
    fake.delist('AAPL.US');
    expect(await s.refreshListing('AAPL.US')).toBe('gone');
    expect((await row()).gone_at).not.toBeNull();
    expect(await make(20, new StocksFake()).refreshListing('AAPL.US')).toBe('ok');
    expect((await row()).gone_at).toBeNull();
  });

  it('dueListings: only referenced listings, after the refresh instant, once per instant', async () => {
    const s = make();
    const [u] = (await h.db.execute(
      sql`INSERT INTO users (email, default_currency, password_hash) VALUES ('stocks-due@test', 'GBP', 'x')
          ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id`,
    )) as unknown as { id: string }[];
    await h.db.execute(sql`DELETE FROM stock_list_entries WHERE user_id = ${u!.id}`);
    // Both attempted after their latest instant before t0 (US 2026-12-05T00:00Z, LSE 2026-12-04T19:30Z).
    await track('AAPL.US', 'US', '2026-12-05T00:30:00Z');
    await track('VOD.LSE', 'LSE', '2026-12-04T19:40:00Z');
    await track('ORPH.US', 'US'); // on nobody's list
    for (const [i, id] of ['AAPL.US', 'VOD.LSE'].entries()) {
      await h.db.execute(sql`INSERT INTO stock_list_entries (user_id, listing_id, position)
        VALUES (${u!.id}, ${id}, ${i})`);
    }
    // Saturday 10:00Z: neither exchange has a newer instant than its last attempt
    expect(await s.dueListings(t0)).toEqual([]);
    // Saturday 19:45Z: LSE instant (19:30Z) passed, last attempt yesterday -> due; US not yet
    expect(await s.dueListings(new Date('2026-12-05T19:45:00Z'))).toEqual(['VOD.LSE']);
    // attempted after the instant -> not due again (the hourly pass would have run here)
    await h.db.execute(
      sql`UPDATE stock_listings SET last_attempt_at = '2026-12-05T19:50:00Z' WHERE id = 'VOD.LSE'`,
    );
    expect(await s.dueListings(new Date('2026-12-05T21:00:00Z'))).toEqual([]);
    // Sunday 00:05Z (Saturday 19:05 in New York): US instant passed, last attempt before it -> due
    expect(await s.dueListings(new Date('2026-12-06T00:05:00Z'))).toEqual(['AAPL.US']);
    await h.db.execute(sql`DELETE FROM stock_list_entries WHERE user_id = ${u!.id}`);
  });
});

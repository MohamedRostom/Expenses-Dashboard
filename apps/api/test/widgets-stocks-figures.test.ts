import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { setGlobalFlag } from '@desk/db';
import { startHarness, type Harness } from './harness.js';
import { createStocksService } from '../src/services/stocks.js';
import { pauseWeatherUntil, pauseUntil } from '../src/services/source-usage.js';

// T015: stocks figures builder (spec 008 FR-010, FR-013, FR-014). Reads stock_listings and
// stock_closes only; GET /widgets never calls the source.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function j(res: Response): Promise<any> {
  return res.json();
}

const NOW = new Date('2026-12-05T10:00:00Z'); // the fixtures end 2026-12-03
const AAPL = 'AAPL.US';
const VOD = 'VOD.LSE';
const hoursAgo = (n: number) => new Date(NOW.getTime() - n * 3600_000).toISOString();

describe('stocks figures', () => {
  let h: Harness;
  const setListing = (id: string, set: ReturnType<typeof sql>) =>
    h.db.execute(sql`UPDATE stock_listings SET ${set} WHERE id = ${id}`);

  async function withWidget(email: string, listings: string[] = [AAPL, VOD]) {
    const u = await h.asUser(email);
    // What an add does: fetch and store the history (the searches in beforeEach made the ids known).
    await createStocksService({
      db: h.db,
      source: h.stocksFake,
      clock: h.clock,
      logger: { log: () => undefined } as never,
      dailyCalls: 20,
    }).ensureListings(listings);
    for (const [i, id] of listings.entries()) {
      await h.db.execute(sql`INSERT INTO stock_list_entries (user_id, listing_id, position)
        VALUES (${u.userId}, ${id}, ${i})`);
    }
    const res = await u.post('/widgets', { kind: 'stocks' });
    expect(res.status).toBe(201);
    return u;
  }
  async function stocksOf(u: Awaited<ReturnType<Harness['asUser']>>) {
    return (await j(await u.get('/widgets'))).widgets.find(
      (w: { kind: string }) => w.kind === 'stocks',
    );
  }

  beforeAll(async () => {
    h = await startHarness();
    await setGlobalFlag(h.db, 'widgets.stocks', true);
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    h.clock.set(NOW);
    await h.db.execute(sql`DELETE FROM widgets`);
    await h.db.execute(sql`DELETE FROM stock_list_entries`);
    await h.db.execute(sql`DELETE FROM stock_listings`);
    await h.db.execute(sql`DELETE FROM stock_search_cache`);
    await h.db.execute(sql`TRUNCATE widget_source_usage, widget_source_state`);
    await pauseUntil(h.db, 'stocks', new Date(0));
    await pauseWeatherUntil(h.db, new Date(0));
    h.stocksFake.failAll(false);
    const s = createStocksService({
      db: h.db,
      source: h.stocksFake,
      clock: h.clock,
      logger: { log: () => undefined } as never,
      dailyCalls: 20,
    });
    await s.search('apple');
    await s.search('vodafone');
  });

  it('a listing purged under the widget is left out, not an error', async () => {
    const u = await withWidget('sf-purged@example.com');
    await h.db.execute(sql`DELETE FROM stock_listings WHERE id = ${VOD}`);
    const res = await u.get('/widgets');
    expect(res.status).toBe(200);
    const w = (await j(res)).widgets.find((x: { kind: string }) => x.kind === 'stocks');
    expect(w.figures.listings.map((l: { id: string }) => l.id)).toEqual([AAPL]);
    await h.db.execute(sql`DELETE FROM stock_listings`);
    const none = (await j(await u.get('/widgets'))).widgets.find(
      (x: { kind: string }) => x.kind === 'stocks',
    );
    expect(none.figures.listings).toEqual([]);
  });

  it('a fresh listing is ok with its closes, newest date and fetch time', async () => {
    const u = await withWidget('sf-ready@example.com');
    const w = await stocksOf(u);
    expect(w.state).toBe('ready');
    expect(w.cause).toBeUndefined();
    expect(w.figures).toMatchObject({ attribution: 'EODHD' });
    const [apple, vod] = w.figures.listings;
    expect(apple).toMatchObject({
      id: AAPL,
      ticker: 'AAPL',
      exchange: 'US',
      unit: 'USD',
      status: 'ok',
      asOf: '2026-12-03',
      fetchedAt: NOW.toISOString(),
    });
    expect(apple.closes.length).toBeGreaterThan(1);
    expect(apple.closes[0][0] < apple.closes[apple.closes.length - 1][0]).toBe(true);
    expect(typeof apple.closes[0][1]).toBe('number');
    expect(vod.id).toBe(VOD);
    expect(w.asOf).toBe('2026-12-03');
  });

  it('follows the order of the person’s list', async () => {
    const w = await stocksOf(await withWidget('sf-order@example.com', [VOD, AAPL]));
    expect(w.figures.listings.map((l: { id: string }) => l.id)).toEqual([VOD, AAPL]);
  });

  it('carries at most two closes and no period, while the board keeps the full history', async () => {
    const u = await withWidget('sf-two@example.com');
    const w = await stocksOf(u);
    expect(w.figures).not.toHaveProperty('period');
    for (const l of w.figures.listings) expect(l.closes.length).toBeLessThanOrEqual(2);
    const apple = w.figures.listings[0];
    expect(apple.closes).toHaveLength(2);
    expect(apple.asOf).toBe(apple.closes[1][0]);
    const stored = (await h.db.execute(
      sql`SELECT trade_date::text AS d FROM stock_closes WHERE listing_id = ${AAPL} ORDER BY trade_date DESC`,
    )) as unknown as { rows?: { d: string }[] } & { d: string }[];
    const dates = (stored.rows ?? stored).map((r) => r.d);
    expect(dates.length).toBeGreaterThan(2);
    expect(apple.closes[0][0]).toBe(dates[1]);
    const board = await j(await u.get('/stocks/list'));
    const boardApple = board.listings.find((l: { id: string }) => l.id === AAPL);
    expect(boardApple.closes).toHaveLength(dates.length);
  });

  it('is empty with an empty list', async () => {
    const w = await stocksOf(await withWidget('sf-empty@example.com', []));
    expect(w.state).toBe('empty');
    expect(w.figures.listings).toEqual([]);
    expect(w.figures).not.toHaveProperty('period');
  });

  it('a listing is stale after 30 hours without a successful refresh, and so is the widget', async () => {
    const u = await withWidget('sf-stale@example.com');
    await setListing(AAPL, sql`last_ok_at = ${hoursAgo(31)}::timestamptz`);
    await setListing(VOD, sql`last_ok_at = ${hoursAgo(29)}::timestamptz`);
    const w = await stocksOf(u);
    expect(w.state).toBe('stale');
    expect(w.figures.listings.map((l: { status: string }) => l.status)).toEqual(['stale', 'ok']);
    expect(w.cause).toBeUndefined();
  });

  it('a gone listing keeps its last closes and is marked gone', async () => {
    const u = await withWidget('sf-gone@example.com');
    await setListing(VOD, sql`gone_at = ${hoursAgo(2)}::timestamptz`);
    const w = await stocksOf(u);
    const vod = w.figures.listings[1];
    expect(vod.status).toBe('gone');
    expect(vod.closes.length).toBeGreaterThan(0);
    expect(vod.asOf).toBe('2026-12-01');
  });

  it('the stocks pause gives source_limit_reached; the weather pause alone gives no cause', async () => {
    const u = await withWidget('sf-pause@example.com');
    await setListing(AAPL, sql`last_ok_at = ${hoursAgo(40)}::timestamptz`);
    await pauseWeatherUntil(h.db, new Date(NOW.getTime() + 3600_000));
    expect((await stocksOf(u)).cause).toBeUndefined();
    await pauseUntil(h.db, 'stocks', new Date(NOW.getTime() + 3600_000));
    const w = await stocksOf(u);
    expect(w.state).toBe('stale');
    expect(w.cause).toBe('source_limit_reached');
  });

  it('three eodhd failures in a row give source_unreachable; an open_meteo streak does not', async () => {
    const u = await withWidget('sf-streak@example.com');
    await setListing(AAPL, sql`last_ok_at = ${hoursAgo(40)}::timestamptz`);
    await h.db.execute(sql`INSERT INTO widget_source_state (source, consecutive_failures)
      VALUES ('open_meteo', 5) ON CONFLICT (source) DO UPDATE SET consecutive_failures = 5`);
    expect((await stocksOf(u)).cause).toBeUndefined();
    await h.db.execute(sql`INSERT INTO widget_source_state (source, consecutive_failures)
      VALUES ('eodhd', 3) ON CONFLICT (source) DO UPDATE SET consecutive_failures = 3`);
    expect((await stocksOf(u)).cause).toBe('source_unreachable');
  });

  it('fresh figures still carry the cause: an eodhd streak of 3 gives ready + source_unreachable', async () => {
    const u = await withWidget('sf-fresh-cause@example.com');
    await h.db.execute(sql`INSERT INTO widget_source_state (source, consecutive_failures)
      VALUES ('eodhd', 3) ON CONFLICT (source) DO UPDATE SET consecutive_failures = 3`);
    const w = await stocksOf(u);
    expect(w.state).toBe('ready');
    expect(w.cause).toBe('source_unreachable');
  });

  it('spent daily budget gives source_limit_reached even with fresh figures', async () => {
    const u = await withWidget('sf-budget@example.com');
    await h.db.execute(sql`TRUNCATE widget_source_usage`);
    await h.db.execute(sql`INSERT INTO widget_source_usage (day, source, calls, failures)
      VALUES (${NOW.toISOString().slice(0, 10)}, 'eodhd', 19, 0)`);
    expect((await stocksOf(u)).cause).toBeUndefined();
    await h.db.execute(sql`UPDATE widget_source_usage SET calls = 20 WHERE source = 'eodhd'`);
    const w = await stocksOf(u);
    expect(w.state).toBe('ready');
    expect(w.cause).toBe('source_limit_reached');
  });

  it('exactly 30 h since the last refresh is still ok; one minute more is stale', async () => {
    const u = await withWidget('sf-edge@example.com', [AAPL]);
    await setListing(AAPL, sql`last_ok_at = ${hoursAgo(30)}::timestamptz`);
    expect((await stocksOf(u)).figures.listings[0].status).toBe('ok');
    await setListing(
      AAPL,
      sql`last_ok_at = ${new Date(NOW.getTime() - 30 * 3600_000 - 60_000).toISOString()}::timestamptz`,
    );
    expect((await stocksOf(u)).figures.listings[0].status).toBe('stale');
  });

  it('is unavailable when the flag is off', async () => {
    const u = await withWidget('sf-flag@example.com');
    await setGlobalFlag(h.db, 'widgets.stocks', false);
    try {
      expect((await stocksOf(u)).state).toBe('unavailable');
    } finally {
      await setGlobalFlag(h.db, 'widgets.stocks', true);
    }
  });

  it('serving GET /widgets makes zero source calls', async () => {
    const u = await withWidget('sf-nocalls@example.com');
    await setListing(AAPL, sql`last_ok_at = ${hoursAgo(40)}::timestamptz`);
    const before = { ...h.stocksFake.calls };
    for (let i = 0; i < 3; i++) await u.get('/widgets');
    expect(h.stocksFake.calls).toEqual(before);
  });
});

describe('stocks figures without a source key', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness(undefined, { omitStocks: true });
    await setGlobalFlag(h.db, 'widgets.stocks', true);
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });

  it('a stocks widget that already exists shows unavailable', async () => {
    const u = await h.asUser('sf-nokey@example.com');
    await h.db.execute(sql`INSERT INTO widgets (user_id, kind, position, settings)
      VALUES (${u.userId}, 'stocks', 0, '{}'::jsonb)`);
    const w = (await j(await u.get('/widgets'))).widgets[0];
    expect(w.kind).toBe('stocks');
    expect(w.state).toBe('unavailable');
  });
});

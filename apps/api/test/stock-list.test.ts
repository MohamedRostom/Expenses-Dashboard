import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { setGlobalFlag, setUserFlag } from '@desk/db';
import { startHarness, type Harness } from './harness.js';
import { pauseUntil } from '../src/services/source-usage.js';

// T049: the per-person stock list (spec 008 Stocks tab).

type Body = {
  period?: string;
  cap?: number;
  attribution?: string;
  listings?: { id: string }[];
  error?: { code: string; details?: { cap?: number } };
};
const j = async (res: Response) => (await res.json()) as Body;
const ids = (b: Body) => b.listings!.map((l) => l.id);

const resetFake = async (h: Harness) => {
  h.clock.set(new Date('2026-12-05T10:00:00Z'));
  await h.db.execute(sql`DELETE FROM stock_list_entries`);
  await h.db.execute(sql`DELETE FROM stock_search_cache`);
  await h.db.execute(sql`TRUNCATE widget_source_usage, widget_source_state`);
  await pauseUntil(h.db, 'stocks', new Date(0));
  h.stocksFake.failAll(false);
  h.stocksFake.pauseSource(0);
  h.stocksFake.calls.search = 0;
  h.stocksFake.calls.history = 0;
};

/** Seeds listings and puts them on a person's list directly, with no source call. */
const seed = async (h: Harness, userId: string, listingIds: string[]) => {
  for (const [i, id] of listingIds.entries()) {
    await h.db.execute(
      sql`INSERT INTO stock_listings (id, ticker, exchange, name, unit) VALUES (${id}, 'X', 'US', 'X Inc', 'USD') ON CONFLICT DO NOTHING`,
    );
    await h.db.execute(
      sql`INSERT INTO stock_list_entries (user_id, listing_id, position) VALUES (${userId}, ${id}, ${i})`,
    );
  }
};

describe('the stock list routes', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness();
    await setGlobalFlag(h.db, 'widgets.stocks', false);
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });
  beforeEach(() => resetFake(h));

  const flagged = async (email: string) => {
    const u = await h.asUser(email);
    await setUserFlag(h.db, email, 'widgets.stocks', true);
    return u;
  };
  /** Searches once for each name so the add is allowed to track the listing. */
  const searched = async (u: Awaited<ReturnType<typeof flagged>>) => {
    await u.get('/stocks/search?q=apple');
    await u.get('/stocks/search?q=vodafone');
  };

  it('answers an empty board with the defaults and no source call', async () => {
    const u = await flagged('sl-empty@example.com');
    const res = await u.get('/stocks/list');
    expect(res.status).toBe(200);
    expect(await j(res)).toEqual({ period: '1M', cap: 15, attribution: 'EODHD', listings: [] });
    expect(h.stocksFake.calls).toEqual({ search: 0, history: 0 });
  });

  it('adds in request order and treats a repeated add as a no-op', async () => {
    const u = await flagged('sl-add@example.com');
    await searched(u);
    const res = await u.post('/stocks/list', { ids: ['AAPL.US', 'VOD.LSE'] });
    expect(res.status).toBe(200);
    expect(ids(await j(res))).toEqual(['AAPL.US', 'VOD.LSE']);
    const again = await u.post('/stocks/list', { ids: ['AAPL.US'] });
    expect(again.status).toBe(200);
    expect(ids(await j(again))).toEqual(['AAPL.US', 'VOD.LSE']);
    expect(ids(await j(await u.get('/stocks/list')))).toEqual(['AAPL.US', 'VOD.LSE']);
  });

  it('rejects an invalid id and an untracked id with 422', async () => {
    const u = await flagged('sl-422@example.com');
    const bad = await u.post('/stocks/list', { ids: ['aapl'] });
    expect(bad.status).toBe(422);
    expect((await j(bad)).error!.code).toBe('validation_failed');
    expect((await u.post('/stocks/list', { ids: [] })).status).toBe(422);
    expect((await u.post('/stocks/list', {})).status).toBe(422);
    expect((await u.post('/stocks/list', { ids: ['ZZZZ.US'] })).status).toBe(422);
  });

  it('removes only the caller row, 404 the second time', async () => {
    const u = await flagged('sl-del@example.com');
    await searched(u);
    await u.post('/stocks/list', { ids: ['AAPL.US'] });
    expect((await u.delete('/stocks/list/AAPL.US')).status).toBe(204);
    const second = await u.delete('/stocks/list/AAPL.US');
    expect(second.status).toBe(404);
    expect((await j(second)).error!.code).toBe('not_found');
    expect(ids(await j(await u.get('/stocks/list')))).toEqual([]);
  });

  it('sets the period, refusing an unknown one', async () => {
    const u = await flagged('sl-period@example.com');
    expect((await u.patch('/stocks/list', { period: '6M' })).status).toBe(204);
    expect((await j(await u.get('/stocks/list'))).period).toBe('6M');
    expect((await u.patch('/stocks/list', { period: '2Y' })).status).toBe(422);
  });

  it('keeps each person list and period to themselves', async () => {
    const a = await flagged('sl-iso-a@example.com');
    const b = await flagged('sl-iso-b@example.com');
    await searched(b);
    await b.post('/stocks/list', { ids: ['AAPL.US'] });
    expect(ids(await j(await a.get('/stocks/list')))).toEqual([]);
    expect((await a.delete('/stocks/list/AAPL.US')).status).toBe(404);
    expect(ids(await j(await b.get('/stocks/list')))).toEqual(['AAPL.US']);
    await a.patch('/stocks/list', { period: '1Y' });
    expect((await j(await b.get('/stocks/list'))).period).toBe('1M');
  });

  it('audits each write for the caller only, and a no-op add leaves no row (FR-020)', async () => {
    const u = await flagged('sl-audit@example.com');
    const other = await flagged('sl-audit-other@example.com');
    await searched(u);
    const rows = async (userId: string) =>
      (await h.db.execute(
        sql`SELECT action, subject, details FROM audit_log WHERE user_id = ${userId} AND action LIKE 'stocks.%' ORDER BY created_at`,
      )) as unknown as { action: string; subject: string; details: Record<string, unknown> }[];
    await u.post('/stocks/list', { ids: ['AAPL.US', 'VOD.LSE'] });
    await u.post('/stocks/list', { ids: ['AAPL.US'] });
    await u.delete('/stocks/list/AAPL.US');
    await u.delete('/stocks/list/AAPL.US');
    await u.patch('/stocks/list', { period: '6M' });
    const got = await rows(u.userId);
    expect(got.map((r) => r.action)).toEqual([
      'stocks.list.add',
      'stocks.list.remove',
      'stocks.period.set',
    ]);
    expect(got[0]!.details).toEqual({ ids: ['AAPL.US', 'VOD.LSE'] });
    expect(got[1]!.details).toEqual({ id: 'AAPL.US' });
    expect(got[2]!.details).toEqual({ period: '6M' });
    expect(await rows(other.userId)).toEqual([]);
  });

  it('answers 401 to every route without a session', async () => {
    for (const [method, path] of [
      ['GET', '/stocks/list'],
      ['POST', '/stocks/list'],
      ['DELETE', '/stocks/list/AAPL.US'],
      ['PATCH', '/stocks/list'],
    ] as const) {
      // A valid CSRF pair, so the request reaches the session check.
      const headers = { cookie: '__Host-desk_csrf=t', 'x-csrf-token': 't' };
      expect((await h.app.request(path, { method, headers })).status).toBe(401);
    }
  });

  it('answers 404 to a user without widgets.stocks', async () => {
    const u = await h.asUser('sl-noflag@example.com');
    expect((await u.get('/stocks/list')).status).toBe(404);
    expect((await u.post('/stocks/list', { ids: ['AAPL.US'] })).status).toBe(404);
    expect((await u.delete('/stocks/list/AAPL.US')).status).toBe(404);
    expect((await u.patch('/stocks/list', { period: '1W' })).status).toBe(404);
  });

  it('reads three entries 20 times with zero source calls', async () => {
    const u = await flagged('sl-reads@example.com');
    await seed(h, u.userId, ['A.US', 'B.US', 'C.US']);
    for (let i = 0; i < 20; i++) {
      expect(ids(await j(await u.get('/stocks/list')))).toEqual(['A.US', 'B.US', 'C.US']);
    }
    expect(h.stocksFake.calls).toEqual({ search: 0, history: 0 });
  });
});

describe('the stock list cap', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness(undefined, { stocksMaxListings: 2 });
    await setGlobalFlag(h.db, 'widgets.stocks', true);
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });
  beforeEach(() => resetFake(h));

  it('keeps a list above the cap, and answers list_full before any source call', async () => {
    const u = await h.asUser('sl-cap@example.com');
    await seed(h, u.userId, ['A.US', 'B.US', 'C.US']);
    const board = await j(await u.get('/stocks/list'));
    expect(ids(board)).toEqual(['A.US', 'B.US', 'C.US']);
    expect(board.cap).toBe(2);
    const res = await u.post('/stocks/list', { ids: ['AAPL.US'] });
    expect(res.status).toBe(409);
    const body = await j(res);
    expect(body.error!.code).toBe('list_full');
    expect(body.error!.details!.cap).toBe(2);
    expect(h.stocksFake.calls).toEqual({ search: 0, history: 0 });
  });

  it('at exactly the cap: a new id is list_full, an id already held is a 200', async () => {
    const u = await h.asUser('sl-atcap@example.com');
    await seed(h, u.userId, ['AAPL.US', 'VOD.LSE']);
    const full = await u.post('/stocks/list', { ids: ['MSFT.US'] });
    expect(full.status).toBe(409);
    expect((await j(full)).error!.code).toBe('list_full');
    const held = await u.post('/stocks/list', { ids: ['AAPL.US'] });
    expect(held.status).toBe(200);
    expect(ids(await j(held))).toEqual(['AAPL.US', 'VOD.LSE']);
  });
});

describe('the stock list without a source key', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness(undefined, { omitStocks: true });
    await setGlobalFlag(h.db, 'widgets.stocks', true);
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });

  it('answers 503 feature_unavailable on all four routes', async () => {
    const u = await h.asUser('sl-nokey@example.com');
    const all = [
      await u.get('/stocks/list'),
      await u.post('/stocks/list', { ids: ['AAPL.US'] }),
      await u.delete('/stocks/list/AAPL.US'),
      await u.patch('/stocks/list', { period: '1W' }),
    ];
    for (const res of all) {
      expect(res.status).toBe(503);
      expect((await j(res)).error!.code).toBe('feature_unavailable');
    }
  });
});

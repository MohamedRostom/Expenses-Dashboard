import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { setGlobalFlag } from '@desk/db';
import { startHarness, type Harness } from './harness.js';
import { createStocksService } from '../src/services/stocks.js';

// T014: widgets service for the stocks kind (spec 008 FR-001, 002, 015, 016, 017, 020).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function j(res: Response): Promise<any> {
  return res.json();
}

const AAPL = 'AAPL.US';
const VOD = 'VOD.LSE';

describe('stocks widgets', () => {
  let h: Harness;
  /** Runs the searches a user would, so the shared cache knows these ids (ensureListings needs it). */
  async function searched() {
    const s = createStocksService({
      db: h.db,
      source: h.stocksFake,
      clock: h.clock,
      logger: { log: () => undefined } as never,
      dailyCalls: 20,
    });
    await s.search('apple');
    await s.search('vodafone');
  }
  const audit = async (action: string, subject: string) =>
    (await h.db.execute(
      sql`SELECT subject, details FROM audit_log WHERE action = ${action} AND subject = ${subject} ORDER BY id`,
    )) as unknown as { subject: string; details: Record<string, unknown> | null }[];

  beforeAll(async () => {
    h = await startHarness();
    await setGlobalFlag(h.db, 'widgets.stocks', true);
    await setGlobalFlag(h.db, 'widgets.currency', true);
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    h.clock.set(new Date('2026-12-05T10:00:00Z')); // the fixtures end 2026-12-03
    await h.db.execute(sql`DELETE FROM widgets`);
    await h.db.execute(sql`DELETE FROM stock_listings`);
    await h.db.execute(sql`DELETE FROM stock_search_cache`);
    await h.db.execute(sql`TRUNCATE widget_source_usage`);
    h.stocksFake.failAll(false);
    await searched();
  });

  it('lists the kind in /widgets/types when a source is configured', async () => {
    const u = await h.asUser('ws-types@example.com');
    const { types } = await j(await u.get('/widgets/types'));
    expect(types.find((t: { kind: string }) => t.kind === 'stocks')).toMatchObject({
      name: 'Stocks',
      enabled: true,
    });
  });

  it('creates a widget with the 1M default, tracks the listing and audits the add', async () => {
    const u = await h.asUser('ws-create@example.com');
    const res = await u.post('/widgets', { kind: 'stocks', settings: { listings: [AAPL] } });
    expect(res.status).toBe(201);
    const { widget } = await j(res);
    expect(widget.settings).toEqual({ listings: [AAPL], period: '1M' });
    const tracked = (await h.db.execute(
      sql`SELECT count(*)::int AS n FROM stock_closes WHERE listing_id = ${AAPL}`,
    )) as unknown as { n: number }[];
    expect(tracked[0]!.n).toBeGreaterThan(0);
    expect((await audit('widget.add', widget.id))[0]!.details).toMatchObject({ kind: 'stocks' });
  });

  it('creates an empty widget when no settings are sent', async () => {
    const u = await h.asUser('ws-empty@example.com');
    const res = await u.post('/widgets', { kind: 'stocks' });
    expect(res.status).toBe(201);
    expect((await j(res)).widget.settings).toEqual({ listings: [], period: '1M' });
  });

  it('refuses a listing that was never searched, with 422 and no widget', async () => {
    const u = await h.asUser('ws-unsearched@example.com');
    const res = await u.post('/widgets', { kind: 'stocks', settings: { listings: ['ZZZZ.US'] } });
    expect(res.status).toBe(422);
    expect((await j(await u.get('/widgets'))).widgets).toEqual([]);
  });

  it('refuses a listing whose history cannot be fetched and leaves no widget (FR-015)', async () => {
    const u = await h.asUser('ws-gone@example.com');
    h.stocksFake.failAll(true);
    const res = await u.post('/widgets', { kind: 'stocks', settings: { listings: [AAPL] } });
    expect(res.status).toBe(502);
    expect((await j(await u.get('/widgets'))).widgets).toEqual([]);
  });

  it('refuses an untracked listing at capacity with stocks_capacity (FR-016)', async () => {
    await h.db.execute(sql`INSERT INTO stock_listings (id, ticker, exchange, name, unit, last_ok_at)
      SELECT 'T' || g || '.US', 'T' || g, 'US', 'T', 'USD', now() FROM generate_series(1, 14) g`);
    const u = await h.asUser('ws-capacity@example.com');
    const res = await u.post('/widgets', { kind: 'stocks', settings: { listings: [AAPL] } });
    expect(res.status).toBe(409);
    expect((await j(res)).error.details).toMatchObject({ reason: 'stocks_capacity' });
  });

  it('patch that adds an id tracks it; patch audits the changed keys', async () => {
    const u = await h.asUser('ws-patch@example.com');
    const { widget } = await j(
      await u.post('/widgets', { kind: 'stocks', settings: { listings: [AAPL] } }),
    );
    const res = await u.patch(`/widgets/${widget.id}`, {
      settings: { listings: [AAPL, VOD], period: '6M' },
    });
    expect(res.status).toBe(200);
    const known = (await h.db.execute(
      sql`SELECT count(*)::int AS n FROM stock_listings WHERE id = ${VOD}`,
    )) as unknown as { n: number }[];
    expect(known[0]!.n).toBe(1);
    const [row] = await audit('widget.updated', widget.id);
    expect(row!.details).toEqual({ keys: ['listings', 'period'] });
  });

  it('patch audits changed keys for other kinds too, and nothing when nothing changed', async () => {
    const u = await h.asUser('ws-patch-cur@example.com');
    const { widget } = await j(
      await u.post('/widgets', { kind: 'currency', settings: { currencies: ['USD'] } }),
    );
    await u.patch(`/widgets/${widget.id}`, { settings: { currencies: ['USD', 'EUR'] } });
    await u.patch(`/widgets/${widget.id}`, { settings: { currencies: ['USD', 'EUR'] } });
    const rows = await audit('widget.updated', widget.id);
    expect(rows.map((r) => r.details)).toEqual([{ keys: ['currencies'] }]);
  });

  it('rejects a duplicate id within one widget with 422', async () => {
    const u = await h.asUser('ws-dupid@example.com');
    const res = await u.post('/widgets', { kind: 'stocks', settings: { listings: [AAPL, AAPL] } });
    expect(res.status).toBe(422);
  });

  it('duplicate copies listings and period', async () => {
    const u = await h.asUser('ws-dup@example.com');
    const { widget } = await j(
      await u.post('/widgets', {
        kind: 'stocks',
        settings: { listings: [AAPL, VOD], period: '1Y' },
      }),
    );
    const res = await u.post('/widgets', { kind: 'stocks', duplicateOf: widget.id });
    expect(res.status).toBe(201);
    expect((await j(res)).widget.settings).toEqual({ listings: [AAPL, VOD], period: '1Y' });
  });

  it('holds eight widgets and refuses the ninth', async () => {
    const u = await h.asUser('ws-cap8@example.com');
    for (let i = 0; i < 8; i++) {
      expect((await u.post('/widgets', { kind: 'stocks' })).status).toBe(201);
    }
    const res = await u.post('/widgets', { kind: 'stocks' });
    expect(res.status).toBe(409);
    expect((await j(res)).error.code).toBe('limit_reached');
  });

  it('ownership: user B never sees, patches, removes or duplicates user A’s stocks widget', async () => {
    const a = await h.asUser('ws-own-a@example.com');
    const b = await h.asUser('ws-own-b@example.com');
    const { widget } = await j(
      await a.post('/widgets', { kind: 'stocks', settings: { listings: [AAPL] } }),
    );
    expect((await j(await b.get('/widgets'))).widgets).toEqual([]);
    expect((await b.patch(`/widgets/${widget.id}`, { settings: { listings: [] } })).status).toBe(
      404,
    );
    expect((await b.delete(`/widgets/${widget.id}`)).status).toBe(404);
    expect((await b.post('/widgets', { kind: 'stocks', duplicateOf: widget.id })).status).toBe(404);
    expect((await j(await a.get('/widgets'))).widgets[0].settings.listings).toEqual([AAPL]);
  });

  it('a foreign duplicateOf is 404 before any source call', async () => {
    const a = await h.asUser('ws-fdup-a@example.com');
    const b = await h.asUser('ws-fdup-b@example.com');
    const { widget } = await j(await a.post('/widgets', { kind: 'stocks' }));
    const before = { ...h.stocksFake.calls };
    const res = await b.post('/widgets', {
      kind: 'stocks',
      duplicateOf: widget.id,
      settings: { listings: [VOD] },
    });
    expect(res.status).toBe(404);
    expect(h.stocksFake.calls).toEqual(before);
    const n = (await h.db.execute(
      sql`SELECT count(*)::int AS n FROM stock_listings`,
    )) as unknown as { n: number }[];
    expect(n[0]!.n).toBe(0);
  });

  it('the ninth stocks widget is refused with no source call', async () => {
    const u = await h.asUser('ws-cap9call@example.com');
    for (let i = 0; i < 8; i++) await u.post('/widgets', { kind: 'stocks' });
    const before = { ...h.stocksFake.calls };
    const res = await u.post('/widgets', { kind: 'stocks', settings: { listings: [AAPL] } });
    expect(res.status).toBe(409);
    expect(h.stocksFake.calls).toEqual(before);
  });

  it('duplicating at eight widgets is refused with limit_reached', async () => {
    const u = await h.asUser('ws-cap9dup@example.com');
    const { widget } = await j(await u.post('/widgets', { kind: 'stocks' }));
    for (let i = 0; i < 7; i++) await u.post('/widgets', { kind: 'stocks' });
    const res = await u.post('/widgets', { kind: 'stocks', duplicateOf: widget.id });
    expect(res.status).toBe(409);
    expect((await j(res)).error.code).toBe('limit_reached');
  });

  it('a foreign patch that adds a listing is 404 with no source call', async () => {
    const a = await h.asUser('ws-fpatch-a@example.com');
    const b = await h.asUser('ws-fpatch-b@example.com');
    const { widget } = await j(await a.post('/widgets', { kind: 'stocks' }));
    const before = { ...h.stocksFake.calls };
    const res = await b.patch(`/widgets/${widget.id}`, { settings: { listings: [VOD] } });
    expect(res.status).toBe(404);
    expect(h.stocksFake.calls).toEqual(before);
  });

  it('export lists settings only, never prices', async () => {
    const u = await h.asUser('ws-export@example.com');
    await u.post('/widgets', { kind: 'stocks', settings: { listings: [AAPL], period: '1W' } });
    const doc = await j(await u.get('/me/export'));
    expect(doc.widgets).toEqual([
      { kind: 'stocks', position: 0, settings: { listings: [AAPL], period: '1W' } },
    ]);
  });
});

describe('stocks widgets without a source key (FR-017)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness(undefined, { omitStocks: true });
    await setGlobalFlag(h.db, 'widgets.stocks', true);
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });

  it('is absent from the add list and refused on create', async () => {
    const u = await h.asUser('ws-nokey@example.com');
    const { types } = await j(await u.get('/widgets/types'));
    expect(types.find((t: { kind: string }) => t.kind === 'stocks')).toBeUndefined();
    expect((await u.post('/widgets', { kind: 'stocks' })).status).toBe(404);
  });

  it('refuses a patch that adds listings to an existing stocks widget', async () => {
    const u = await h.asUser('ws-nokey-patch@example.com');
    const [w] = (await h.db.execute(sql`INSERT INTO widgets (user_id, kind, position, settings)
      VALUES (${u.userId}, 'stocks', 0, '{"listings":[],"period":"1M"}'::jsonb) RETURNING id`)) as unknown as {
      id: string;
    }[];
    const res = await u.patch(`/widgets/${w!.id}`, { settings: { listings: ['AAPL.US'] } });
    expect(res.status).toBe(404);
    const row = (await h.db.execute(
      sql`SELECT settings FROM widgets WHERE id = ${w!.id}`,
    )) as unknown as { settings: { listings: string[] } }[];
    expect(row[0]!.settings.listings).toEqual([]);
  });
});

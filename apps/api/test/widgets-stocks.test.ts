import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { setGlobalFlag } from '@desk/db';
import { startHarness, type Harness } from './harness.js';
import { createStocksService } from '../src/services/stocks.js';

// T014/T050: widgets service for the stocks kind (spec 008). The list lives in
// stock_list_entries; the widget carries no settings and a person has one per kind but weather.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function j(res: Response): Promise<any> {
  return res.json();
}

const AAPL = 'AAPL.US';
const LONDON = {
  name: 'London',
  admin1: 'England',
  country: 'United Kingdom',
  lat: 51.5072,
  lon: -0.1276,
  timeZone: 'Europe/London',
};

describe('stocks widgets', () => {
  let h: Harness;
  /** Runs the searches a user would, so the shared cache knows these ids. */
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
    await setGlobalFlag(h.db, 'widgets.spend_pace', true);
    await setGlobalFlag(h.db, 'widgets.weather', true);
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    h.clock.set(new Date('2026-12-05T10:00:00Z')); // the fixtures end 2026-12-03
    await h.db.execute(sql`DELETE FROM widgets`);
    await h.db.execute(sql`DELETE FROM stock_list_entries`);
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
      description: 'Last close and daily change for the companies on your Stocks tab.',
      enabled: true,
    });
  });

  it('creates a widget with empty settings and zero source calls, and audits the add', async () => {
    const u = await h.asUser('ws-create@example.com');
    const before = { ...h.stocksFake.calls };
    const res = await u.post('/widgets', { kind: 'stocks' });
    expect(res.status).toBe(201);
    const { widget } = await j(res);
    expect(widget.settings).toEqual({});
    expect(h.stocksFake.calls).toEqual(before);
    expect((await audit('widget.add', widget.id))[0]!.details).toMatchObject({ kind: 'stocks' });
  });

  it('refuses stocks settings with 422 and leaves no widget', async () => {
    const u = await h.asUser('ws-listings@example.com');
    const res = await u.post('/widgets', { kind: 'stocks', settings: { listings: [AAPL] } });
    expect(res.status).toBe(422);
    expect((await j(await u.get('/widgets'))).widgets).toEqual([]);
  });

  it('patch audits changed keys for other kinds, and nothing when nothing changed', async () => {
    const u = await h.asUser('ws-patch-cur@example.com');
    const { widget } = await j(
      await u.post('/widgets', { kind: 'currency', settings: { currencies: ['USD'] } }),
    );
    await u.patch(`/widgets/${widget.id}`, { settings: { currencies: ['USD', 'EUR'] } });
    await u.patch(`/widgets/${widget.id}`, { settings: { currencies: ['USD', 'EUR'] } });
    const rows = await audit('widget.updated', widget.id);
    expect(rows.map((r) => r.details)).toEqual([{ keys: ['currencies'] }]);
  });

  it('a second widget of any kind but weather answers 409 kind_taken', async () => {
    const u = await h.asUser('ws-taken@example.com');
    expect((await u.post('/widgets', { kind: 'stocks' })).status).toBe(201);
    const again = await u.post('/widgets', { kind: 'stocks' });
    expect(again.status).toBe(409);
    expect((await j(again)).error.code).toBe('kind_taken');
    expect((await u.post('/widgets', { kind: 'spend_pace' })).status).toBe(201);
    const sp = await u.post('/widgets', { kind: 'spend_pace' });
    expect(sp.status).toBe(409);
    expect((await j(sp)).error.code).toBe('kind_taken');
    expect((await u.post('/widgets', { kind: 'weather', place: LONDON })).status).toBe(201);
    expect((await u.post('/widgets', { kind: 'weather', place: LONDON })).status).toBe(201);
  });

  it('duplicateOf a spend_pace widget answers kind_taken; duplicateOf a weather widget succeeds', async () => {
    const u = await h.asUser('ws-dupkind@example.com');
    const sp = (await j(await u.post('/widgets', { kind: 'spend_pace' }))).widget;
    const dup = await u.post('/widgets', { kind: 'spend_pace', duplicateOf: sp.id });
    expect(dup.status).toBe(409);
    expect((await j(dup)).error.code).toBe('kind_taken');
    const wx = (await j(await u.post('/widgets', { kind: 'weather', place: LONDON }))).widget;
    expect((await u.post('/widgets', { kind: 'weather', duplicateOf: wx.id })).status).toBe(201);
  });

  it('a kind mismatch on duplicateOf answers 422 before kind_taken', async () => {
    const u = await h.asUser('ws-mismatch@example.com');
    await u.post('/widgets', { kind: 'stocks' });
    const sp = (await j(await u.post('/widgets', { kind: 'spend_pace' }))).widget;
    expect((await u.post('/widgets', { kind: 'stocks', duplicateOf: sp.id })).status).toBe(422);
  });

  it('existing duplicates inserted directly still list and patch', async () => {
    const u = await h.asUser('ws-legacy@example.com');
    for (const i of [0, 1]) {
      await h.db.execute(sql`INSERT INTO widgets (user_id, kind, position, settings)
        VALUES (${u.userId}, 'stocks', ${i}, '{}'::jsonb)`);
    }
    const { widgets } = await j(await u.get('/widgets'));
    expect(widgets).toHaveLength(2);
    expect((await u.patch(`/widgets/${widgets[0].id}`, { settings: {} })).status).toBe(200);
  });

  it('stars eight widgets, keeps the ninth off Month and refuses the fifty-first', async () => {
    const u = await h.asUser('ws-cap8@example.com');
    for (let i = 0; i < 8; i++) {
      expect((await u.post('/widgets', { kind: 'weather', place: LONDON })).status).toBe(201);
    }
    const ninth = await u.post('/widgets', { kind: 'weather', place: LONDON });
    expect(ninth.status).toBe(201);
    expect((await j(ninth)).widget.starred).toBe(false);
    await h.db.execute(sql`INSERT INTO widgets (user_id, kind, position, settings)
      SELECT ${u.userId}, 'weather', g, '{}'::jsonb FROM generate_series(9, 49) g`);
    const res = await u.post('/widgets', { kind: 'weather', place: LONDON });
    expect(res.status).toBe(409);
    expect((await j(res)).error.code).toBe('limit_reached');
  });

  it('ownership: user B never sees, patches, removes or duplicates user A’s stocks widget', async () => {
    const a = await h.asUser('ws-own-a@example.com');
    const b = await h.asUser('ws-own-b@example.com');
    const { widget } = await j(await a.post('/widgets', { kind: 'stocks' }));
    expect((await j(await b.get('/widgets'))).widgets).toEqual([]);
    expect((await b.patch(`/widgets/${widget.id}`, { settings: {} })).status).toBe(404);
    expect((await b.delete(`/widgets/${widget.id}`)).status).toBe(404);
    expect((await b.post('/widgets', { kind: 'stocks', duplicateOf: widget.id })).status).toBe(404);
  });

  it('a foreign duplicateOf is 404 before kind_taken, with no source call', async () => {
    const a = await h.asUser('ws-fdup-a@example.com');
    const b = await h.asUser('ws-fdup-b@example.com');
    const { widget } = await j(await a.post('/widgets', { kind: 'stocks' }));
    await b.post('/widgets', { kind: 'stocks' }); // B already holds the kind
    const before = { ...h.stocksFake.calls };
    const res = await b.post('/widgets', { kind: 'stocks', duplicateOf: widget.id });
    expect(res.status).toBe(404);
    expect(h.stocksFake.calls).toEqual(before);
  });

  it('export lists widget settings only, never prices', async () => {
    const u = await h.asUser('ws-export@example.com');
    await u.post('/widgets', { kind: 'stocks' });
    const doc = await j(await u.get('/me/export'));
    expect(doc.widgets).toEqual([{ kind: 'stocks', position: 0, monthPosition: 0, settings: {} }]);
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
});

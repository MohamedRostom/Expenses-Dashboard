import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { setGlobalFlag, setUserFlag } from '@desk/db';
import { startHarness, type Harness } from './harness.js';
import { pauseUntil } from '../src/services/source-usage.js';

// T016: GET /stocks/search (spec 008 FR-003, FR-017).

type Body = { results?: { id: string }[]; error?: { code: string } };
const j = async (res: Response) => (await res.json()) as Body;

describe('GET /stocks/search', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness();
    await setGlobalFlag(h.db, 'widgets.stocks', false);
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });
  const flagged = async (email: string) => {
    const u = await h.asUser(email);
    await setUserFlag(h.db, email, 'widgets.stocks', true);
    return u;
  };
  beforeEach(async () => {
    h.clock.set(new Date('2026-12-05T10:00:00Z'));
    await h.db.execute(sql`DELETE FROM stock_search_cache`);
    await h.db.execute(sql`TRUNCATE widget_source_usage, widget_source_state`);
    await pauseUntil(h.db, 'stocks', new Date(0));
    h.stocksFake.failAll(false);
    h.stocksFake.pauseSource(0);
    h.stocksFake.calls.search = 0;
  });

  // /stocks is the web page: node.ts serves the SPA for any path the API leaves unclaimed, so the
  // flag or auth middleware answering it turned a reload into JSON. Unclaimed means a plain 404.
  it('leaves the /stocks page to the SPA fallback, whatever the flag or session', async () => {
    const html = { headers: { accept: 'text/html' } };
    expect((await h.app.request('/stocks', html)).status).toBe(404);
    const off = await h.asUser('st-page-off@example.com');
    expect((await off.get('/stocks')).status).toBe(404);
    const on = await flagged('st-page-on@example.com');
    expect((await on.get('/stocks')).status).toBe(404);
  });

  it('keeps /stocks/list behind the flag: 404 with it off', async () => {
    const u = await h.asUser('st-list-off@example.com');
    const res = await u.get('/stocks/list');
    expect(res.status).toBe(404);
    expect((await j(res)).error!.code).toBe('not_found');
  });

  it('requires a session', async () => {
    expect((await h.app.request('/stocks/search?q=apple')).status).toBe(401);
  });

  it('answers 404 to a user without widgets.stocks and never reaches the source', async () => {
    const u = await h.asUser('st-noflag@example.com');
    const res = await u.get('/stocks/search?q=apple');
    expect(res.status).toBe(404);
    expect((await j(res)).error!.code).toBe('not_found');
    expect(h.stocksFake.calls.search).toBe(0);
  });

  it('returns matching listings', async () => {
    const u = await flagged('st-ok@example.com');
    const res = await u.get('/stocks/search?q=apple');
    expect(res.status).toBe(200);
    const { results } = await j(res);
    expect(results!.map((r) => r.id)).toContain('AAPL.US');
    expect(results!.length).toBeLessThanOrEqual(15);
  });

  it.each([
    ['missing', ''],
    ['empty', '?q='],
    ['blank', '?q=%20%20'],
    ['too long', `?q=${'a'.repeat(41)}`],
  ])('rejects a %s query with 422', async (_name, qs) => {
    const u = await flagged('st-422@example.com');
    const res = await u.get(`/stocks/search${qs}`);
    expect(res.status).toBe(422);
    expect((await j(res)).error!.code).toBe('validation_failed');
  });

  it('accepts a 40-character query', async () => {
    const u = await flagged('st-40@example.com');
    expect((await u.get(`/stocks/search?q=${'a'.repeat(40)}`)).status).toBe(200);
  });

  it('answers 429 rate_limited on the eleventh search in a minute, per user', async () => {
    const a = await flagged('st-rl-a@example.com');
    const b = await flagged('st-rl-b@example.com');
    for (let i = 0; i < 10; i++) expect((await a.get('/stocks/search?q=apple')).status).toBe(200);
    const res = await a.get('/stocks/search?q=apple');
    expect(res.status).toBe(429);
    expect((await j(res)).error!.code).toBe('rate_limited');
    expect((await b.get('/stocks/search?q=apple')).status).toBe(200);
  });

  it('serves a repeated query from the shared cache with one source call', async () => {
    const u = await flagged('st-cache@example.com');
    await u.get('/stocks/search?q=vodafone');
    await u.get('/stocks/search?q=VODAFONE');
    expect(h.stocksFake.calls.search).toBe(1);
  });

  it('maps a paused source to 503 source_paused', async () => {
    const u = await flagged('st-paused@example.com');
    h.stocksFake.pauseSource(60_000);
    const res = await u.get('/stocks/search?q=apple');
    expect(res.status).toBe(503);
    expect((await j(res)).error!.code).toBe('source_paused');
  });

  it('maps a failing source to 502 source_unreachable', async () => {
    const u = await flagged('st-down@example.com');
    h.stocksFake.failAll(true);
    const res = await u.get('/stocks/search?q=apple');
    expect(res.status).toBe(502);
    expect((await j(res)).error!.code).toBe('source_unreachable');
  });
});

describe('GET /stocks/search without a source key', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness(undefined, { omitStocks: true });
    await setGlobalFlag(h.db, 'widgets.stocks', true);
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });

  it('answers 503 feature_unavailable to a signed-in user and 401 to everyone else', async () => {
    const u = await h.asUser('st-nokey@example.com');
    const res = await u.get('/stocks/search?q=apple');
    expect(res.status).toBe(503);
    expect((await j(res)).error!.code).toBe('feature_unavailable');
    expect((await h.app.request('/stocks/search?q=apple')).status).toBe(401);
  });
});

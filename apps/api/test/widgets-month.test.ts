import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { auditLog, setGlobalFlag } from '@desk/db';
import { startHarness, type Harness } from './harness.js';

// Widgets on Month and Today: page, star and Month limit.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function j(res: Response): Promise<any> {
  return res.json();
}

const LONDON = {
  name: 'London',
  admin1: 'England',
  country: 'United Kingdom',
  lat: 51.5072,
  lon: -0.1276,
  timeZone: 'Europe/London',
};
const PARIS = {
  name: 'Paris',
  admin1: 'Île-de-France',
  country: 'France',
  lat: 48.8566,
  lon: 2.3522,
  timeZone: 'Europe/Paris',
};
const FULL = 'Month is full (8 of 8). Unstar one first.';

describe('widgets on Month and Today', () => {
  let h: Harness;
  type U = Awaited<ReturnType<Harness['asUser']>>;

  beforeAll(async () => {
    h = await startHarness();
    for (const k of ['weather', 'spend_pace', 'fixed_costs']) {
      await setGlobalFlag(h.db, `widgets.${k}`, true);
    }
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  /** Direct insert after the user's last widget, starred (last on Month) or not. */
  async function insert(u: U, starred: boolean, kind = 'weather') {
    const [row] = (await h.db.execute(sql`
      INSERT INTO widgets (user_id, kind, position, month_position, settings)
      SELECT ${u.userId}, ${kind}, coalesce(max(position) + 1, 0),
        CASE WHEN ${starred}::boolean THEN coalesce(max(month_position) + 1, 0) END, '{}'::jsonb
      FROM widgets WHERE user_id = ${u.userId} RETURNING id`)) as unknown as { id: string }[];
    return row!.id;
  }
  async function seed(u: U, n: number, starred: boolean) {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) ids.push(await insert(u, starred));
    return ids;
  }
  const page = async (u: U, p: 'month' | 'today') => j(await u.get(`/widgets?page=${p}`));
  const ids = async (u: U, p: 'month' | 'today'): Promise<string[]> =>
    (await page(u, p)).widgets.map((w: { id: string }) => w.id);
  const code = async (res: Response) => [res.status, (await j(res)).error.code];
  /** Opens the pool's connections; on a cold pool "concurrent" requests run one after the other. */
  const warmPool = () =>
    Promise.all(Array.from({ length: 10 }, () => h.db.execute(sql`select pg_sleep(0.1)`)));

  it('month returns only starred widgets, in Month order', async () => {
    const u = await h.asUser('m-order@example.com');
    const [a, , c] = [await insert(u, true), await insert(u, false), await insert(u, true)];
    expect((await u.put('/widgets/order', { page: 'month', ids: [c, a] })).status).toBe(200);
    const body = await page(u, 'month');
    expect(body.widgets.map((w: { id: string }) => w.id)).toEqual([c, a]);
    expect(body.widgets.map((w: { starred: boolean }) => w.starred)).toEqual([true, true]);
    expect(body.widgets[0]).not.toHaveProperty('monthPosition');
    expect(body.limit).toBe(8);
  });

  it('today returns every widget with starred set', async () => {
    const u = await h.asUser('m-today@example.com');
    const a = await insert(u, true);
    const b = await insert(u, false);
    const body = await page(u, 'today');
    expect(body.widgets.map((w: { id: string }) => w.id)).toEqual([a, b]);
    expect(body.widgets.map((w: { starred: boolean }) => w.starred)).toEqual([true, false]);
    expect(body.limit).toBe(50);
    expect(body).not.toHaveProperty('hidden');
  });

  it('no page means today', async () => {
    const u = await h.asUser('m-default@example.com');
    await insert(u, false, 'spend_pace');
    const strip = (b: { widgets: object[] }) => ({
      ...b,
      widgets: b.widgets.map((w) => ({ ...w, asOf: '' })),
    });
    expect(strip(await j(await u.get('/widgets')))).toEqual(strip(await page(u, 'today')));
  });

  it('fresh=1 is ignored: the web app adds it to skip its offline copy', async () => {
    const u = await h.asUser('m-fresh@example.com');
    await insert(u, true, 'spend_pace');
    await insert(u, false, 'fixed_costs');
    const strip = (b: { widgets: object[] }) => ({
      ...b,
      widgets: b.widgets.map((w) => ({ ...w, asOf: '' })),
    });
    const res = await u.get('/widgets?page=month&fresh=1');
    expect(res.status).toBe(200);
    expect(strip(await j(res))).toEqual(strip(await page(u, 'month')));
  });

  it('an unknown page is 422', async () => {
    const u = await h.asUser('m-badpage@example.com');
    expect(await code(await u.get('/widgets?page=year'))).toEqual([422, 'validation_failed']);
  });

  it('month lists unstarred widgets as hidden, without figures', async () => {
    const u = await h.asUser('m-hidden@example.com');
    await u.post('/widgets', { kind: 'weather', place: LONDON });
    const { widget } = await j(
      await u.post('/widgets', { kind: 'weather', place: PARIS, starred: false }),
    );
    const bare = await insert(u, false, 'spend_pace');
    expect((await page(u, 'month')).hidden).toEqual([
      { id: widget.id, kind: 'weather', place: 'Paris' },
      { id: bare, kind: 'spend_pace' },
    ]);
  });

  it('month works out no figures for unstarred widgets', async () => {
    const measure = async (email: string, extra: string[]) => {
      const u = await h.asUser(email);
      await insert(u, true);
      for (const kind of extra) await insert(u, false, kind);
      const before = h.queries();
      expect((await u.get('/widgets?page=month')).status).toBe(200);
      return h.queries() - before;
    };
    const none = await measure('m-figs-none@example.com', []);
    const some = await measure('m-figs-some@example.com', ['spend_pace', 'fixed_costs']);
    expect(some).toBe(none);
  });

  it('POST starred:false adds to Today only', async () => {
    const u = await h.asUser('m-post-unstarred@example.com');
    const res = await u.post('/widgets', { kind: 'weather', place: LONDON, starred: false });
    expect(res.status).toBe(201);
    const { widget } = await j(res);
    expect(widget.starred).toBe(false);
    expect(await ids(u, 'month')).toEqual([]);
    expect(await ids(u, 'today')).toEqual([widget.id]);
  });

  it('POST starred:true with 8 starred is 409 month_full', async () => {
    const u = await h.asUser('m-post-full@example.com');
    await seed(u, 8, true);
    const res = await u.post('/widgets', { kind: 'weather', place: LONDON, starred: true });
    expect(res.status).toBe(409);
    expect((await j(res)).error).toMatchObject({ code: 'month_full', message: FULL });
    expect(await ids(u, 'today')).toHaveLength(8);
  });

  it('POST without starred stars while Month has room, then does not', async () => {
    const u = await h.asUser('m-post-auto@example.com');
    await seed(u, 7, true);
    const add = async () => u.post('/widgets', { kind: 'weather', place: LONDON });
    expect((await j(await add())).widget.starred).toBe(true);
    const ninth = await add();
    expect(ninth.status).toBe(201);
    expect((await j(ninth)).widget.starred).toBe(false);
  });

  it('the fifty-first widget is 409 limit_reached', async () => {
    const u = await h.asUser('m-cap@example.com');
    await seed(u, 49, false);
    const add = async (extra = {}) =>
      u.post('/widgets', { kind: 'weather', place: LONDON, ...extra });
    expect((await add()).status).toBe(201);
    expect(await code(await add())).toEqual([409, 'limit_reached']);
    // limit_reached is checked before month_full
    await h.db.execute(sql`UPDATE widgets SET month_position = position + 100
      WHERE user_id = ${u.userId} AND position BETWEEN 1 AND 7`);
    expect(await code(await add({ starred: true }))).toEqual([409, 'limit_reached']);
  });

  it('PATCH starred:true goes last on Month; repeating it changes nothing', async () => {
    const u = await h.asUser('m-star@example.com');
    const a = await insert(u, false);
    const b = await insert(u, true);
    const c = await insert(u, true);
    const res = await u.patch(`/widgets/${a}`, { starred: true });
    expect(res.status).toBe(200);
    expect((await j(res)).widget.starred).toBe(true);
    expect(await ids(u, 'month')).toEqual([b, c, a]);
    expect((await u.patch(`/widgets/${b}`, { starred: true })).status).toBe(200);
    expect(await ids(u, 'month')).toEqual([b, c, a]);
  });

  it("PATCH starred:false leaves Today's order alone", async () => {
    const u = await h.asUser('m-unstar@example.com');
    const [a, b, c] = await seed(u, 3, true);
    const res = await u.patch(`/widgets/${b}`, { starred: false });
    expect((await j(res)).widget.starred).toBe(false);
    expect(await ids(u, 'today')).toEqual([a, b, c]);
    expect(await ids(u, 'month')).toEqual([a, c]);
  });

  it('the ninth star is 409 month_full', async () => {
    const u = await h.asUser('m-ninth@example.com');
    await seed(u, 8, true);
    const extra = await insert(u, false);
    const res = await u.patch(`/widgets/${extra}`, { starred: true });
    expect(res.status).toBe(409);
    expect((await j(res)).error).toMatchObject({ code: 'month_full', message: FULL });
  });

  it('a refused star leaves the settings sent with it unsaved', async () => {
    const u = await h.asUser('m-ninth-settings@example.com');
    await seed(u, 8, true);
    const extra = await insert(u, false, 'currency');
    const res = await u.patch(`/widgets/${extra}`, {
      starred: true,
      settings: { currencies: ['USD'] },
    });
    expect(await code(res)).toEqual([409, 'month_full']);
    const { widgets } = await page(u, 'today');
    expect(widgets.at(-1)).toMatchObject({ id: extra, starred: false, settings: {} });
  });

  it('two stars at once at 7 starred give one 200 and one 409 month_full', async () => {
    const u = await h.asUser('m-race-star@example.com');
    await seed(u, 7, true);
    const [a, b] = await seed(u, 2, false);
    await warmPool();
    const res = await Promise.all([a, b].map((id) => u.patch(`/widgets/${id}`, { starred: true })));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await ids(u, 'month')).toHaveLength(8);
  });

  it('a Month reorder racing a star or an unstar never answers 500', async () => {
    const u = await h.asUser('m-race-reorder@example.com');
    const starred = await seed(u, 4, true);
    const extra = await insert(u, false);
    for (let i = 0; i < 5; i++) {
      for (const on of [true, false]) {
        // while unstarring, the reorder names the widget too: it must not write its star back
        const listed = on ? starred : [...starred, extra];
        await warmPool();
        const [order, star] = await Promise.all([
          u.put('/widgets/order', { page: 'month', ids: [...listed].reverse() }),
          u.patch(`/widgets/${extra}`, { starred: on }),
        ]);
        expect(star.status).toBe(200);
        // 422 when the PATCH landed first: the list no longer matches Month
        expect([200, 422]).toContain(order.status);
        expect((await ids(u, 'month')).includes(extra)).toBe(on);
      }
    }
  });

  it('PUT order page:month changes Month only', async () => {
    const u = await h.asUser('m-reorder@example.com');
    const [a, b] = await seed(u, 2, true);
    const c = await insert(u, false);
    const res = await u.put('/widgets/order', { page: 'month', ids: [b, a] });
    expect(res.status).toBe(200);
    const body = await j(res);
    expect(body.widgets.map((w: { id: string }) => w.id)).toEqual([b, a]);
    expect(body.limit).toBe(8);
    expect(body.hidden).toEqual([{ id: c, kind: 'weather' }]);
    expect(await ids(u, 'today')).toEqual([a, b, c]);
    expect((await u.put('/widgets/order', { ids: [c, a, b] })).status).toBe(200);
    expect(await ids(u, 'month')).toEqual([b, a]);
  });

  it('PUT order page:month with nothing starred accepts an empty list', async () => {
    const u = await h.asUser('m-reorder-empty@example.com');
    await insert(u, false);
    expect((await u.put('/widgets/order', { page: 'month', ids: [] })).status).toBe(200);
  });

  it('PUT order page:month with an unstarred id is 422; a foreign id is 404', async () => {
    const u = await h.asUser('m-reorder-bad@example.com');
    const other = await h.asUser('m-reorder-other@example.com');
    const [a] = await seed(u, 1, true);
    const b = await insert(u, false);
    const foreign = await insert(other, true);
    const put = async (list: string[]) =>
      code(await u.put('/widgets/order', { page: 'month', ids: list }));
    expect(await put([a!, b])).toEqual([422, 'validation_failed']);
    expect(await put([b])).toEqual([422, 'validation_failed']);
    expect(await put([foreign])).toEqual([404, 'not_found']);
  });

  it('starring and unstarring write widget.starred and widget.unstarred', async () => {
    const u = await h.asUser('m-audit@example.com');
    const a = await insert(u, false);
    for (const starred of [true, true, false, false]) {
      expect((await u.patch(`/widgets/${a}`, { starred })).status).toBe(200);
    }
    const rows = await h.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.userId, u.userId))
      .orderBy(auditLog.createdAt);
    expect(rows.map((r) => [r.action, r.subject])).toEqual([
      ['widget.starred', a],
      ['widget.unstarred', a],
    ]);
  });

  it('export has monthPosition', async () => {
    const u = await h.asUser('m-export@example.com');
    await insert(u, true);
    await insert(u, false);
    const doc = await j(await u.get('/me/export'));
    expect(doc.widgets.map((w: { monthPosition: number | null }) => w.monthPosition)).toEqual([
      0,
      null,
    ]);
  });
});

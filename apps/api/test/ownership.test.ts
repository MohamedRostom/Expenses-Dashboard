import { sql } from 'drizzle-orm';
import { categories, expenses, setGlobalFlag } from '@desk/db';
import { WIDGET_KINDS } from '@desk/core';
import type { MailSource } from '@desk/connectors/panels';
import { startHarness, type ApiClient, type Harness } from './harness.js';
import { requestAs, unconfiguredNotionApp } from './unconfigured.js';

/** T070: connect a standards account with the correct password every time — ownership isolation
 * is what this file tests, not verification failure paths (covered in connections.test.ts). */
const fakeStandardsMail: MailSource = {
  async fetchInbox() {
    return { messages: [], full: true };
  },
  async verify() {},
  async revoke() {},
};

/**
 * Ownership matrix (CLAUDE.md "Testing rules": every route x user A / user B must prove
 * isolation). Each row creates a resource as user B, then hits `path` (with user B's resource
 * id substituted) as user A, and expects not_found (404) — never user B's data.
 *
 * T036/T051: Phase 1 + Phase 2 id-addressed routes. Routes intentionally excluded because they
 * have no "someone else's" resource in the URL (self-operations or public/no-ownership-concept
 * routes):
 * GET /me, PATCH /me, GET /me/export, DELETE /me, GET /me/sessions — act on the caller only;
 * GET /currencies, GET /flags — no per-user id in the path;
 * POST /auth/*, GET /auth/google/* — public, pre-session;
 * DELETE /me/password, DELETE /me/oauth/:provider — act on the caller's own account, addressed
 * by provider name (not another user's resource id), so there is no "user B's" row to fetch.
 * GET /expenses, POST /expenses — scoped to the caller's own rows implicitly (no foreign id in
 * the path/body to substitute); GET /summary/month, GET /summary/year, GET /summary/forecast,
 * GET /summary/compare — read the caller's own expenses/categories only, addressed by
 * month/year/a/b query params, not a resource id; GET /rates —
 * a stateless FX preview keyed by date/currency pair, not tied to any user's data at all.
 * T088: GET /capture/tokens, POST /capture/tokens/:label/rotate, GET/PUT /capture/mapping —
 * addressed by the caller's own userId (via requireAuth) and a label string, never another
 * user's resource id, so there is no "user B's" row to fetch; POST /hooks/generic/:token is
 * unauthenticated by design (the path token is the credential) and is covered instead by
 * hooks.test.ts (unknown/revoked token -> 404, per-token 60/min rate limit).
 */
type Row = {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  /** Path template; `:id` is replaced with the id `createForeignId` returns. */
  path: string;
  /** Creates the resource as user B and returns its id, to substitute for `:id` in `path`. */
  createForeignId: (userB: ApiClient) => Promise<string>;
  /** Request body for PATCH; defaults to {} when omitted. */
  body?: unknown;
};

const NEW_KINDS = {
  rain_uv: {
    settings: {},
    place: {
      name: 'Manchester',
      admin1: 'England',
      country: 'United Kingdom',
      lat: 53.48,
      lon: -2.24,
      timeZone: 'Europe/London',
    },
  },
  air_quality: {
    settings: {},
    place: {
      name: 'Leeds',
      admin1: 'England',
      country: 'United Kingdom',
      lat: 53.8,
      lon: -1.55,
      timeZone: 'Europe/London',
    },
  },
  headlines: { settings: {} },
  prayer_times: {
    settings: { asr: 'hanafi' },
    place: {
      name: 'Cairo',
      admin1: 'Cairo',
      country: 'Egypt',
      lat: 30.04,
      lon: 31.24,
      timeZone: 'Africa/Cairo',
    },
  },
  countdown: { settings: { dates: [{ name: 'Trip', date: '2027-02-14' }] } },
  world_clock: { settings: { cities: [{ name: 'Tokyo', timeZone: 'Asia/Tokyo' }] } },
};

const routes: Row[] = [
  {
    method: 'DELETE',
    path: '/me/sessions/:id',
    async createForeignId(userB) {
      const res = await userB.get('/me/sessions');
      const { sessions } = (await res.json()) as { sessions: { id: string }[] };
      const session = sessions[0];
      if (!session) throw new Error('expected user B to have a session');
      return session.id;
    },
  },
  {
    method: 'GET',
    path: '/jobs/:id',
    async createForeignId(userB) {
      const res = await userB.patch('/me', { defaultCurrency: 'USD' });
      const { job } = (await res.json()) as { job?: { id: string } };
      if (!job) throw new Error('expected a currency change to enqueue a job');
      return job.id;
    },
  },
  {
    method: 'PATCH',
    path: '/expenses/:id',
    body: { description: 'attempted takeover' },
    async createForeignId(userB) {
      return await createExpense(userB);
    },
  },
  {
    method: 'DELETE',
    path: '/expenses/:id',
    async createForeignId(userB) {
      return await createExpense(userB);
    },
  },
  {
    method: 'POST',
    path: '/expenses/:id/restore',
    async createForeignId(userB) {
      const id = await createExpense(userB);
      const del = await userB.delete(`/expenses/${id}`);
      if (del.status !== 204) throw new Error('expected user B to soft-delete their expense');
      return id;
    },
  },
  {
    method: 'PATCH',
    path: '/categories/:id',
    body: { name: 'attempted takeover' },
    async createForeignId(userB) {
      return await createCategory(userB);
    },
  },
  {
    method: 'DELETE',
    path: '/categories/:id',
    async createForeignId(userB) {
      return await createCategory(userB);
    },
  },
  {
    method: 'GET',
    path: '/expenses/:id/versions',
    async createForeignId(userB) {
      return await createExpense(userB);
    },
  },
  {
    method: 'POST',
    path: '/imports/:id/commit',
    async createForeignId(userB) {
      return await createImportBatch(userB);
    },
  },
  {
    method: 'POST',
    path: '/imports/:id/undo',
    async createForeignId(userB) {
      return await createImportBatch(userB);
    },
  },
  {
    method: 'GET',
    path: '/summary/category/:id',
    async createForeignId(userB) {
      return await createCategory(userB);
    },
  },
  {
    method: 'POST',
    path: '/connections/:id/refresh',
    async createForeignId(userB) {
      return await createConnectedAccount(userB);
    },
  },
  {
    method: 'GET',
    path: '/connections/:id/calendars',
    async createForeignId(userB) {
      return await createConnectedAccount(userB);
    },
  },
  {
    method: 'PATCH',
    path: '/connections/:id',
    body: { label: 'attempted takeover' },
    async createForeignId(userB) {
      return await createConnectedAccount(userB);
    },
  },
  {
    method: 'POST',
    path: '/connections/:id/reconnect',
    async createForeignId(userB) {
      return await createConnectedAccount(userB);
    },
  },
  {
    method: 'DELETE',
    path: '/connections/:id',
    async createForeignId(userB) {
      return await createConnectedAccount(userB);
    },
  },
  {
    method: 'PATCH',
    path: '/widgets/:id',
    body: { settings: { currencies: ['USD'] } },
    async createForeignId(userB) {
      return (await createWidget(userB, { kind: 'currency', settings: { currencies: ['EUR'] } }))
        .id;
    },
  },
  {
    method: 'DELETE',
    path: '/widgets/:id',
    async createForeignId(userB) {
      return (await createWidget(userB, { kind: 'spend_pace' })).id;
    },
  },
  {
    method: 'PATCH',
    path: '/widgets/:id',
    body: { settings: {} },
    async createForeignId(userB) {
      return await createStocksWidget(userB);
    },
  },
  {
    method: 'DELETE',
    path: '/widgets/:id',
    async createForeignId(userB) {
      return await createStocksWidget(userB);
    },
  },
  {
    method: 'PATCH',
    path: '/widgets/:id',
    body: { starred: true },
    async createForeignId(userB) {
      return (await createWidget(userB, { kind: 'spend_pace' })).id;
    },
  },
  ...(
    ['rain_uv', 'countdown', 'world_clock', 'air_quality', 'headlines', 'prayer_times'] as const
  ).flatMap((kind) =>
    (['PATCH', 'DELETE'] as const).map((method): Row => ({
      method,
      path: '/widgets/:id',
      body: { settings: NEW_KINDS[kind].settings },
      async createForeignId(userB) {
        return (await createWidget(userB, { kind, ...NEW_KINDS[kind] })).id;
      },
    })),
  ),
  {
    method: 'DELETE',
    path: '/stocks/list/:id',
    async createForeignId(userB) {
      await putOnList(userB);
      return 'AAPL.US';
    },
  },
];

const CSV_MAPPING = {
  date: 'date',
  amount: 'amount',
  currency: 'currency',
  description: 'description',
  dateFormat: 'YYYY-MM-DD' as const,
  decimalSeparator: '.' as const,
};

async function createImportBatch(userB: ApiClient): Promise<string> {
  const csv = 'date,amount,currency,description\n2026-09-01,5.00,GBP,ownership fixture\n';
  const form = new FormData();
  form.append('file', new File([csv], 'fixture.csv', { type: 'text/csv' }));
  form.append('mapping', JSON.stringify(CSV_MAPPING));
  const res = await userB.post('/imports', form);
  const { batch } = (await res.json()) as { batch?: { id: string } };
  if (!batch) throw new Error('expected user B to create an import batch');
  return batch.id;
}

async function createCategory(userB: ApiClient): Promise<string> {
  const res = await userB.post('/categories', {
    name: `ownership fixture ${crypto.randomUUID()}`,
    colour: '#123456',
  });
  const { category } = (await res.json()) as { category?: { id: string } };
  if (!category) throw new Error('expected user B to create a category');
  return category.id;
}

async function createExpense(userB: ApiClient): Promise<string> {
  const res = await userB.post('/expenses', {
    description: 'ownership fixture',
    amount: { minor: 500, currency: 'GBP' },
    date: '2026-09-01',
    categoryId: null,
    paidWith: 'card',
    kind: 'variable',
  });
  const { expense } = (await res.json()) as { expense?: { id: string } };
  if (!expense) throw new Error('expected user B to create an expense');
  return expense.id;
}

async function createWidget(
  user: ApiClient,
  body: unknown,
): Promise<{ id: string; place?: { name: string } }> {
  // One widget per kind but weather (T050): clear this user's earlier one so fixtures can repeat.
  const { userId } = user as ApiClient & { userId: string };
  const kind = (body as { kind: string }).kind;
  if (kind !== 'weather') {
    await db.execute(sql`DELETE FROM widgets WHERE user_id = ${userId} AND kind = ${kind}`);
  }
  const res = await user.post('/widgets', body);
  const { widget } = (await res.json()) as { widget?: { id: string } };
  if (!widget) throw new Error('expected the user to create a widget');
  return widget;
}

/** Puts AAPL.US on user B's Stocks list; the listing is inserted directly so no source call is needed. */
async function putOnList(userB: ApiClient): Promise<void> {
  await db.execute(sql`INSERT INTO stock_listings (id, ticker, exchange, name, unit, last_ok_at)
    VALUES ('AAPL.US', 'AAPL', 'US', 'Apple', 'USD', now()) ON CONFLICT (id) DO NOTHING`);
  const { userId } = userB as ApiClient & { userId: string };
  await db.execute(sql`INSERT INTO stock_list_entries (user_id, listing_id, position)
    VALUES (${userId}, 'AAPL.US', 0) ON CONFLICT DO NOTHING`);
}

async function createStocksWidget(userB: ApiClient): Promise<string> {
  await putOnList(userB);
  return (await createWidget(userB, { kind: 'stocks' })).id;
}

/** Set in beforeAll; panels fixtures insert rows directly because connecting an account needs a
 * provider round-trip the ownership test has no reason to exercise. */
let db: Harness['db'];

async function createConnectedAccount(userB: ApiClient): Promise<string> {
  const { userId } = userB as ApiClient & { userId: string };
  const rows = await db.execute(sql`
    INSERT INTO connected_accounts
      (user_id, provider, address, label, colour, capabilities, granted_scopes, credential_enc,
       status, next_refresh_at)
    VALUES
      (${userId}, 'google', ${`owner-b-${crypto.randomUUID()}@example.com`}, 'B', 'teal',
       ARRAY['calendar'], ARRAY['calendar.readonly'], decode('00', 'hex'), 'connected', now())
    RETURNING id`);
  return (rows as unknown as { id: string }[])[0]!.id;
}

describe('ownership matrix', () => {
  let harness: Harness;
  let userA: ApiClient & { userId: string; sessionToken: string };
  let userB: ApiClient & { userId: string; sessionToken: string };

  beforeAll(async () => {
    harness = await startHarness(undefined, {
      withJobs: true,
      mailSources: { standards: fakeStandardsMail },
    });
    db = harness.db;
    await setGlobalFlag(db, 'panels.today', true);
    await setGlobalFlag(db, 'panels.google_calendar', true);
    await setGlobalFlag(db, 'panels.standards', true);
    for (const k of WIDGET_KINDS) {
      await setGlobalFlag(db, `widgets.${k}`, true);
    }
    userA = await harness.asUser('ownership-a@example.com');
    userB = await harness.asUser('ownership-b@example.com');
  }, 120_000);

  afterAll(async () => {
    await harness?.close();
  });

  // Stocks fixtures must not eat into user B's 8-widget cap for the suites below.
  afterEach(async () => {
    await db.execute(
      sql`DELETE FROM widgets
        WHERE kind IN ('stocks', 'rain_uv', 'countdown', 'world_clock', 'air_quality', 'headlines',
          'prayer_times')`,
    );
  });

  it.each(routes)("$method $path as user A against user B's resource is isolated", async (row) => {
    // T009: Standard :id routes — user A cannot access user B's resources
    const foreignId = await row.createForeignId(userB);
    const path = row.path.replace(':id', foreignId);
    const res =
      row.method === 'GET'
        ? await userA.get(path)
        : row.method === 'POST'
          ? await userA.post(path)
          : row.method === 'PATCH'
            ? await userA.patch(path, row.body ?? {})
            : await userA.delete(path);

    expect(res.status).toBe(404);
    const json = (await res.json()) as { error?: { code?: string } };
    expect(json.error?.code).toBe('not_found');
  });

  // Spec 008: POST /widgets carries the foreign id in the body, which the path-substitution
  // matrix above cannot express.
  it("POST /widgets duplicateOf user B's stocks widget as user A is 404 not_found", async () => {
    const foreignId = await createStocksWidget(userB);
    const res = await userA.post('/widgets', { kind: 'stocks', duplicateOf: foreignId });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error?: { code?: string } }).error?.code).toBe('not_found');
  });

  it.each(['rain_uv', 'air_quality', 'prayer_times'] as const)(
    "user A cannot borrow user B's place or duplicate their %s widget",
    async (kind) => {
      const theirs = await createWidget(userB, { kind, ...NEW_KINDS[kind] });
      const [p] = (await db.execute(
        sql`SELECT place_id FROM widgets WHERE id = ${theirs.id}`,
      )) as unknown as { place_id: string }[];
      for (const body of [{ placeId: p!.place_id }, { duplicateOf: theirs.id }]) {
        const res = await userA.post('/widgets', { kind, ...body });
        expect(res.status).toBe(404);
      }
      // user B's weather place is not borrowed either
      await createWidget(userB, { kind: 'weather', ...NEW_KINDS.rain_uv });
      await db.execute(sql`DELETE FROM widgets WHERE user_id = ${userA.userId}`);
      expect((await userA.post('/widgets', { kind })).status).toBe(422);
    },
  );

  it("user A cannot duplicate user B's headlines widget", async () => {
    const theirs = await createWidget(userB, { kind: 'headlines' });
    const res = await userA.post('/widgets', { kind: 'headlines', duplicateOf: theirs.id });
    expect(res.status).toBe(404);
  });

  // GET /stocks/search takes no id and returns shared, user-agnostic catalogue data: both users
  // (flag on) get the same body, and neither body names the other user.
  it('GET /stocks/search answers both users identically with no user data', async () => {
    const [ra, rb] = [
      await userA.get('/stocks/search?q=apple'),
      await userB.get('/stocks/search?q=apple'),
    ];
    expect(ra.status).toBe(200);
    expect(rb.status).toBe(200);
    const [ta, tb] = [await ra.text(), await rb.text()];
    expect(JSON.parse(ta)).toEqual(JSON.parse(tb));
    expect(ta).not.toContain(userA.userId);
    expect(ta).not.toContain(userB.userId);
  });

  it("GET /news/stories shows each person only their own topics, and PATCH /me can't change another's", async () => {
    await setGlobalFlag(db, 'news', true);
    await userA.patch('/me', { newsTopics: ['science'], newsPerTopic: 1 });
    await userB.patch('/me', { newsTopics: ['sport', 'culture'], newsPerTopic: 10 });
    const topics = async (u: ApiClient) =>
      (
        (await (await u.get('/news/stories')).json()) as {
          topics: { id: string; stories: unknown[] }[];
        }
      ).topics.map((t) => [t.id, t.stories.length]);
    expect(await topics(userA)).toEqual([['science', 1]]);
    expect(await topics(userB)).toEqual([
      ['sport', 10],
      ['culture', 10],
    ]);
    const me = (await (await userB.get('/me')).json()) as { user: { newsPerTopic: number } };
    expect(me.user.newsPerTopic).toBe(10);
  });

  // Spec 008 Stocks tab: the list routes address the caller's own rows only.
  describe('/stocks/list', () => {
    const entries = async (userId: string) =>
      (await db.execute(
        sql`SELECT listing_id FROM stock_list_entries WHERE user_id = ${userId}`,
      )) as unknown as { listing_id: string }[];
    const clear = (userId: string) =>
      db.execute(sql`DELETE FROM stock_list_entries WHERE user_id = ${userId}`);

    it("DELETE /stocks/list/:id as user A leaves user B's entry in place", async () => {
      await putOnList(userB);
      await clear(userA.userId);
      expect((await userA.delete('/stocks/list/AAPL.US')).status).toBe(404);
      expect((await entries(userB.userId)).map((r) => r.listing_id)).toEqual(['AAPL.US']);
    });

    it("GET /stocks/list never shows user B's companies to user A", async () => {
      await putOnList(userB);
      await clear(userA.userId);
      const res = await userA.get('/stocks/list');
      expect(res.status).toBe(200);
      expect(((await res.json()) as { listings: unknown[] }).listings).toEqual([]);
    });

    it("PATCH /stocks/list as user A leaves user B's period alone", async () => {
      await db.execute(sql`UPDATE users SET stocks_period = '1M' WHERE id = ${userB.userId}`);
      expect((await userA.patch('/stocks/list', { period: '1Y' })).status).toBe(204);
      const rows = (await db.execute(
        sql`SELECT stocks_period FROM users WHERE id = ${userB.userId}`,
      )) as unknown as { stocks_period: string }[];
      expect(rows[0]!.stocks_period).toBe('1M');
    });

    it("POST /stocks/list as user A never adds to user B's list", async () => {
      await clear(userB.userId);
      await clear(userA.userId);
      await userA.get('/stocks/search?q=apple');
      expect((await userA.post('/stocks/list', { ids: ['AAPL.US'] })).status).toBe(200);
      expect(await entries(userB.userId)).toEqual([]);
      expect((await entries(userA.userId)).map((r) => r.listing_id)).toEqual(['AAPL.US']);
    });
  });

  // T013 / BUG-001: with Notion unconfigured every /notion/* route answers the same 503 to both
  // users, and nothing in either response names the other user.
  describe('/notion/* on the unconfigured stub', () => {
    const notionRoutes: [string, string][] = [
      ['GET', '/notion/connection'],
      ['PUT', '/notion/connection'],
      ['DELETE', '/notion/connection'],
      ['GET', '/notion/databases'],
      ['POST', '/notion/databases'],
      ['POST', '/notion/sync'],
    ];
    it.each(notionRoutes)(
      '%s %s: users A and B both get 503, no cross-user data',
      async (method, path) => {
        const app = unconfiguredNotionApp(harness);
        for (const [me, other] of [
          [userA, userB],
          [userB, userA],
        ] as const) {
          const res = await requestAs(app, me, method, path);
          expect(res.status).toBe(503);
          const text = await res.text();
          expect((JSON.parse(text) as { error: { code: string } }).error.code).toBe(
            'feature_unavailable',
          );
          expect(text).not.toContain(other.userId);
        }
      },
    );
  });

  it("GET /summary/year never lists user B's categories in user A's categories (spec 009)", async () => {
    const [cat] = await harness.db
      .insert(categories)
      .values({ userId: userB.userId, name: 'B-only', colour: '#123456', budgetMinor: null })
      .returning();
    await harness.db.insert(expenses).values({
      id: crypto.randomUUID(),
      userId: userB.userId,
      categoryId: cat!.id,
      description: 'b spend',
      expenseDate: '2026-04-01',
      paidWith: 'card',
      kind: 'variable',
      amountOriginal: 900,
      currencyOriginal: 'GBP',
      rateToDefault: '1',
      rateDate: '2026-04-01',
      rateSource: 'none',
      amountDefault: 900,
      addedVia: 'dashboard',
    });
    const asB = (await (await userB.get('/summary/year?year=2026')).json()) as {
      categories: { id: string }[];
    };
    expect(asB.categories.map((c) => c.id)).toContain(cat!.id);
    const asA = (await (await userA.get('/summary/year?year=2026')).json()) as {
      categories: { id: string }[];
    };
    expect(asA.categories.map((c) => c.id)).not.toContain(cat!.id);
  });

  describe('appearance (spec 006)', () => {
    it("PATCH /me by user A leaves user B's appearance unchanged", async () => {
      const before = ((await (await userB.get('/me')).json()) as { user: Record<string, unknown> })
        .user;
      const res = await userA.patch('/me', {
        motionPreset: 'aurora',
        motionColour: '#112233',
        panelsTranslucent: false,
        motionPaused: true,
        panelOpacity: 20,
        design: 'ledger',
        corners: 'square',
        spacing: 'compact',
      });
      expect(res.status).toBe(200);
      const after = ((await (await userB.get('/me')).json()) as { user: Record<string, unknown> })
        .user;
      for (const k of [
        'motionPreset',
        'motionColour',
        'panelsTranslucent',
        'motionPaused',
        'panelOpacity',
        'design',
        'corners',
        'spacing',
      ]) {
        expect(after[k]).toEqual(before[k]);
      }
    });

    it("PATCH /me by user A leaves user B's free colours unchanged", async () => {
      const keys = ['accentCustom', 'groundTint', 'navColour'];
      const read = async () =>
        ((await (await userB.get('/me')).json()) as { user: Record<string, unknown> }).user;
      const before = await read();
      const res = await userA.patch('/me', {
        accentCustom: '#112233',
        groundTint: '#445566',
        navColour: '#778899',
      });
      expect(res.status).toBe(200);
      const after = await read();
      for (const k of keys) expect(after[k]).toEqual(before[k]);
      // and A's own reset does not touch B either
      await userA.patch('/me', { accentCustom: null, groundTint: null, navColour: null });
      expect(await read()).toMatchObject(Object.fromEntries(keys.map((k) => [k, before[k]])));
    });

    it('GET /flags/public is public and returns only the appearance.motion allowlist', async () => {
      const res = await harness.app.request('/flags/public');
      expect(res.status).toBe(200);
      const body = (await res.json()) as { flags: Record<string, boolean> };
      expect(Object.keys(body.flags)).toEqual(['appearance.motion']);
      expect(JSON.stringify(body)).not.toMatch(/@|userId|email/);
    });
  });

  describe('panels (spec 002)', () => {
    it("GET /panels/today, GET /connections and POST /panels/today/refresh never expose user B's accounts", async () => {
      const bAccount = await createConnectedAccount(userB);

      const today = await userA.get('/panels/today');
      expect(today.status).toBe(200);
      const todayJson = (await today.json()) as { accounts: { id: string }[] };
      expect(todayJson.accounts.map((a) => a.id)).not.toContain(bAccount);

      const list = await userA.get('/connections');
      expect(list.status).toBe(200);
      const listJson = (await list.json()) as { accounts: { id: string }[] };
      expect(listJson.accounts.map((a) => a.id)).not.toContain(bAccount);

      const refresh = await userA.post('/panels/today/refresh');
      expect(refresh.status).toBe(202);
      expect(((await refresh.json()) as { queued: string[] }).queued).not.toContain(bAccount);
    });

    it('GET /connections/providers is the same for both users (no per-user data)', async () => {
      const a = await userA.get('/connections/providers');
      const b = await userB.get('/connections/providers');
      expect(a.status).toBe(200);
      expect(await a.json()).toEqual(await b.json());
    });

    it("an OAuth state minted for user B is rejected in user A's session", async () => {
      const start = await userB.get('/connections/google/start?capabilities=calendar');
      expect(start.status).toBe(302);
      const state = new URL(start.headers.get('location')!).searchParams.get('state');
      expect(state).toBeTruthy();

      const before = await db.execute(sql`SELECT count(*)::int AS n FROM connected_accounts`);
      const cb = await userA.get(`/connections/google/callback?code=x&state=${state}`);
      expect(cb.status).toBe(302);
      expect(cb.headers.get('location')).toContain('error=');
      const after = await db.execute(sql`SELECT count(*)::int AS n FROM connected_accounts`);
      expect(JSON.stringify(after)).toBe(JSON.stringify(before));
    });

    it("POST /connections/standards is scoped per user: the same address for two users creates two separate rows, and neither user's list exposes the other's (T070)", async () => {
      const address = `standards-ownership-${crypto.randomUUID()}@example.com`;
      const requestBody = {
        address,
        password: 'correct-app-password',
        imapHost: 'mail.example.com',
        imapPort: 993,
        capabilities: ['mail'] as const,
      };

      const resB = await userB.post('/connections/standards', requestBody);
      expect(resB.status).toBe(201);
      const bodyB = (await resB.json()) as { account: { id: string } };

      const resA = await userA.post('/connections/standards', requestBody);
      expect(resA.status).toBe(201);
      const bodyA = (await resA.json()) as { account: { id: string } };

      expect(bodyA.account.id).not.toBe(bodyB.account.id);

      const listA = await userA.get('/connections');
      const listAJson = (await listA.json()) as { accounts: { id: string }[] };
      expect(listAJson.accounts.map((a) => a.id)).not.toContain(bodyB.account.id);
      expect(listAJson.accounts.map((a) => a.id)).toContain(bodyA.account.id);

      const listB = await userB.get('/connections');
      const listBJson = (await listB.json()) as { accounts: { id: string }[] };
      expect(listBJson.accounts.map((a) => a.id)).not.toContain(bodyA.account.id);
    });
  });

  describe('widgets (spec 003)', () => {
    const LONDON = {
      name: 'London',
      admin1: 'England',
      country: 'United Kingdom',
      lat: 51.51,
      lon: -0.13,
      timeZone: 'Europe/London',
    };

    it("GET /widgets and GET /widgets/types never expose user B's widgets or kinds in use", async () => {
      const bWidget = await createWidget(userB, { kind: 'weather', place: LONDON });
      const bFixed = await createWidget(userB, { kind: 'fixed_costs' });
      await setGlobalFlag(db, 'widgets.fixed_costs', false);
      try {
        const list = await userA.get('/widgets');
        expect(list.status).toBe(200);
        const ids = ((await list.json()) as { widgets: { id: string }[] }).widgets.map((w) => w.id);
        expect(ids).not.toContain(bWidget.id);
        expect(ids).not.toContain(bFixed.id);

        const types = await userA.get('/widgets/types');
        const kinds = ((await types.json()) as { types: { kind: string }[] }).types.map(
          (t) => t.kind,
        );
        expect(kinds).not.toContain('fixed_costs');
      } finally {
        await setGlobalFlag(db, 'widgets.fixed_costs', true);
      }
    });

    it("POST /widgets with user B's placeId answers not_found and creates nothing", async () => {
      await createWidget(userB, { kind: 'weather', place: LONDON });
      const rows = await db.execute(
        sql`SELECT id FROM places WHERE user_id = ${userB.userId} LIMIT 1`,
      );
      const bPlace = (rows as unknown as { id: string }[])[0]!.id;
      const before = (await (await userA.get('/widgets')).json()) as { widgets: unknown[] };

      const res = await userA.post('/widgets', { kind: 'weather', placeId: bPlace });
      expect(res.status).toBe(404);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('not_found');
      const after = (await (await userA.get('/widgets')).json()) as { widgets: unknown[] };
      expect(after.widgets.length).toBe(before.widgets.length);
    });

    it('a place chosen by user A creates a row for A only, even at the same coordinates as B', async () => {
      await createWidget(userB, { kind: 'weather', place: LONDON });
      await createWidget(userA, { kind: 'weather', place: LONDON });
      const rows = (await db.execute(
        sql`SELECT user_id FROM places WHERE name = 'London'`,
      )) as unknown as { user_id: string }[];
      const owners = new Set(rows.map((r) => r.user_id));
      expect(owners).toEqual(new Set([userA.userId, userB.userId]));
      expect(rows.length).toBe(2);
    });

    it("PUT /widgets/order with user B's id in the list answers not_found and changes nothing", async () => {
      const bWidget = await createWidget(userB, { kind: 'spend_pace' });
      const aWidget = await createWidget(userA, { kind: 'spend_pace' });
      const before = (await (await userA.get('/widgets')).json()) as { widgets: { id: string }[] };
      const ids = [...before.widgets.map((w) => w.id), bWidget.id];
      const res = await userA.put('/widgets/order', { ids });
      expect(res.status).toBe(404);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('not_found');
      const after = (await (await userA.get('/widgets')).json()) as { widgets: { id: string }[] };
      expect(after.widgets.map((w) => w.id)).toEqual(before.widgets.map((w) => w.id));
      expect(after.widgets.map((w) => w.id)).toContain(aWidget.id);
    });

    it("PUT /widgets/order page:month with user B's id answers not_found and changes nothing", async () => {
      const bWidget = await createWidget(userB, { kind: 'spend_pace' });
      const month = async () =>
        (
          (await (await userA.get('/widgets?page=month')).json()) as { widgets: { id: string }[] }
        ).widgets.map((w) => w.id);
      await createWidget(userA, { kind: 'spend_pace' });
      const before = await month();
      const res = await userA.put('/widgets/order', {
        page: 'month',
        ids: [...before, bWidget.id],
      });
      expect(res.status).toBe(404);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('not_found');
      expect(await month()).toEqual(before);
    });

    it("POST /widgets/refresh marks only the caller's places due", async () => {
      await createWidget(userA, { kind: 'weather', place: LONDON });
      await createWidget(userB, { kind: 'weather', place: { ...LONDON, lat: 48.86, lon: 2.35 } });
      await db.execute(sql`
        INSERT INTO weather_readings (lat, lon, time_zone, fetched_at)
        VALUES ('51.51', '-0.13', 'UTC', now() - interval '5 minutes'),
               ('48.86', '2.35', 'UTC', now() - interval '5 minutes')
        ON CONFLICT (lat, lon) DO UPDATE SET fetched_at = excluded.fetched_at`);
      const res = await userA.post('/widgets/refresh');
      expect(res.status).toBe(202);
      const age = async (lat: string, lon: string) =>
        Number(
          (
            (await db.execute(
              sql`SELECT extract(epoch FROM now() - fetched_at) AS s FROM weather_readings WHERE lat = ${lat} AND lon = ${lon}`,
            )) as unknown as { s: string }[]
          )[0]!.s,
        );
      expect(await age('51.51', '-0.13')).toBeGreaterThan(3600);
      expect(await age('48.86', '2.35')).toBeLessThan(3600);
    });

    it('GET /places/search and POST /places/resolve create no places row and audit only A (T051)', async () => {
      const count = async (q: ReturnType<typeof sql>) =>
        Number(((await db.execute(q)) as unknown as { n: number }[])[0]!.n);
      const places = () => count(sql`SELECT count(*)::int AS n FROM places`);
      const before = await places();
      expect((await userA.get('/places/search?q=Manch')).status).toBe(200);
      expect((await userA.post('/places/resolve', { lat: 53.48, lon: -2.24 })).status).toBe(200);
      expect(await places()).toBe(before);
      const audit = (id: string) =>
        count(
          sql`SELECT count(*)::int AS n FROM audit_log WHERE action = 'place.device_location_used' AND user_id = ${id}`,
        );
      expect(await audit(userA.userId)).toBe(1);
      expect(await audit(userB.userId)).toBe(0);
    });
  });
});

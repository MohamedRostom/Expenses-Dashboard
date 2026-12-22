import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  categories as categoriesTable,
  expenses as expensesTable,
  expenseVersions,
  notionConnections,
} from '@desk/db';
import { Hono } from 'hono';
import { startHarness, TEST_SECRET_BOX_KEY, type Harness } from './harness.js';
import { createSecretBox } from '../src/adapters/secret-box.js';
import { createNotionService } from '../src/services/notion.js';
import { createNotionRoutes } from '../src/routes/notion.js';
import { createExpensesService, type ExpensesService } from '../src/services/expenses.js';
import { createRatesService } from '../src/services/rates.js';
import { FakeRates } from '@desk/connectors/rates';
import { SESSION_COOKIE } from '../src/middleware/session.js';
import { notionSyncJob } from '../src/jobs/notion-sync.js';
import { createNotionMockApp } from '../../../infra/mocks/src/notion-fake-routes.js';

const CSRF_COOKIE = '__Host-desk_csrf';
const CSRF_TOKEN = 'test-csrf-token';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
}, 120_000);

afterAll(async () => {
  await h.close();
});

/** Adds an expense through the service, not POST /expenses: that route's onWrite starts the
 * app's 10 s debounced sync, which would run during a later test and take the failure that test
 * queued on the shared fake. */
async function addExpense(userId: string, description: string) {
  const svc = createExpensesService(h.db, createRatesService(h.db, new FakeRates()), {
    now: () => new Date(),
  });
  const { expense } = await svc.create(userId, 'GBP', {
    description,
    amount: { minor: 900, currency: 'GBP' },
    date: '2026-09-03',
    categoryId: null,
    paidWith: 'card',
    kind: 'variable',
  });
  return expense;
}

/** Drives GET /notion/start -> GET /notion/callback directly against h.app (bypassing the
 * ApiClient wrapper, which fixes its cookie header) so the oauth-state cookie set by /start
 * can be threaded into /callback, exactly as a real browser redirect would. */
const OAUTH_COOKIE = '__Host-desk_notion_oauth';

/** Runs /notion/start as the user and returns the oauth cookie pair, ready to send back. */
async function startAttempt(sessionToken: string): Promise<{ pair: string; state: string }> {
  const sessionCookie = `${SESSION_COOKIE}=${sessionToken}; ${CSRF_COOKIE}=${CSRF_TOKEN}`;
  const startRes = await h.app.request('/notion/start', { headers: { cookie: sessionCookie } });
  expect(startRes.status).toBe(302);
  const m = new RegExp(`${OAUTH_COOKIE}=([^;]+)`).exec(startRes.headers.get('set-cookie') ?? '');
  expect(m?.[1]).toBeTruthy();
  return { pair: `${OAUTH_COOKIE}=${m![1]}`, state: m![1]!.split('.')[0]! };
}

async function callback(query: string, cookies: string[]): Promise<Response> {
  return h.app.request(`/notion/callback?${query}`, { headers: { cookie: cookies.join('; ') } });
}

async function connectViaOAuth(sessionToken: string): Promise<Response> {
  const sessionCookie = `${SESSION_COOKIE}=${sessionToken}; ${CSRF_COOKIE}=${CSRF_TOKEN}`;
  const { pair, state } = await startAttempt(sessionToken);
  return callback(`code=fake-code&state=${state}`, [sessionCookie, pair]);
}

const rowFor = async (userId: string) =>
  (await h.db.select().from(notionConnections).where(eq(notionConnections.userId, userId)))[0];

/** Asserts the contract's callback shape: 302 to the outcome, cookie cleared, no body. */
async function expectOutcome(res: Response, outcome: string): Promise<void> {
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe(`/settings/connectors?notion=${outcome}`);
  expect(res.headers.get('set-cookie') ?? '').toMatch(new RegExp(`${OAUTH_COOKIE}=;`));
  expect(await res.text()).toBe('');
}

/** Same routes over a real service with a scripted fetch/authorize base, signed in as `userId`. */
function appWith(userId: string, cfg: { fetchImpl?: typeof fetch; authorizeBrowserBase?: string }) {
  const svc = createNotionService(
    h.db,
    createSecretBox(TEST_SECRET_BOX_KEY),
    {
      clientId: 'cid',
      clientSecret: 'csecret',
      appOrigin: 'https://app.test',
      apiBase: 'https://notion.mock',
      ...cfg,
    },
    {} as ExpensesService,
    { now: () => new Date() },
  );
  const app = new Hono<{ Variables: { user: { id: string } } }>();
  app.use('*', async (c, next) => {
    c.set('user', { id: userId });
    await next();
  });
  app.route('/', createNotionRoutes({ notion: svc, appOrigin: 'https://app.test' }) as never);
  return app;
}

describe('Notion OAuth + connection', () => {
  it('start: signed out goes to login; signed in sets the host-prefixed attempt cookie', async () => {
    const out = await h.app.request('/notion/start');
    expect(out.status).toBe(302);
    expect(out.headers.get('location')).toBe('/login?redirect=/settings/connectors');

    const user = await h.asUser('notion-start@test.com');
    const res = await h.app.request('/notion/start', {
      headers: { cookie: `${SESSION_COOKIE}=${user.sessionToken}` },
    });
    const sc = res.headers.get('set-cookie') ?? '';
    expect(sc).toMatch(new RegExp(`${OAUTH_COOKIE}=[^;]+\\.${user.userId};`));
    expect(sc).toContain('HttpOnly');
    expect(sc).toContain('Secure');
    expect(sc).toContain('Path=/');
    expect(sc).toContain('Max-Age=600');
    expect(res.headers.get('location')).toMatch(
      /^https:\/\/api\.notion\.com\/v1\/oauth\/authorize\?/,
    );
  });

  it('start: NOTION_AUTHORIZE_BROWSER_BASE, when set, is the authorize base', async () => {
    const user = await h.asUser('notion-browser-base@test.com');
    const res = await appWith(user.userId, {
      authorizeBrowserBase: 'http://localhost:4000/notion',
    }).request('/notion/start');
    expect(res.headers.get('location')).toMatch(
      /^http:\/\/localhost:4000\/notion\/oauth\/authorize\?/,
    );
  });

  it('callback stores both tokens sealed and redirects with notion=connected', async () => {
    const user = await h.asUser('notion-both-tokens@test.com');
    await expectOutcome(await connectViaOAuth(user.sessionToken), 'connected');
    const row = await rowFor(user.userId);
    const dec = (b: Uint8Array | null) => new TextDecoder().decode(b ?? new Uint8Array());
    expect(row!.refreshTokenEnc).toBeTruthy();
    expect(dec(row!.accessTokenEnc)).not.toBe('fake-notion-access-token');
    expect(dec(row!.refreshTokenEnc)).not.toBe('fake-notion-refresh-token');
    expect(dec(row!.refreshTokenEnc)).not.toBe('');
  });

  describe('callback outcomes', () => {
    const sess = (t: string) => `${SESSION_COOKIE}=${t}; ${CSRF_COOKIE}=${CSRF_TOKEN}`;

    it('error=access_denied -> denied, nothing stored', async () => {
      const u = await h.asUser('notion-o-denied@test.com');
      const { pair, state } = await startAttempt(u.sessionToken);
      await expectOutcome(
        await callback(`error=access_denied&state=${state}`, [sess(u.sessionToken), pair]),
        'denied',
      );
      expect(await rowFor(u.userId)).toBeUndefined();
    });

    it('any other error -> failed, nothing stored', async () => {
      const u = await h.asUser('notion-o-failed@test.com');
      const { pair, state } = await startAttempt(u.sessionToken);
      await expectOutcome(
        await callback(`error=server_error&state=${state}`, [sess(u.sessionToken), pair]),
        'failed',
      );
      expect(await rowFor(u.userId)).toBeUndefined();
    });

    it('no cookie -> expired', async () => {
      const u = await h.asUser('notion-o-nocookie@test.com');
      await expectOutcome(await callback('code=c&state=x', [sess(u.sessionToken)]), 'expired');
      expect(await rowFor(u.userId)).toBeUndefined();
    });

    it('wrong state -> expired', async () => {
      const u = await h.asUser('notion-o-badstate@test.com');
      const { pair } = await startAttempt(u.sessionToken);
      await expectOutcome(
        await callback('code=c&state=other', [sess(u.sessionToken), pair]),
        'expired',
      );
      expect(await rowFor(u.userId)).toBeUndefined();
    });

    it('cookie minted for another user -> expired', async () => {
      const a = await h.asUser('notion-o-a@test.com');
      const b = await h.asUser('notion-o-b@test.com');
      const { pair, state } = await startAttempt(a.sessionToken);
      await expectOutcome(
        await callback(`code=c&state=${state}`, [sess(b.sessionToken), pair]),
        'expired',
      );
      expect(await rowFor(b.userId)).toBeUndefined();
    });

    it('signed out -> expired', async () => {
      const u = await h.asUser('notion-o-signedout@test.com');
      const { pair, state } = await startAttempt(u.sessionToken);
      await expectOutcome(await callback(`code=c&state=${state}`, [pair]), 'expired');
      expect(await rowFor(u.userId)).toBeUndefined();
    });

    it('replayed link (cookie already cleared) -> expired', async () => {
      const u = await h.asUser('notion-o-replay@test.com');
      const { state } = await startAttempt(u.sessionToken);
      await expectOutcome(
        await callback(`code=c&state=${state}`, [sess(u.sessionToken)]),
        'expired',
      );
    });

    it('exchange 4xx -> failed, nothing stored', async () => {
      const u = await h.asUser('notion-o-exch4xx@test.com');
      const { pair, state } = await startAttempt(u.sessionToken);
      const app = appWith(u.userId, {
        fetchImpl: async () => new Response('{"error":"invalid_grant"}', { status: 400 }),
      });
      await expectOutcome(
        await app.request(`/notion/callback?code=c&state=${state}`, { headers: { cookie: pair } }),
        'failed',
      );
      expect(await rowFor(u.userId)).toBeUndefined();
    });

    it('Notion unreachable -> failed, nothing stored', async () => {
      const u = await h.asUser('notion-o-unreach@test.com');
      const { pair, state } = await startAttempt(u.sessionToken);
      const app = appWith(u.userId, {
        fetchImpl: async () => {
          throw new TypeError('fetch failed');
        },
      });
      await expectOutcome(
        await app.request(`/notion/callback?code=c&state=${state}`, { headers: { cookie: pair } }),
        'failed',
      );
      expect(await rowFor(u.userId)).toBeUndefined();
    });

    it('nothing shared -> no_pages, connection stored', async () => {
      const u = await h.asUser('notion-o-nopages@test.com');
      h.notionFake.setSharedContent(false);
      try {
        await expectOutcome(await connectViaOAuth(u.sessionToken), 'no_pages');
      } finally {
        h.notionFake.setSharedContent(true);
      }
      expect((await rowFor(u.userId))?.status).toBe('connected');
    });
  });

  it('reconnecting to a different workspace clears database, data source and cursor', async () => {
    const u = await h.asUser('notion-ws-change@test.com');
    await connectViaOAuth(u.sessionToken);
    await h.db
      .update(notionConnections)
      .set({ databaseId: 'db-1', dataSourceId: 'ds-1', cursor: new Date(), workspaceId: 'old-ws' })
      .where(eq(notionConnections.userId, u.userId));
    await connectViaOAuth(u.sessionToken); // mock returns workspace_id 'fake-workspace-id'
    const row = await rowFor(u.userId);
    expect(row!.workspaceId).toBe('fake-workspace-id');
    expect(row!.databaseId).toBeNull();
    expect(row!.dataSourceId).toBeNull();
    expect(row!.cursor).toBeNull();
  });

  it('callback stores an encrypted access token and a connected status', async () => {
    const user = await h.asUser('notion-oauth@test.com');
    const callbackRes = await connectViaOAuth(user.sessionToken);
    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.get('location')).toContain('/settings/connectors');

    const [row] = await h.db
      .select()
      .from(notionConnections)
      .where(eq(notionConnections.userId, user.userId));
    expect(row).toBeTruthy();
    expect(row!.status).toBe('connected');
    expect(row!.workspaceName).toBe('Fake Workspace');
    // Encrypted at rest: never the plaintext fake token.
    expect(row!.accessTokenEnc.toString()).not.toContain('fake-notion-access-token');

    const connRes = await user.get('/notion/connection');
    expect(connRes.status).toBe(200);
    const body = (await connRes.json()) as {
      connection: { status: string; workspaceName: string };
    };
    expect(body.connection.status).toBe('connected');
    expect(body.connection.workspaceName).toBe('Fake Workspace');
  });

  it('lists databases with their layout match', async () => {
    const user = await h.asUser('notion-list@test.com');
    await connectViaOAuth(user.sessionToken);

    const res = await user.get('/notion/databases');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      databases: Array<{
        databaseId: string;
        dataSourceId: string;
        title: string;
        match: string;
        missing: string[];
      }>;
      truncated: boolean;
    };
    expect(body.truncated).toBe(false);
    expect(body.databases.length).toBeGreaterThan(0);
    // C10: databaseId and dataSourceId are distinct fields — 2025-09-03 databases are
    // containers of data sources, and queries/writes go against the data source id.
    expect(body.databases[0]!.databaseId).toBeTruthy();
    expect(body.databases[0]!.dataSourceId).toBeTruthy();
    // the fake's default table has only Expense, Amount and Date
    expect(body.databases[0]!.match).toBe('fixable');
    expect(body.databases[0]!.missing).toContain('Currency');
  });

  describe('table choice (BUG-002)', () => {
    type Opt = { title: string; match: string; missing: string[] };
    const fresh = async (email: string) => {
      h.notionFake.resetTables();
      h.notionFake.patches.length = 0;
      const user = await h.asUser(email);
      await connectViaOAuth(user.sessionToken);
      return user;
    };

    it('lists ready, fixable, none, then by title; trashed tables are absent (FR-002.1)', async () => {
      const user = await fresh('notion-order@test.com');
      h.notionFake.clearTables();
      h.notionFake.addTable('Zed none', 'none');
      h.notionFake.addTable('Beta fixable', 'fixable');
      h.notionFake.addTable('Gone', 'trashed');
      h.notionFake.addTable('Zed ready', 'ready');
      h.notionFake.addTable('Alpha ready', 'ready');
      const body = (await (await user.get('/notion/databases')).json()) as { databases: Opt[] };
      expect(body.databases.map((d) => [d.title, d.match])).toEqual([
        ['Alpha ready', 'ready'],
        ['Zed ready', 'ready'],
        ['Beta fixable', 'fixable'],
        ['Zed none', 'none'],
      ]);
      expect(body.databases[0]!.missing).toEqual([]);
      expect(body.databases[2]!.missing).toContain('Expense ID');
      h.notionFake.resetTables();
    });

    it('PUT connection on a fixable table adds its missing columns, then links it (FR-002.3)', async () => {
      const user = await fresh('notion-put-fixable@test.com');
      h.notionFake.clearTables();
      const t = h.notionFake.addTable('Fixable', 'fixable');
      const res = await user.put('/notion/connection', { ...t, direction: 'both' });
      expect(res.status).toBe(200);
      expect(h.notionFake.patches).toHaveLength(1);
      expect(h.notionFake.patches[0]).toContain('Currency');
      expect(h.notionFake.patches[0]).not.toContain('Expense');
      expect((await rowFor(user.userId))!.dataSourceId).toBe(t.dataSourceId);
      h.notionFake.resetTables();
    });

    it('PUT connection on a none table is 422 validation_failed and changes nothing (FR-002.4)', async () => {
      const user = await fresh('notion-put-none@test.com');
      h.notionFake.clearTables();
      const t = h.notionFake.addTable('Nope', 'none');
      const before = await rowFor(user.userId);
      const res = await user.put('/notion/connection', { ...t, direction: 'both' });
      expect(res.status).toBe(422);
      const { error } = (await res.json()) as {
        error: { code: string; details?: { reason?: string } };
      };
      expect(error.code).toBe('validation_failed');
      expect(error.details?.reason).toBe('layout');
      expect(await rowFor(user.userId)).toEqual(before);
      expect(h.notionFake.patches).toEqual([]);
      h.notionFake.resetTables();
    });

    it('POST /notion/databases creates the table in the workspace and links it (FR-002.5)', async () => {
      const user = await fresh('notion-create@test.com');
      const res = await user.post('/notion/databases', { direction: 'both' });
      expect(res.status).toBe(201);
      const body = (await res.json()) as {
        connection: { databaseId: string; dataSourceId: string; direction: string };
      };
      expect(body.connection.databaseId).toBeTruthy();
      expect(body.connection.dataSourceId).toBeTruthy();
      expect(body.connection.direction).toBe('both');
      expect(h.notionFake.lastCreateParent).toEqual({ type: 'workspace', workspace: true });
      expect((await rowFor(user.userId))!.dataSourceId).toBe(body.connection.dataSourceId);
    });

    it.each([
      ['forbidden', 403, 'scope_denied'],
      ['not_found', 404, 'not_found'],
      ['server_error', 503, 'source_unreachable'],
    ] as const)('Notion %s on list, link and create answers %s %s', async (kind, status, code) => {
      const user = await fresh(`notion-err-${kind}@test.com`);
      const before = await rowFor(user.userId);
      const calls: Array<() => Promise<Response>> = [
        () => user.get('/notion/databases'),
        () =>
          user.put('/notion/connection', {
            databaseId: 'd',
            dataSourceId: 'ds',
            direction: 'both',
          }),
        () => user.post('/notion/databases', { direction: 'both' }),
      ];
      for (const call of calls) {
        h.notionFake.failNextWith(kind);
        const res = await call();
        expect(res.status).toBe(status);
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe(code);
      }
      expect(await rowFor(user.userId)).toEqual(before);
    });

    // Spec 005 PR #52 D2: Notion refusing the request (400) is a 422 with a reason, not a 503.
    it('Notion bad_request on link answers 422 validation_failed with reason notion_rejected', async () => {
      const user = await fresh('notion-err-bad-request@test.com');
      h.notionFake.failNextWith('bad_request');
      const res = await user.put('/notion/connection', {
        databaseId: 'd',
        dataSourceId: 'ds',
        direction: 'both',
      });
      expect(res.status).toBe(422);
      const { error } = (await res.json()) as {
        error: { code: string; message: string; details?: { reason?: string } };
      };
      expect(error.code).toBe('validation_failed');
      expect(error.message).toBe('Notion refused the change');
      expect(error.details?.reason).toBe('notion_rejected');
    });
    // ponytail: no 429 case; the fake models a 429 as already retried (see fake.ts), so it
    // cannot reach databaseCall. client.test.ts covers the 429 itself.

    // PR #52 D3: the list carries the search's truncated flag (false here; true is covered at
    // service level below, because the HTTP mock does not forward the fake's flag).
    it('GET /notion/databases reports truncated false for a complete search', async () => {
      const user = await fresh('notion-truncated@test.com');
      const body = (await (await user.get('/notion/databases')).json()) as { truncated: boolean };
      expect(body.truncated).toBe(false);
    });

    // PR #52 D4: a table Desk just created needs no layout fix.
    it('POST /notion/databases does not run ensureLayout', async () => {
      const user = await fresh('notion-create-no-layout@test.com');
      const spy = vi.spyOn(h.notionFake, 'ensureLayout');
      try {
        expect((await user.post('/notion/databases', { direction: 'both' })).status).toBe(201);
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });
  });

  // PR #52 D6: the table is the data source; the same database with another data source is new.
  it('PUT connection to the same database but another data source clears the cursor and page links', async () => {
    const user = await h.asUser('notion-same-db-new-ds@test.com');
    await connectViaOAuth(user.sessionToken);
    const link = (ds: string) =>
      user.put('/notion/connection', { databaseId: 'db1', dataSourceId: ds, direction: 'both' });
    expect((await link('ds1')).status).toBe(200);
    const expense = await addExpense(user.userId, 'Bus');
    await h.db
      .update(notionConnections)
      .set({ cursor: new Date() })
      .where(eq(notionConnections.userId, user.userId));
    await h.db
      .update(expensesTable)
      .set({ notionPageId: 'page-ds1' })
      .where(eq(expensesTable.id, expense.id));

    expect((await link('ds2')).status).toBe(200);
    expect((await rowFor(user.userId))!.cursor).toBeNull();
    const rows = await h.db
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.userId, user.userId));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.notionPageId === null)).toBe(true);
  });

  // PR #52 D8: one user's link or create never touches another user's connection or page links.
  it("ownership: user B linking or creating a table leaves user A's link and page ids alone", async () => {
    const a = await h.asUser('notion-own-link-a@test.com');
    const b = await h.asUser('notion-own-link-b@test.com');
    await connectViaOAuth(a.sessionToken);
    await a.put('/notion/connection', {
      databaseId: 'db-oa',
      dataSourceId: 'ds-oa',
      direction: 'both',
    });
    const expense = await addExpense(a.userId, 'Train');
    await h.db
      .update(expensesTable)
      .set({ notionPageId: 'page-a' })
      .where(eq(expensesTable.id, expense.id));
    await connectViaOAuth(b.sessionToken);
    await b.put('/notion/connection', {
      databaseId: 'db-ob',
      dataSourceId: 'ds-ob',
      direction: 'both',
    });
    const aRow = await rowFor(a.userId);
    const aExpense = async () =>
      (await h.db.select().from(expensesTable).where(eq(expensesTable.id, expense.id)))[0];
    const aExpenseBefore = await aExpense();

    expect(
      (
        await b.put('/notion/connection', {
          databaseId: 'db-ob2',
          dataSourceId: 'ds-ob2',
          direction: 'to_notion',
        })
      ).status,
    ).toBe(200);
    expect((await b.post('/notion/databases', { direction: 'both' })).status).toBe(201);

    expect(await rowFor(a.userId)).toEqual(aRow);
    expect(await aExpense()).toEqual(aExpenseBefore);
    expect((await aExpense())!.notionPageId).toBe('page-a');
  });

  it('PUT connection reconnecting to the same table resumes links; a different table starts fresh', async () => {
    const user = await h.asUser('notion-reconnect@test.com');
    await connectViaOAuth(user.sessionToken);

    const putSame = await user.put('/notion/connection', {
      databaseId: 'db-a',
      dataSourceId: 'ds-a',
      direction: 'both',
    });
    expect(putSame.status).toBe(200);

    const expenseRes = await user.post('/expenses', {
      description: 'Coffee',
      amount: { minor: 350, currency: 'GBP' },
      date: '2026-09-01',
      categoryId: null,
      paidWith: 'card',
      kind: 'variable',
    });
    const { expense } = (await expenseRes.json()) as { expense: { id: string } };
    await h.db
      .update((await import('@desk/db')).expenses)
      .set({ notionPageId: 'page-linked' })
      .where(eq((await import('@desk/db')).expenses.id, expense.id));

    // Reconnecting to the SAME database (db-a) keeps the link.
    const putSameAgain = await user.put('/notion/connection', {
      databaseId: 'db-a',
      dataSourceId: 'ds-a',
      direction: 'both',
    });
    expect(putSameAgain.status).toBe(200);
    let [row] = await h.db
      .select()
      .from((await import('@desk/db')).expenses)
      .where(eq((await import('@desk/db')).expenses.id, expense.id));
    expect(row!.notionPageId).toBe('page-linked');

    // Switching to a DIFFERENT database clears the link and the cursor.
    const putDifferent = await user.put('/notion/connection', {
      databaseId: 'db-b',
      dataSourceId: 'ds-b',
      direction: 'both',
    });
    expect(putDifferent.status).toBe(200);
    [row] = await h.db
      .select()
      .from((await import('@desk/db')).expenses)
      .where(eq((await import('@desk/db')).expenses.id, expense.id));
    expect(row!.notionPageId).toBeNull();

    const [conn] = await h.db
      .select()
      .from(notionConnections)
      .where(eq(notionConnections.userId, user.userId));
    expect(conn!.cursor).toBeNull();
  });

  // PR #49 review, FR-001.6: a used link can't connect again. The attempt cookie is cleared on
  // every callback (R5); a client that re-sends it anyway carries an already-spent code, which
  // Notion refuses, so the replay ends in failed and changes nothing.
  it('replaying a used link with its cookie still attached stores nothing new', async () => {
    const u = await h.asUser('notion-replay-cookie@test.com');
    const spent = new Set<string>();
    const app = appWith(u.userId, {
      fetchImpl: async (input, init) => {
        if (!String(input).includes('/oauth/token')) {
          return new Response('{"results":[{"id":"p"}],"has_more":false}', { status: 200 });
        }
        const { code } = JSON.parse(String(init?.body)) as { code: string };
        if (spent.has(code)) return new Response('{"error":"invalid_grant"}', { status: 400 });
        spent.add(code);
        return Response.json({
          access_token: `at-${spent.size}`,
          refresh_token: `rt-${spent.size}`,
          workspace_id: 'w',
          workspace_name: 'W',
          bot_id: 'b',
        });
      },
    });
    const { pair, state } = await startAttempt(u.sessionToken);
    const replay = () =>
      app.request(`/notion/callback?code=c1&state=${state}`, { headers: { cookie: pair } });

    await expectOutcome(await replay(), 'connected');
    const first = await rowFor(u.userId);
    await expectOutcome(await replay(), 'failed');
    expect(await rowFor(u.userId)).toEqual(first);
  });

  // PR #49 review: ownership matrix for the configured /notion/* routes (CLAUDE.md, no exceptions).
  it("ownership: user B can neither see nor change user A's Notion connection", async () => {
    const a = await h.asUser('notion-own-a@test.com');
    const b = await h.asUser('notion-own-b@test.com');
    const table = (id: string) => ({
      databaseId: `db-${id}`,
      dataSourceId: `ds-${id}`,
      direction: 'both',
    });
    await connectViaOAuth(a.sessionToken);
    await a.put('/notion/connection', table('a'));
    const before = await rowFor(a.userId);

    expect((await b.get('/notion/connection')).status).toBe(404);
    expect((await b.get('/notion/databases')).status).toBe(404);
    expect((await b.put('/notion/connection', table('b'))).status).toBe(404);
    expect((await b.post('/notion/databases', { direction: 'both' })).status).toBe(404);
    expect((await b.post('/notion/sync', {})).status).toBe(404);
    expect((await b.delete('/notion/connection')).status).toBe(404);
    expect(await rowFor(a.userId)).toEqual(before);

    // Another user's connection losing access doesn't touch A's (a fresh user: B's 404 sync
    // above already started B's 10 s sync-now debounce).
    const c = await h.asUser('notion-own-c@test.com');
    await connectViaOAuth(c.sessionToken);
    await c.put('/notion/connection', table('c'));
    h.notionFake.failNextWith('unauthorized');
    h.notionFake.failNextWith('refresh_refused');
    const synced = (await (await c.post('/notion/sync', {})).json()) as { status: string };
    expect(synced.status).toBe('reconnect_needed');
    expect(await rowFor(a.userId)).toEqual(before);
  });

  it('DELETE connection keeps expense rows and their notion_page_id links', async () => {
    const user = await h.asUser('notion-disconnect@test.com');
    await connectViaOAuth(user.sessionToken);
    await user.put('/notion/connection', {
      databaseId: 'db-x',
      dataSourceId: 'ds-x',
      direction: 'both',
    });

    const expenseRes = await user.post('/expenses', {
      description: 'Lunch',
      amount: { minor: 800, currency: 'GBP' },
      date: '2026-09-02',
      categoryId: null,
      paidWith: 'card',
      kind: 'variable',
    });
    const { expenses } = await import('@desk/db');
    const { expense } = (await expenseRes.json()) as { expense: { id: string } };
    await h.db
      .update(expenses)
      .set({ notionPageId: 'page-kept' })
      .where(eq(expenses.id, expense.id));

    const delRes = await user.delete('/notion/connection');
    expect(delRes.status).toBe(204);

    const [conn] = await h.db
      .select()
      .from(notionConnections)
      .where(eq(notionConnections.userId, user.userId));
    expect(conn!.status).toBe('disconnected');

    const [row] = await h.db.select().from(expenses).where(eq(expenses.id, expense.id));
    expect(row!.notionPageId).toBe('page-kept');
  });

  it('sync-now debounces repeat calls within the window', async () => {
    const user = await h.asUser('notion-debounce@test.com');
    await connectViaOAuth(user.sessionToken);
    await user.put('/notion/connection', {
      databaseId: 'db-d',
      dataSourceId: 'ds-d',
      direction: 'both',
    });

    const first = await user.post('/notion/sync');
    const firstBody = (await first.json()) as { applied: number };

    const second = await user.post('/notion/sync');
    const secondBody = (await second.json()) as { applied: number };

    // The debounced repeat did not re-run the diff (no new applied count reported for it —
    // it echoes the still-fresh status from the first call rather than hitting Notion again).
    expect(second.status).toBe(200);
    expect(secondBody.applied).toBe(0);
    void firstBody;
  });

  // N+1 guards. Per-entry Notion calls and expense writes legitimately scale with N, so each
  // test varies only the thing under test and keeps everything else identical.
  const remoteProps = (description: string, category: string | null) => ({
    Expense: { title: [{ plain_text: description }] },
    Amount: { number: 5 },
    Currency: { select: { name: 'GBP' } },
    Date: { date: { start: '2026-09-10' } },
    ...(category ? { Category: { select: { name: category } } } : {}),
    'Paid with': { select: { name: 'card' } },
    Kind: { select: { name: 'variable' } },
    'Added via': { select: { name: 'notion' } },
  });
  const connect = async (email: string, direction: string) => {
    const user = await h.asUser(email);
    await connectViaOAuth(user.sessionToken);
    await user.put('/notion/connection', {
      databaseId: `db-${email}`,
      dataSourceId: `ds-${email}`,
      direction,
    });
    return user;
  };

  it('importing pages with a category costs the same queries as without (no per-row category lookup)', async () => {
    const measure = async (tag: string, category: string | null) => {
      const user = await connect(`notion-cat-${tag}@test.com`, 'from_notion');
      const pageIds: string[] = [];
      for (let i = 0; i < 5; i++) {
        const p = await h.notionFake.createPage('ds', remoteProps(`${tag} ${i}`, category));
        pageIds.push(p.id);
      }
      const before = h.queries();
      const body = (await (await user.post('/notion/sync')).json()) as { applied: number };
      const delta = h.queries() - before;
      expect(body.applied).toBe(5);
      for (const id of pageIds) await h.notionFake.archivePage(id);
      return delta;
    };
    const without = await measure('plain', null);
    const withCategory = await measure('cat', 'Groceries');
    // one category load for the whole pass, not one per row
    expect(withCategory).toBeLessThanOrEqual(without + 1);
  });

  it('recording sync conflicts costs the same queries for 1 conflict as for 5', async () => {
    const measure = async (n: number) => {
      const user = await connect(`notion-conflict-${n}@test.com`, 'to_notion');
      for (let i = 0; i < n; i++) {
        // Through the service, not POST /expenses: that route's 10 s debounced sync could run
        // inside the other measurement's window and add its queries to the count.
        const expense = await addExpense(user.userId, `Local ${n} ${i}`);
        // remote edited after the local row, content differs: a conflict the remote side wins,
        // which a to_notion-only connection records but does not apply.
        const page = await h.notionFake.createPage('ds', remoteProps(`Remote ${n} ${i}`, null));
        // Pinned later: stamped in the same millisecond as the expense, a tie goes to Desk.
        h.notionFake.setEditTime(page.id, '2099-01-01T00:00:00.000Z');
        await h.db
          .update(expensesTable)
          .set({ notionPageId: page.id })
          .where(eq(expensesTable.id, expense.id));
      }
      const before = h.queries();
      const body = (await (await user.post('/notion/sync')).json()) as { conflicts: number };
      const delta = h.queries() - before;
      expect(body.conflicts).toBe(n);
      return delta;
    };
    expect(await measure(5)).toBe(await measure(1));
  });

  it('applies a sync and writes expense_versions for created/updated rows', async () => {
    const user = await h.asUser('notion-sync-run@test.com');
    await connectViaOAuth(user.sessionToken);
    await user.put('/notion/connection', {
      databaseId: 'db-s',
      dataSourceId: 'ds-s',
      direction: 'both',
    });

    const expenseRes = await user.post('/expenses', {
      description: 'Groceries',
      amount: { minor: 1200, currency: 'GBP' },
      date: '2026-09-03',
      categoryId: null,
      paidWith: 'card',
      kind: 'variable',
    });
    const { expense } = (await expenseRes.json()) as { expense: { id: string } };

    const syncRes = await user.post('/notion/sync');
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as { applied: number };
    expect(syncBody.applied).toBeGreaterThan(0);

    const versionsRes = await user.get(`/expenses/${expense.id}/versions`);
    expect(versionsRes.status).toBe(200);
    const versionsBody = (await versionsRes.json()) as { versions: Array<{ source: string }> };
    expect(versionsBody.versions.length).toBeGreaterThan(0);
    expect(versionsBody.versions.some((v) => v.source === 'app')).toBe(true);

    const rows = await h.db
      .select()
      .from(expenseVersions)
      .where(eq(expenseVersions.expenseId, expense.id));
    expect(rows.length).toBeGreaterThan(0);
  });

  // Spec 005 BUG-007 (FR-007.1, SC-007.1): a row that fails on a database write shows nothing of
  // Drizzle's "Failed query: … params: …" (with the user's id in it). Since BUG-009 that failure
  // no longer stops the pass: the sync stays connected and counts the row as skipped.
  it('a row that fails on a database write is skipped, with no query or user id in the response', async () => {
    const user = await connect('notion-sync-dberror@test.com', 'from_notion');
    // Amount 0 passes the mapping but breaks expenses_amount_original_nonzero on insert.
    const page = await h.notionFake.createPage('ds', {
      ...remoteProps('Zero amount', null),
      Amount: { number: 0 },
    });
    const synced = (await (await user.post('/notion/sync')).json()) as {
      status: string;
      skipped: number;
      lastError: string | null;
    };
    await h.notionFake.archivePage(page.id);
    expect(synced.status).toBe('connected');
    expect(synced.skipped).toBeGreaterThanOrEqual(1);
    expect(synced.lastError).toMatch(
      /^(1 row|([2-9]|[1-9]\d+) rows) could not be applied and will be retried on the next sync\.$/,
    );
    expect(JSON.stringify(synced)).not.toMatch(
      new RegExp(`${user.userId}|Failed query|insert into`, 'i'),
    );
  });
});

// Spec 005 T032/T033 (BUG-001): token renewal, reconnect_needed and revoke-on-disconnect, against
// a service of the test's own so the clock and the Notion fetch are scriptable.
describe('Notion token renewal and revoke', () => {
  const box = createSecretBox(TEST_SECRET_BOX_KEY);
  const open = async (b: Uint8Array | null) =>
    box.open(new TextDecoder().decode(b ?? new Uint8Array()));

  function rig(wrap?: (next: typeof fetch) => typeof fetch, failEnqueue = false) {
    const clock = { t: new Date('2026-10-01T00:00:00Z') };
    const enqueued: string[] = [];
    const logged: Array<Record<string, unknown>> = [];
    const mock = createNotionMockApp(h.notionFake);
    const calls = { n: 0 };
    const real: typeof fetch = async (input, init) => {
      calls.n += 1;
      return mock.request(String(input).replace('https://notion.mock', ''), init);
    };
    const svc = createNotionService(
      h.db,
      box,
      {
        clientId: 'cid',
        clientSecret: 'csecret',
        appOrigin: 'https://app.test',
        apiBase: 'https://notion.mock',
        fetchImpl: wrap ? wrap(real) : real,
      },
      createExpensesService(h.db, createRatesService(h.db, new FakeRates()), {
        now: () => clock.t,
      }),
      { now: () => clock.t },
      async (name) => {
        if (failEnqueue) throw new Error('queue down');
        enqueued.push(name);
        return 'j';
      },
      { log: (e) => logged.push(e as unknown as Record<string, unknown>) },
    );
    return {
      svc,
      clock,
      calls,
      enqueued,
      logged,
      advance: () => {
        clock.t = new Date(clock.t.getTime() + 11_000);
      },
    };
  }

  async function connected(svc: ReturnType<typeof rig>['svc'], email: string, withRefresh = true) {
    const u = await h.asUser(email);
    await svc.connect(u.userId, {
      access_token: 'at-old',
      ...(withRefresh && { refresh_token: 'rt-old' }),
      workspace_id: 'w',
      workspace_name: 'W',
      bot_id: 'b',
    });
    await svc.setConnection(u.userId, {
      databaseId: 'd',
      dataSourceId: 'ds',
      direction: 'to_notion',
    });
    return u.userId;
  }

  it.each([
    ['success', null, true, 'disconnected'],
    ['a 500', 'server_error', true, 'disconnected'],
    ['a 401 without a refresh token', 'unauthorized', false, 'reconnect_needed'],
  ] as const)(
    'a disconnect during a sync that ends in %s stays disconnected and ends the sync loop',
    async (_label, failure, withRefresh, answer) => {
      let held!: () => void;
      let release!: () => void;
      const isHeld = new Promise<void>((r) => (held = r));
      const released = new Promise<void>((r) => (release = r));
      const { svc } = rig((next) => async (input, init) => {
        if (String(input).includes('/query')) {
          held();
          await released;
        }
        return next(input, init);
      });
      const id = await connected(svc, `notion-mid-${failure}@test.com`, withRefresh);
      if (failure) h.notionFake.failNextWith(failure);

      const sync = svc.syncNow(id);
      await isHeld;
      await svc.disconnectConnection(id);
      release();
      // jobs/notion-sync.ts queues the next run on any other answer.
      expect((await sync).status).toBe(answer);

      expect((await rowFor(id))!.status).toBe('disconnected');
    },
  );

  it('401 then a successful renewal: sync succeeds, both tokens replaced', async () => {
    const { svc } = rig();
    const id = await connected(svc, 'notion-renew-ok@test.com');
    h.notionFake.failNextWith('unauthorized');
    const res = await svc.syncNow(id);
    expect(res.status).toBe('connected');
    const row = await rowFor(id);
    expect(row!.status).toBe('connected');
    expect(await open(row!.accessTokenEnc)).toMatch(/^fake-notion-access-token-/);
    expect(await open(row!.refreshTokenEnc)).toMatch(/^fake-notion-refresh-token-/);
  });

  it('401 then a refused renewal: reconnect_needed, then no Notion calls at all', async () => {
    const { svc, calls, advance } = rig();
    const id = await connected(svc, 'notion-renew-refused@test.com');
    h.notionFake.failNextWith('unauthorized');
    h.notionFake.failNextWith('refresh_refused');
    expect((await svc.syncNow(id)).status).toBe('reconnect_needed');
    expect((await rowFor(id))!.status).toBe('reconnect_needed');

    advance();
    const before = calls.n;
    expect((await svc.syncNow(id)).status).toBe('reconnect_needed');
    expect(calls.n).toBe(before);

    // the debounced write trigger does nothing either
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    svc.triggerSyncSoon(id);
    await vi.advanceTimersByTimeAsync(11_000);
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 300));
    expect(calls.n).toBe(before);
  });

  it('legacy row without a refresh token: 401 goes straight to reconnect_needed', async () => {
    const { svc } = rig();
    const id = await connected(svc, 'notion-legacy@test.com', false);
    expect((await rowFor(id))!.refreshTokenEnc).toBeNull();
    h.notionFake.failNextWith('unauthorized');
    expect((await svc.syncNow(id)).status).toBe('reconnect_needed');
  });

  it('a transient 5xx is status error and the next sync retries; reconnect restores connected', async () => {
    let failOnce = true;
    const { svc, advance } = rig((next) => async (input, init) => {
      if (failOnce && String(input).includes('/query')) {
        failOnce = false;
        return new Response('{}', { status: 503 });
      }
      return next(input, init);
    });
    const id = await connected(svc, 'notion-transient@test.com');
    expect((await svc.syncNow(id)).status).toBe('error');
    advance();
    expect((await svc.syncNow(id)).status).toBe('connected');

    h.notionFake.failNextWith('unauthorized');
    h.notionFake.failNextWith('refresh_refused');
    advance();
    expect((await svc.syncNow(id)).status).toBe('reconnect_needed');
    await svc.connect(id, {
      access_token: 'at-new',
      refresh_token: 'rt-new',
      workspace_id: 'w',
      workspace_name: 'W',
      bot_id: 'b',
    });
    expect((await rowFor(id))!.status).toBe('connected');
  });

  // Code review 2026-11-27: the sync loop stops at reconnect_needed/disconnected, so a reconnect
  // to the same workspace (database kept) must start it again.
  it('reconnecting after reconnect_needed or disconnect schedules notion.sync again', async () => {
    const { svc, enqueued } = rig();
    const id = await connected(svc, 'notion-resume@test.com');
    const token = {
      access_token: 'at-new',
      refresh_token: 'rt-new',
      workspace_id: 'w',
      workspace_name: 'W',
      bot_id: 'b',
    };
    enqueued.length = 0;

    h.notionFake.failNextWith('unauthorized');
    h.notionFake.failNextWith('refresh_refused');
    expect((await svc.syncNow(id)).status).toBe('reconnect_needed');
    await svc.connect(id, token);
    expect(enqueued).toEqual(['notion.sync']);

    await svc.disconnectConnection(id);
    await svc.connect(id, token);
    expect(enqueued).toEqual(['notion.sync', 'notion.sync']);

    // already connected: the loop is still running, so no second one
    await svc.connect(id, token);
    expect(enqueued).toHaveLength(2);
  });

  it('a token exchange without a refresh token keeps the stored one', async () => {
    const { svc } = rig();
    const id = await connected(svc, 'notion-keep-rt@test.com');
    await svc.connect(id, {
      access_token: 'at-2',
      workspace_id: 'w',
      workspace_name: 'W',
      bot_id: 'b',
    });
    expect(await open((await rowFor(id))!.refreshTokenEnc)).toBe('rt-old');
  });

  it('a refused renewal during a database call is a 409 conflict, logged as notion.databases', async () => {
    const { svc, logged } = rig();
    const id = await connected(svc, 'notion-db-refused@test.com');
    h.notionFake.failNextWith('unauthorized');
    h.notionFake.failNextWith('refresh_refused');
    await expect(svc.listDatabases(id)).rejects.toMatchObject({ code: 'conflict', status: 409 });
    expect((await rowFor(id))!.status).toBe('reconnect_needed');
    expect(logged.find((e) => e.outcome === 'access_refused')?.event).toBe('notion.databases');

    h.notionFake.failNextWith('unauthorized');
    h.notionFake.failNextWith('refresh_refused');
    await expect(svc.createDatabase(id, 'both')).rejects.toMatchObject({ status: 409 });
  });

  it('a Notion 403/404/5xx on a database call logs exactly one notion.databases line with only the code', async () => {
    for (const [kind, code] of [
      ['forbidden', 'http_403'],
      ['not_found', 'http_404'],
      ['server_error', 'http_500'],
    ] as const) {
      const { svc, logged } = rig();
      const id = await connected(svc, `notion-log-${kind}@test.com`);
      logged.length = 0;
      h.notionFake.failNextWith(kind);
      await expect(svc.listDatabases(id)).rejects.toBeDefined();
      const lines = logged.filter((e) => e.event === 'notion.databases');
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ notionError: code, hashedUserId: expect.any(String) });
      const text = JSON.stringify(lines[0]);
      expect(text).not.toContain(id);
      expect(text).not.toContain('at-old');
    }
  });

  it('createDatabase as the first link enqueues notion.sync, after the table is created', async () => {
    const { svc, enqueued } = rig();
    const u = await h.asUser('notion-create-enqueue@test.com');
    await svc.connect(u.userId, {
      access_token: 'at',
      refresh_token: 'rt',
      workspace_id: 'w',
      workspace_name: 'W',
      bot_id: 'b',
    });
    enqueued.length = 0;
    await svc.createDatabase(u.userId, 'both');
    expect(enqueued).toEqual(['notion.sync']);
    expect((await rowFor(u.userId))!.databaseId).toBeTruthy();
  });

  it('listDatabases reports truncated when the search still has more pages after the cap', async () => {
    const { svc } = rig((next) => async (input, init) => {
      const res = await next(input, init);
      if (!String(input).endsWith('/search')) return res;
      return Response.json({ ...((await res.json()) as object), next_cursor: 'more' });
    });
    const id = await connected(svc, 'notion-truncated-svc@test.com');
    expect((await svc.listDatabases(id)).truncated).toBe(true);
  });

  // PR #52 D4: Notion created the table but storing the link failed: one log line, no ids.
  it('createDatabase logs create_unlinked once when storing the link fails', async () => {
    const { svc, logged } = rig(undefined, true);
    const u = await h.asUser('notion-create-unlinked@test.com');
    await svc.connect(u.userId, {
      access_token: 'at',
      refresh_token: 'rt',
      workspace_id: 'w',
      workspace_name: 'W',
      bot_id: 'b',
    });
    logged.length = 0;
    await expect(svc.createDatabase(u.userId, 'both')).rejects.toBeDefined();
    const lines = logged.filter((e) => e.event === 'notion.databases');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      outcome: 'create_unlinked',
      hashedUserId: expect.any(String),
    });
    expect(JSON.stringify(logged)).not.toContain(u.userId);
  });

  // PR #52 D5: a failed sync write logs the error name and SQLSTATE, never the message.
  it('a row that fails on a database write logs one line with errorKind and no user id', async () => {
    const { svc, logged, advance } = rig();
    const id = await connected(svc, 'notion-sync-errorkind@test.com');
    await h.db
      .update(notionConnections)
      .set({ direction: 'from_notion' })
      .where(eq(notionConnections.userId, id));
    const page = await h.notionFake.createPage('ds', {
      Expense: { title: [{ plain_text: 'Zero' }] },
      Amount: { number: 0 },
      Currency: { select: { name: 'GBP' } },
      Date: { date: { start: '2026-09-10' } },
      'Paid with': { select: { name: 'card' } },
      Kind: { select: { name: 'variable' } },
      'Added via': { select: { name: 'notion' } },
    });
    logged.length = 0;
    try {
      expect((await svc.syncNow(id)).status).toBe('connected');
    } finally {
      await h.notionFake.archivePage(page.id);
    }
    const lines = logged.filter((e) => e.event === 'notion.sync' && e.outcome === 'row_failed');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.errorKind).toMatch(/^\w+:23514$/);
    expect(lines[0]).toMatchObject({ pageId: page.id, op: 'create' });
    expect(JSON.stringify(logged)).not.toContain(id);
    // A failed row is visible on the connection (still connected), and a clean pass clears it.
    const failedConn = await rowFor(id);
    expect(failedConn!.status).toBe('connected');
    expect(failedConn!.lastError).toBe(
      '1 row could not be applied and will be retried on the next sync.',
    );
    advance();
    expect((await svc.syncNow(id)).status).toBe('connected');
    expect((await rowFor(id))!.lastError).toBeNull();
  });

  // BUG-007 still holds for a failure outside the per-row loop: the pass stops with a fixed
  // message, and neither the stored error nor the log carries the query or the user id.
  it('a sync that fails outside a row stores a fixed message and logs no query or user id', async () => {
    const { svc, logged } = rig();
    const id = await connected(svc, 'notion-sync-pass-fails@test.com');
    await h.db
      .update(notionConnections)
      .set({ direction: 'to_notion' })
      .where(eq(notionConnections.userId, id));
    await addExpense(id, 'Pushed');
    // The version write after a page is created sits outside the per-row loop.
    const insert = vi.spyOn(h.db, 'insert').mockImplementation(() => {
      throw new Error(`Failed query: insert into "expense_versions" params: ${id}`);
    });
    logged.length = 0;
    try {
      expect((await svc.syncNow(id)).status).toBe('error');
    } finally {
      insert.mockRestore();
    }
    const [conn] = await h.db
      .select()
      .from(notionConnections)
      .where(eq(notionConnections.userId, id));
    expect(conn!.lastError).toBe('An unexpected error stopped the sync.');
    const lines = logged.filter((e) => e.event === 'notion.sync' && e.outcome === 'failed');
    expect(lines).toHaveLength(1);
    expect(JSON.stringify([conn!.lastError, logged])).not.toMatch(new RegExp(`${id}|Failed query`));
  });

  // PR #49 review: a new workspace's database can't hold the old workspace's pages.
  it('connecting a different workspace clears every expense link to the old one', async () => {
    const { svc } = rig();
    const u = await h.asUser('notion-new-workspace@test.com');
    const token = { access_token: 'at', refresh_token: 'rt', workspace_name: 'W', bot_id: 'b' };
    await svc.connect(u.userId, { ...token, workspace_id: 'w1' });
    await svc.setConnection(u.userId, { databaseId: 'd1', dataSourceId: 'ds1', direction: 'both' });
    const res = await u.post('/expenses', {
      description: 'Tea',
      amount: { minor: 250, currency: 'GBP' },
      date: '2026-09-03',
      categoryId: null,
      paidWith: 'card',
      kind: 'variable',
    });
    const { expense } = (await res.json()) as { expense: { id: string } };
    await h.db
      .update(expensesTable)
      .set({ notionPageId: 'page-w1', notionLastEditedAt: new Date() })
      .where(eq(expensesTable.id, expense.id));

    await svc.connect(u.userId, { ...token, workspace_id: 'w2' });
    const [row] = await h.db.select().from(expensesTable).where(eq(expensesTable.id, expense.id));
    expect(row!.notionPageId).toBeNull();
    expect(row!.notionLastEditedAt).toBeNull();
  });

  // PR #49 review: the three withFreshToken branches a concurrent renewal can reach.
  describe('renewal races', () => {
    const seal = async (t: string) => new TextEncoder().encode(await box.seal(t));
    /** Rig whose renewal call first runs `onRefresh` (e.g. another process renewing). */
    function raceRig(onRefresh: () => Promise<void>) {
      const auth: string[] = [];
      const r = rig((next) => async (input, init) => {
        if (String(input).includes('/oauth/token')) await onRefresh();
        else auth.push(new Headers(init?.headers).get('authorization') ?? '');
        return next(input, init);
      });
      return { ...r, auth };
    }
    let id = '';
    const otherProcessRenews = async () => {
      await h.db
        .update(notionConnections)
        .set({ accessTokenEnc: await seal('at-other'), refreshTokenEnc: await seal('rt-other') })
        .where(eq(notionConnections.userId, id));
    };

    it('another process renewed first: its stored token is used, nothing overwritten', async () => {
      const { svc, auth } = raceRig(otherProcessRenews);
      id = await connected(svc, 'notion-race-cas@test.com');
      h.notionFake.failNextWith('unauthorized');
      expect((await svc.syncNow(id)).status).toBe('connected');
      expect(auth.at(-1)).toBe('Bearer at-other');
      expect(await open((await rowFor(id))!.refreshTokenEnc)).toBe('rt-other');
    });

    it('renewal refused because another process spent the token: retried, still connected', async () => {
      const { svc, auth } = raceRig(otherProcessRenews);
      id = await connected(svc, 'notion-race-refused@test.com');
      h.notionFake.failNextWith('unauthorized');
      h.notionFake.failNextWith('refresh_refused');
      expect((await svc.syncNow(id)).status).toBe('connected');
      expect(auth.at(-1)).toBe('Bearer at-other');
      expect((await rowFor(id))!.status).toBe('connected');
    });

    it('renewal succeeds but the retry is refused too: reconnect_needed', async () => {
      const { svc } = raceRig(async () => h.notionFake.failNextWith('unauthorized'));
      id = await connected(svc, 'notion-race-retry401@test.com');
      h.notionFake.failNextWith('unauthorized');
      expect((await svc.syncNow(id)).status).toBe('reconnect_needed');
      expect((await rowFor(id))!.status).toBe('reconnect_needed');
    });
  });

  it('SC-001.4: the job reschedules within 5 minutes, and refused renewal flags the same run', async () => {
    const { svc, clock } = rig();
    const id = await connected(svc, 'notion-job@test.com');
    const scheduled: Array<{ runAfter?: Date | undefined }> = [];
    const job = notionSyncJob({
      notion: svc,
      clock: { now: () => clock.t },
      enqueue: async (_n, _p, opts) => {
        scheduled.push({ runAfter: opts?.runAfter });
        return 'j';
      },
    });
    await job({ userId: id }, { updateProgress: async () => {} });
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]!.runAfter!.getTime() - clock.t.getTime()).toBeLessThanOrEqual(5 * 60_000);

    clock.t = new Date(clock.t.getTime() + 11_000);
    h.notionFake.failNextWith('unauthorized');
    h.notionFake.failNextWith('refresh_refused');
    await job({ userId: id }, { updateProgress: async () => {} });
    expect((await rowFor(id))!.status).toBe('reconnect_needed');
    expect(scheduled).toHaveLength(1); // nothing rescheduled for reconnect_needed
  });

  it('DELETE /notion/connection revokes at Notion and clears both tokens, even if revoke fails', async () => {
    const { svc } = rig();
    const id = await connected(svc, 'notion-revoke-ok@test.com');
    h.notionFake.revoked.length = 0;
    await svc.disconnectConnection(id);
    expect(h.notionFake.revoked).toEqual(['at-old']);
    let row = await rowFor(id);
    expect(row!.status).toBe('disconnected');
    expect(row!.accessTokenEnc.length).toBe(0);
    expect(row!.refreshTokenEnc).toBeNull();

    const id2 = await connected(svc, 'notion-revoke-500@test.com');
    h.notionFake.failNextWith('revoke_error');
    await svc.disconnectConnection(id2);
    row = await rowFor(id2);
    expect(row!.accessTokenEnc.length).toBe(0);
    expect(row!.refreshTokenEnc).toBeNull();
  });

  it('a revoke that never answers is abandoned after 5 s and the tokens are still cleared', async () => {
    const { svc } = rig(
      (next) => (input, init) =>
        String(input).includes('/oauth/revoke')
          ? new Promise<Response>((_res, rej) =>
              init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))),
            )
          : next(input, init),
    );
    const id = await connected(svc, 'notion-revoke-hang@test.com');
    await svc.disconnectConnection(id);
    expect((await rowFor(id))!.accessTokenEnc.length).toBe(0);
  }, 15_000);

  it('DELETE /me revokes at Notion first and still deletes the account when revoke fails', async () => {
    for (const fail of [false, true]) {
      const u = await h.asUser(`notion-me-${fail}@test.com`);
      await connectViaOAuth(u.sessionToken);
      h.notionFake.revoked.length = 0;
      if (fail) h.notionFake.failNextWith('revoke_error');
      const res = await u.delete('/me', { password: 'test-password' });
      expect(res.status).toBe(204);
      expect(h.notionFake.revoked).toEqual(['fake-notion-access-token']);
      expect(await rowFor(u.userId)).toBeUndefined();
    }
  });
});

// Spec 005 BUG-009: a row Notion holds is never lost to the cursor, a lost link is rebuilt from
// the Expense ID, and a settled pair is not written again.
describe('Notion sync cursor and relinking (BUG-009)', () => {
  const MIN = 60_000;
  const T0 = new Date('2026-09-18T10:00:00Z');
  const at = (ms: number) => new Date(T0.getTime() + ms);

  // Notion hands back plain_text for what it stores; the fake keeps what it was given, so pages
  // here are written the way Notion would return them.
  const page = (description: string, expenseId?: string) => ({
    Expense: { title: [{ plain_text: description, text: { content: description } }] },
    Amount: { number: 5 },
    Currency: { select: { name: 'GBP' } },
    Date: { date: { start: '2026-09-10' } },
    'Paid with': { select: { name: 'Card' } },
    Kind: { select: { name: 'Variable' } },
    'Added via': { select: { name: 'Notion' } },
    ...(expenseId
      ? { 'Expense ID': { rich_text: [{ plain_text: expenseId, text: { content: expenseId } }] } }
      : {}),
  });

  const connectBoth = async (email: string) => {
    const user = await h.asUser(email);
    await connectViaOAuth(user.sessionToken);
    await user.put('/notion/connection', {
      databaseId: `db-${email}`,
      dataSourceId: `ds-${email}`,
      direction: 'both',
    });
    return user;
  };
  const syncAt = async (user: Awaited<ReturnType<typeof connectBoth>>, when: Date) => {
    h.clock.set(when);
    const res = await user.post('/notion/sync');
    expect(res.status).toBe(200);
    return (await res.json()) as { applied: number; skipped: number };
  };
  const descriptions = async (user: Awaited<ReturnType<typeof connectBoth>>) => {
    const body = (await (await user.get('/expenses?month=2026-09')).json()) as {
      items?: Array<{ description: string }>;
      expenses?: Array<{ description: string }>;
    };
    return (body.items ?? body.expenses ?? []).map((e) => e.description);
  };

  it('imports pages edited a minute before the last sync finished, one or ten (SC-009.1)', async () => {
    const user = await connectBoth('notion-late-rows@test.com');
    await syncAt(user, T0);
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
      const p = await h.notionFake.createPage('ds', page(`Late ${i}`));
      h.notionFake.setEditTime(p.id, at(-MIN).toISOString());
      ids.push(p.id);
    }
    await syncAt(user, at(MIN));
    const seen = await descriptions(user);
    for (let i = 0; i < 10; i++) expect(seen).toContain(`Late ${i}`);
    for (const id of ids) await h.notionFake.archivePage(id);
  });

  it('stores the cursor as the pass start minus two minutes, and lastSyncAt as the finish time', async () => {
    const user = await connectBoth('notion-cursor@test.com');
    await syncAt(user, T0);
    const row = await rowFor(user.userId);
    expect(row!.cursor!.getTime()).toBe(T0.getTime() - 2 * MIN);
    expect(row!.lastSyncAt!.getTime()).toBe(T0.getTime());
  });

  it('re-links an expense whose notion_page_id was cleared by its Expense ID, with no new page or expense', async () => {
    const user = await connectBoth('notion-relink@test.com');
    const expense = await addExpense(user.userId, 'Relink me');
    await syncAt(user, T0);
    const [linked] = await h.db
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.id, expense.id));
    const pageId = linked!.notionPageId!;
    expect(pageId).toBeTruthy();
    await h.notionFake.updatePage(pageId, page('Relink me', expense.id));
    await h.db
      .update(expensesTable)
      .set({ notionPageId: null })
      .where(eq(expensesTable.id, expense.id));

    const created = vi.spyOn(h.notionFake, 'createPage');
    await syncAt(user, at(MIN));
    expect(created).not.toHaveBeenCalled();
    created.mockRestore();

    const [after] = await h.db.select().from(expensesTable).where(eq(expensesTable.id, expense.id));
    expect(after!.notionPageId).toBe(pageId);
    const all = await h.db
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.userId, user.userId));
    // (pages other tests left in the shared fake may be imported; none may copy this one)
    expect(all.filter((e) => e.description === 'Relink me')).toHaveLength(1);
    const versions = await h.db
      .select()
      .from(expenseVersions)
      .where(eq(expenseVersions.expenseId, expense.id));
    expect(
      versions.some(
        (v) =>
          v.source === 'notion' &&
          (v.snapshot as { relinkedPageId?: string }).relinkedPageId === pageId,
      ),
    ).toBe(true);
    await h.notionFake.archivePage(pageId);
  });

  it('settles a relinked expense whose page differs: the newer side wins, no new page or expense', async () => {
    const user = await connectBoth('notion-relink-differs@test.com');
    const expense = await addExpense(user.userId, 'Differs');
    await syncAt(user, T0);
    const [linked] = await h.db
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.id, expense.id));
    const pageId = linked!.notionPageId!;
    // Notion holds 5.00 and was edited last; Desk still holds 9.00. Link and cursor both lost.
    await h.notionFake.updatePage(pageId, page('Differs', expense.id));
    h.notionFake.setEditTime(pageId, '2099-01-01T00:00:00.000Z');
    await h.db
      .update(expensesTable)
      .set({ notionPageId: null })
      .where(eq(expensesTable.id, expense.id));
    await h.db
      .update(notionConnections)
      .set({ cursor: null })
      .where(eq(notionConnections.userId, user.userId));

    const created = vi.spyOn(h.notionFake, 'createPage');
    await syncAt(user, at(MIN));
    expect(created).not.toHaveBeenCalled();
    created.mockRestore();

    const [after] = await h.db.select().from(expensesTable).where(eq(expensesTable.id, expense.id));
    expect(after!.notionPageId).toBe(pageId);
    expect(after!.amountOriginal).toBe(500);
    const all = await h.db
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.userId, user.userId));
    expect(all.filter((e) => e.description === 'Differs')).toHaveLength(1);
    await h.notionFake.archivePage(pageId);
  });

  it('one row whose import throws does not stop the pass: the good row imports, status stays connected, the cursor advances', async () => {
    const user = await connectBoth('notion-bad-row@test.com');
    const bad = await h.notionFake.createPage('ds', {
      ...page('Bad date'),
      Date: { date: { start: '2026-13-45' } }, // maps fine, Postgres refuses it on insert
    });
    const good = await h.notionFake.createPage('ds', page('Good row'));
    const res = await (async () => {
      h.clock.set(T0);
      const r = await user.post('/notion/sync');
      expect(r.status).toBe(200);
      return (await r.json()) as { status: string; skipped: number };
    })();
    expect(res.status).toBe('connected');
    expect(res.skipped).toBeGreaterThanOrEqual(1); // other tests' pages may linger in the shared fake
    const seen = await descriptions(user);
    expect(seen).toContain('Good row');
    expect(seen).not.toContain('Bad date');
    const row = await rowFor(user.userId);
    expect(row!.status).toBe('connected');
    expect(row!.cursor!.getTime()).toBe(T0.getTime() - 2 * MIN);
    await h.notionFake.archivePage(bad.id);
    await h.notionFake.archivePage(good.id);
  });

  it('an import whose link write fails leaves one linked expense after the next pass, not a duplicate', async () => {
    const user = await connectBoth('notion-import-link-fails@test.com');
    const p = await h.notionFake.createPage('ds', page('Imported once'));
    // Every write to the expenses table throws during the first pass (so a page another test
    // left in the shared fake can't absorb it): on the old code that is the link update that
    // followed the create; the create path itself must not need one.
    const realUpdate = h.db.update.bind(h.db) as (t: unknown) => unknown;
    const spy = vi.spyOn(h.db, 'update').mockImplementation(((t: unknown) => {
      if (t === expensesTable) {
        throw new Error('link write failed');
      }
      return realUpdate(t);
    }) as never);
    try {
      await syncAt(user, T0);
    } finally {
      spy.mockRestore();
    }
    await syncAt(user, at(MIN));
    const rows = (
      await h.db.select().from(expensesTable).where(eq(expensesTable.userId, user.userId))
    ).filter((e) => e.description === 'Imported once');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.notionPageId).toBe(p.id);
    await h.notionFake.archivePage(p.id);
  });

  it('a linked expense whose Notion page becomes invalid is kept, not deleted (BUG-009)', async () => {
    const user = await connectBoth('notion-invalid-page@test.com');
    const expense = await addExpense(user.userId, 'Keep me');
    await syncAt(user, T0);
    const [linked] = await h.db
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.id, expense.id));
    const pageId = linked!.notionPageId!;
    expect(pageId).toBeTruthy();
    await h.notionFake.updatePage(pageId, { Currency: { select: { name: 'ZZZ' } } });
    const res = await syncAt(user, at(MIN));
    expect(res.skipped).toBeGreaterThanOrEqual(1);
    const [after] = await h.db.select().from(expensesTable).where(eq(expensesTable.id, expense.id));
    expect(after!.deletedAt).toBeNull();
    await h.notionFake.archivePage(pageId);
  });

  it('relinks an expense that Desk edited after the page: Desk wins, the page is updated, no new page or expense', async () => {
    const user = await connectBoth('notion-relink-desk-newer@test.com');
    const expense = await addExpense(user.userId, 'Desk newer');
    await syncAt(user, T0);
    const [linked] = await h.db
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.id, expense.id));
    const pageId = linked!.notionPageId!;
    // Notion holds 5.00; Desk holds 9.00 and was edited after the page. Link and cursor lost.
    await h.notionFake.updatePage(pageId, page('Desk newer', expense.id));
    await h.db
      .update(expensesTable)
      .set({ notionPageId: null, updatedAt: new Date('2099-01-01T00:00:00.000Z') })
      .where(eq(expensesTable.id, expense.id));
    await h.db
      .update(notionConnections)
      .set({ cursor: null })
      .where(eq(notionConnections.userId, user.userId));

    const created = vi.spyOn(h.notionFake, 'createPage');
    const updated = vi.spyOn(h.notionFake, 'updatePage');
    await syncAt(user, at(MIN));
    expect(created).not.toHaveBeenCalled();
    expect(updated.mock.calls.map(([id]) => id)).toContain(pageId);
    created.mockRestore();
    updated.mockRestore();

    const [after] = await h.db.select().from(expensesTable).where(eq(expensesTable.id, expense.id));
    expect(after!.notionPageId).toBe(pageId);
    expect(after!.amountOriginal).toBe(900);
    const all = await h.db
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.userId, user.userId));
    expect(all.filter((e) => e.description === 'Desk newer')).toHaveLength(1);
    await h.notionFake.archivePage(pageId);
  });

  it('a Notion category Desk does not have is written to neither side, pass after pass (SC-009.2)', async () => {
    for (const direction of ['from_notion', 'both'] as const) {
      const user = await connectBoth(`notion-unknown-cat-${direction}@test.com`);
      await h.db
        .update(notionConnections)
        .set({ direction })
        .where(eq(notionConnections.userId, user.userId));
      const p = await h.notionFake.createPage('ds', {
        ...page(`Unknown category ${direction}`),
        Category: { select: { name: 'Not a Desk category' } },
      });
      h.notionFake.setEditTime(p.id, at(-60 * MIN).toISOString());
      await syncAt(user, T0);
      const [imported] = await h.db
        .select()
        .from(expensesTable)
        .where(eq(expensesTable.notionPageId, p.id));
      // Desk files it under one of its own categories; Notion keeps its name.
      const [groceries] = await h.db
        .insert(categoriesTable)
        .values({ userId: user.userId, name: 'Groceries', colour: '#2c7452' })
        .returning();
      await h.db
        .update(expensesTable)
        // updatedAt as at the import (create stamps the database's real clock, not the test's).
        .set({ categoryId: groceries!.id, updatedAt: T0 })
        .where(eq(expensesTable.id, imported!.id));
      const versionsOf = async () =>
        (
          await h.db
            .select()
            .from(expenseVersions)
            .where(eq(expenseVersions.expenseId, imported!.id))
        ).length;
      const before = await versionsOf();
      const updated = vi.spyOn(h.notionFake, 'updatePage');
      for (const m of [10, 20, 30, 40]) await syncAt(user, at(m * MIN));
      expect(
        updated.mock.calls.filter(([id]) => id === p.id),
        direction,
      ).toHaveLength(0);
      updated.mockRestore();
      expect(await versionsOf(), direction).toBe(before);
      const [row] = await h.db
        .select()
        .from(expensesTable)
        .where(eq(expensesTable.id, imported!.id));
      expect(row!.categoryId, direction).toBe(groceries!.id);

      // Case 1: an edit made in Notion keeps the unknown category name; Desk keeps its category.
      await h.notionFake.updatePage(p.id, {
        Expense: {
          title: [{ plain_text: 'Edited in Notion', text: { content: 'Edited in Notion' } }],
        },
      });
      h.notionFake.setEditTime(p.id, at(50 * MIN).toISOString());
      await syncAt(user, at(60 * MIN));
      const [afterNotionEdit] = await h.db
        .select()
        .from(expensesTable)
        .where(eq(expensesTable.id, imported!.id));
      expect(afterNotionEdit!.description, direction).toBe('Edited in Notion');
      expect(afterNotionEdit!.categoryId, direction).toBe(groceries!.id);

      // Case 2 (both only): once Desk edits the row, Desk's whole row is pushed, category
      // included, so Notion's unknown name is replaced by Desk's.
      if (direction === 'both') {
        const edits = createExpensesService(h.db, createRatesService(h.db, new FakeRates()), {
          now: () => at(70 * MIN),
        });
        await edits.patch(user.userId, 'GBP', imported!.id, { description: 'Edited in Desk' });
        const pushed = vi.spyOn(h.notionFake, 'updatePage');
        await syncAt(user, at(80 * MIN));
        const sent = pushed.mock.calls.filter(([id]) => id === p.id);
        pushed.mockRestore();
        expect(sent).toHaveLength(1);
        expect(JSON.stringify(sent[0]![1])).toContain('Groceries');
        expect(JSON.stringify(sent[0]![1])).not.toContain('Not a Desk category');
      }
      await h.notionFake.archivePage(p.id);
    }
  });

  it('two syncs in a row: the second writes 0 pages, 0 expense updates and 0 versions (SC-009.2)', async () => {
    const user = await connectBoth('notion-settled@test.com');
    const expense = await addExpense(user.userId, 'Settled');
    const remote = await h.notionFake.createPage('ds', page('From Notion'));
    await syncAt(user, T0);
    const [linked] = await h.db
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.id, expense.id));
    await h.notionFake.updatePage(linked!.notionPageId!, page('Settled', expense.id));
    await syncAt(user, at(MIN)); // settles anything the first pass left
    const snapshot = async () =>
      (await h.db.select().from(expensesTable).where(eq(expensesTable.userId, user.userId)))
        .map((e) => `${e.id}${e.updatedAt.toISOString()}`)
        .sort();
    const versions = async () =>
      (await h.db.select().from(expenseVersions).where(eq(expenseVersions.userId, user.userId)))
        .length;
    const before = { rows: await snapshot(), versions: await versions() };

    const writes = [
      vi.spyOn(h.notionFake, 'createPage'),
      vi.spyOn(h.notionFake, 'updatePage'),
      vi.spyOn(h.notionFake, 'archivePage'),
    ];
    const second = await syncAt(user, at(2 * MIN));
    expect(second.applied).toBe(0);
    for (const w of writes) {
      expect(w).not.toHaveBeenCalled();
      w.mockRestore();
    }
    expect(await snapshot()).toEqual(before.rows);
    expect(await versions()).toBe(before.versions);
    await h.notionFake.archivePage(remote.id);
    await h.notionFake.archivePage(linked!.notionPageId!);
  });

  it('applies an edit made in the minute the last sync finished to a row Desk has not changed since', async () => {
    const user = await connectBoth('notion-edit-window@test.com');
    const expense = await addExpense(user.userId, 'Before edit');
    await syncAt(user, T0);
    const [linked] = await h.db
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.id, expense.id));
    const pageId = linked!.notionPageId!;
    await h.db
      .update(expensesTable)
      .set({ updatedAt: at(-60 * MIN) })
      .where(eq(expensesTable.id, expense.id));
    await h.notionFake.updatePage(pageId, page('After edit', expense.id));
    h.notionFake.setEditTime(pageId, at(-30_000).toISOString());

    await syncAt(user, at(MIN));
    const [after] = await h.db.select().from(expensesTable).where(eq(expensesTable.id, expense.id));
    expect(after!.description).toBe('After edit');
    await h.notionFake.archivePage(pageId);
  });

  it("ownership: a page naming user B's expense id in user A's table imports as a new row for A and leaves B's expense alone", async () => {
    const a = await connectBoth('notion-own-a@test.com');
    const b = await h.asUser('notion-own-b@test.com');
    const bExpense = await addExpense(b.userId, 'B private');
    const [bBefore] = await h.db
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.id, bExpense.id));
    expect(bBefore!.notionPageId).toBeNull();

    const p = await h.notionFake.createPage('ds', page('Foreign id', bExpense.id));
    await syncAt(a, T0);

    const aRows = await h.db.select().from(expensesTable).where(eq(expensesTable.userId, a.userId));
    expect(aRows.filter((e) => e.description === 'Foreign id')).toHaveLength(1);
    expect(aRows.some((e) => e.id === bExpense.id)).toBe(false);
    const [bAfter] = await h.db
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.id, bExpense.id));
    expect(bAfter!.notionPageId).toBeNull();
    expect(bAfter!.updatedAt.toISOString()).toBe(bBefore!.updatedAt.toISOString());
    expect(bAfter!.description).toBe('B private');
    await h.notionFake.archivePage(p.id);
  });
});

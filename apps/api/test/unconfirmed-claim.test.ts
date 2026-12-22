import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  captureTokens,
  connectedAccounts,
  emailTokens,
  expenses,
  jobs,
  notionConnections,
  users,
} from '@desk/db';
import { startHarness, type Harness } from './harness.js';
import { SESSION_COOKIE } from '../src/middleware/session.js';

// An account whose address was never confirmed belongs to whoever proves they own the address.

const FIRST_PASSWORD = 'first-long-password-1';
const NEW_PASSWORD = 'brand-new-password-456';
const JSON_HEADERS = {
  'content-type': 'application/json',
  'x-csrf-token': 'x',
  cookie: '__Host-desk_csrf=x',
};

describe('unconfirmed accounts', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness(undefined, { registerIpLimitPerHour: 100, withJobs: true });
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  /** `cookies` is what this browser holds besides the CSRF cookie. */
  function post(path: string, body: unknown, cookies = ''): Promise<Response> | Response {
    return h.app.request(path, {
      method: 'POST',
      headers: {
        ...JSON_HEADERS,
        cookie: JSON_HEADERS.cookie + (cookies ? `; ${cookies}` : ''),
      },
      body: JSON.stringify(body),
    });
  }

  const login = (email: string, password: string) => post('/auth/login', { email, password });

  /** The token in the last mail sent to `email`. */
  function mailedToken(email: string): string {
    const html = h.mailer.sent.filter((m) => m.to === email).pop()!.html;
    return new URL(html.match(/href="([^"]+)"/)![1]!).searchParams.get('token')!;
  }

  /** Registers `email`, signs in without confirming it, and adds an expense and one of each connection. */
  async function registerAndUse(email: string) {
    const registered = await post('/auth/register', {
      email,
      password: FIRST_PASSWORD,
      defaultCurrency: 'GBP',
      timeZone: 'UTC',
    });
    expect(registered.status).toBe(202);
    const user = await h.asUser(email);
    const { categories } = (await (await user.get('/categories')).json()) as {
      categories: { id: string }[];
    };
    const expense = await user.post('/expenses', {
      description: 'Kept',
      amount: { minor: 500, currency: 'GBP' },
      date: '2026-09-05',
      categoryId: categories[0]!.id,
      paidWith: 'card',
      kind: 'variable',
    });
    expect(expense.status).toBe(201);
    const { secret } = (await (await user.post('/capture/tokens/generic/rotate')).json()) as {
      secret: string;
    };
    await h.db.insert(notionConnections).values({
      userId: user.userId,
      workspaceId: 'w',
      workspaceName: 'W',
      botId: 'b',
      accessTokenEnc: new Uint8Array([1]),
      refreshTokenEnc: new Uint8Array([2]),
      direction: 'both',
      status: 'connected',
    });
    await h.db.insert(connectedAccounts).values({
      userId: user.userId,
      provider: 'google',
      address: email,
      label: 'Calendar',
      credentialEnc: new Uint8Array([1]),
      status: 'connected',
      nextRefreshAt: new Date(),
    });
    return { user, secret };
  }

  async function connectionCounts(userId: string) {
    const [notion, accounts, capture] = await Promise.all([
      h.db.select().from(notionConnections).where(eq(notionConnections.userId, userId)),
      h.db.select().from(connectedAccounts).where(eq(connectedAccounts.userId, userId)),
      h.db.select().from(captureTokens).where(eq(captureTokens.userId, userId)),
    ]);
    return {
      notion: notion.filter((n) => n.status !== 'disconnected').length,
      accounts: accounts.length,
      capture: capture.length,
    };
  }

  async function resetPassword(email: string): Promise<Response> {
    expect((await post('/auth/password/forgot', { email })).status).toBe(202);
    return post('/auth/password/reset', { token: mailedToken(email), password: NEW_PASSWORD });
  }

  it('a password reset confirms the address, keeps the data and drops earlier connections', async () => {
    const email = 'reset-unconfirmed@example.com';
    const { user, secret } = await registerAndUse(email);

    expect((await resetPassword(email)).status).toBe(204);

    expect(await connectionCounts(user.userId)).toEqual({ notion: 0, accounts: 0, capture: 0 });
    const notion = await h.db
      .select()
      .from(notionConnections)
      .where(eq(notionConnections.userId, user.userId));
    expect(notion).toHaveLength(1);
    expect(notion[0]!.status).toBe('disconnected');
    expect(notion[0]!.accessTokenEnc).toHaveLength(0);
    expect(notion[0]!.refreshTokenEnc).toBeNull();
    expect(notion[0]!.workspaceName).toBe('');
    const hook = await h.app.request(`/hooks/generic/${secret}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount: '1.00', currency: 'GBP', description: 'x' }),
    });
    expect(hook.status).toBe(404);
    expect((await user.get('/me')).status).toBe(401);
    expect((await login(email, FIRST_PASSWORD)).status).toBe(401);
    expect(
      await h.db.select().from(emailTokens).where(eq(emailTokens.userId, user.userId)),
    ).toHaveLength(0);

    const [row] = await h.db.select().from(users).where(eq(users.id, user.userId));
    expect(row!.emailVerifiedAt).not.toBeNull();
    expect((await login(email, NEW_PASSWORD)).status).toBe(200);
    expect(await h.db.select().from(expenses).where(eq(expenses.userId, user.userId))).toHaveLength(
      1,
    );
  });

  it('a password reset on a confirmed account keeps its connections', async () => {
    const email = 'reset-confirmed@example.com';
    const { user } = await registerAndUse(email);
    await h.db.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, user.userId));

    expect((await resetPassword(email)).status).toBe(204);

    expect(await connectionCounts(user.userId)).toEqual({ notion: 1, accounts: 1, capture: 1 });
    expect((await login(email, NEW_PASSWORD)).status).toBe(200);
  });

  it('a takeover cancels sync and panel jobs but keeps a queued currency change', async () => {
    const email = 'reset-jobs@example.com';
    const { user } = await registerAndUse(email);
    await h.db.delete(jobs).where(eq(jobs.userId, user.userId));
    await h.db.insert(jobs).values(
      (
        [
          ['currency.change', 'queued'],
          ['notion.sync', 'queued'],
          ['panels.refresh', 'running'],
        ] as const
      ).map(([name, status]) => ({ name, status, userId: user.userId, payload: {} })),
    );

    expect((await resetPassword(email)).status).toBe(204);

    const rows = await h.db.select().from(jobs).where(eq(jobs.userId, user.userId));
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(byName['currency.change']!.status).toBe('queued');
    for (const name of ['notion.sync', 'panels.refresh']) {
      expect(byName[name]).toMatchObject({ status: 'failed', error: 'cancelled' });
      expect(byName[name]!.finishedAt).not.toBeNull();
    }
  });

  describe('reconnecting Notion after a takeover', () => {
    const CSRF = '__Host-desk_csrf=test-csrf-token';

    async function connectViaOAuth(sessionToken: string) {
      const session = `${SESSION_COOKIE}=${sessionToken}; ${CSRF}`;
      const start = await h.app.request('/notion/start', { headers: { cookie: session } });
      expect(start.status).toBe(302);
      const value = /__Host-desk_notion_oauth=([^;]+)/.exec(
        start.headers.get('set-cookie') ?? '',
      )![1]!;
      const res = await h.app.request(
        `/notion/callback?code=fake-code&state=${value.split('.')[0]}`,
        { headers: { cookie: `${session}; __Host-desk_notion_oauth=${value}` } },
      );
      expect(res.headers.get('location')).toBe('/settings/connectors?notion=connected');
    }

    const livePages = async () => (await h.notionFake.queryDataSource('x')).results;

    it.each([
      ['same table', 'a'],
      ['different table', 'b'],
    ])('%s: the imported expense survives', async (_label, table) => {
      // The fake keeps one page store for every table.
      for (const p of await livePages()) await h.notionFake.archivePage(p.id);
      const text = (content: string) => [{ plain_text: content, text: { content } }];
      const page = await h.notionFake.createPage('ds-a', {
        Expense: { title: text('Typed in Notion') },
        Amount: { number: 5 },
        Currency: { select: { name: 'GBP' } },
        Date: { date: { start: '2026-09-05' } },
        'Paid with': { select: { name: 'Card' } },
        Kind: { select: { name: 'Variable' } },
        'Added via': { select: { name: 'Notion' } },
      });
      const email = `reconnect-${table}@example.com`;
      const registered = await post('/auth/register', {
        email,
        password: FIRST_PASSWORD,
        defaultCurrency: 'GBP',
        timeZone: 'UTC',
      });
      expect(registered.status).toBe(202);

      async function connectAndSync(id: string) {
        const user = await h.asUser(email);
        await connectViaOAuth(user.sessionToken);
        const put = await user.put('/notion/connection', {
          databaseId: `db-${id}`,
          dataSourceId: `ds-${id}`,
          direction: 'both',
        });
        expect(put.status).toBeLessThan(300);
        expect((await user.post('/notion/sync')).status).toBeLessThan(300);
        return user.userId;
      }

      const userId = await connectAndSync('a');
      const mine = () => h.db.select().from(expenses).where(eq(expenses.userId, userId));
      expect(await mine()).toHaveLength(1);

      expect((await resetPassword(email)).status).toBe(204);
      // The new table does not hold the old page.
      if (table !== 'a') await h.notionFake.archivePage(page.id);
      const start = h.clock.now();
      h.clock.set(new Date(start.getTime() + 11_000));
      try {
        await connectAndSync(table);
      } finally {
        h.clock.set(start);
      }

      const rows = await mine();
      expect(rows.filter((e) => e.deletedAt === null)).toHaveLength(1);
      expect(rows.filter((e) => e.deletedAt !== null)).toHaveLength(0);
      expect(await livePages()).toHaveLength(1);
    });
  });

  describe('opening the confirmation link', () => {
    const SIGNUP_COOKIE = '__Host-desk_signup';

    async function register(email: string, opts: { password?: string; cookies?: string } = {}) {
      const res = await post(
        '/auth/register',
        {
          email,
          password: opts.password ?? FIRST_PASSWORD,
          defaultCurrency: 'GBP',
          timeZone: 'UTC',
        },
        opts.cookies,
      );
      expect(res.status).toBe(202);
      const header = res.headers.getSetCookie().find((c) => c.startsWith(`${SIGNUP_COOKIE}=`));
      return { header, cookie: header?.split(';')[0] ?? '' };
    }

    const open = (email: string, opts: { password?: string; cookies?: string } = {}) =>
      post(
        '/auth/verify',
        { token: mailedToken(email), ...(opts.password ? { password: opts.password } : {}) },
        opts.cookies,
      );

    const mailsTo = (email: string) => h.mailer.sent.filter((m) => m.to === email).length;

    async function isConfirmed(email: string): Promise<boolean> {
      const [row] = await h.db.select().from(users).where(eq(users.email, email));
      return row!.emailVerifiedAt !== null;
    }

    async function expectRefused(res: Response, email: string) {
      expect(res.status).toBe(401);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'unauthenticated',
      );
      expect(res.headers.get('set-cookie') ?? '').not.toContain('desk_session');
      expect(await isConfirmed(email)).toBe(false);
    }

    async function expectConfirmed(res: Response, email: string) {
      expect(res.status).toBe(200);
      expect(res.headers.get('set-cookie')).toContain('desk_session');
      expect(await isConfirmed(email)).toBe(true);
    }

    it('in another browser needs the password, and a wrong one leaves the link usable', async () => {
      const email = 'other-browser@example.com';
      await register(email);

      await expectRefused(await open(email), email);
      await expectRefused(await open(email, { password: 'not-the-password-1' }), email);
      await expectConfirmed(await open(email, { password: FIRST_PASSWORD }), email);

      // Single use, as before.
      expect((await open(email, { password: FIRST_PASSWORD })).status).toBe(404);
    });

    it('in the browser used to sign up confirms in one click', async () => {
      const email = 'same-browser@example.com';
      const { cookie } = await register(email);

      await expectConfirmed(await open(email, { cookies: cookie }), email);
      expect((await login(email, FIRST_PASSWORD)).status).toBe(200);
    });

    it('while signed in to that account confirms in one click', async () => {
      const email = 'signed-in@example.com';
      await register(email);
      const { sessionToken } = await h.asUser(email);

      await expectConfirmed(
        await open(email, { cookies: `__Host-desk_session=${sessionToken}` }),
        email,
      );
    });

    it('while signed in to a different account needs the password', async () => {
      const email = 'other-session@example.com';
      await register(email);
      const { sessionToken } = await h.asUser('somebody-else@example.com');

      await expectRefused(
        await open(email, { cookies: `__Host-desk_session=${sessionToken}` }),
        email,
      );
    });

    it('in a browser that signed up a different account needs the password', async () => {
      const email = 'signup-a@example.com';
      await register(email);
      const other = await register('signup-b@example.com');
      expect(other.cookie).not.toBe('');

      await expectRefused(await open(email, { cookies: other.cookie }), email);
    });

    it('stops being one click once the sign-up cookie is past its 7 days', async () => {
      const email = 'late@example.com';
      const { cookie } = await register(email);
      const start = h.clock.now();
      h.clock.set(new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000 + 1000));
      try {
        expect((await post('/auth/verify/resend', { email })).status).toBe(202);
        await expectRefused(await open(email, { cookies: cookie }), email);
      } finally {
        h.clock.set(start);
      }
    });

    it('counts password attempts with the sign-in ones: 10 per 15 minutes', async () => {
      const email = 'guessing@example.com';
      await register(email);
      for (let i = 0; i < 5; i++) {
        expect((await open(email, { password: 'not-the-password-1' })).status).toBe(401);
        expect((await login(email, 'not-the-password-1')).status).toBe(401);
      }

      expect((await open(email, { password: FIRST_PASSWORD })).status).toBe(429);
      expect(await isConfirmed(email)).toBe(false);
    });

    it('signing up sets the same kind of cookie whether or not the address has an account', async () => {
      const email = 'cookie@example.com';
      const fresh = await register(email);
      const known = await register(email);
      const keptFresh = await register('cookie-2@example.com', { cookies: fresh.cookie });
      const keptKnown = await register(email, { cookies: fresh.cookie });

      const shape = (header?: string) => header?.replace(/=[^;]+/, '=<value>');
      expect(shape(fresh.header)).toBe(
        `${SIGNUP_COOKIE}=<value>; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=Lax`,
      );
      expect(shape(known.header)).toBe(shape(fresh.header));
      expect(known.cookie).not.toBe(fresh.cookie);
      // A browser that already has one keeps it, again in both cases.
      expect(keptFresh.header).toBe(fresh.header);
      expect(keptKnown.header).toBe(fresh.header);
    });

    it('a malformed sign-up cookie is replaced, not trusted', async () => {
      const { cookie } = await register('malformed@example.com', {
        cookies: `${SIGNUP_COOKIE}=1`,
      });
      expect(cookie).not.toBe(`${SIGNUP_COOKIE}=1`);
      expect(cookie.length).toBeGreaterThan(60);
    });

    it('signing up again sends a new link; only the first sign-up counts as its browser', async () => {
      const email = 'again@example.com';
      const first = await register(email);
      const second = await register(email, { password: NEW_PASSWORD });
      expect(mailsTo(email)).toBe(2);

      await expectRefused(await open(email, { cookies: second.cookie }), email);
      await expectRefused(
        await open(email, { cookies: second.cookie, password: NEW_PASSWORD }),
        email,
      );

      // The same browser signing up twice keeps its one click.
      const third = await register(email, { cookies: first.cookie });
      expect(mailsTo(email)).toBe(3);
      await expectConfirmed(await open(email, { cookies: third.cookie }), email);
    });

    it('signing up again with a confirmed address sends nothing', async () => {
      const email = 'again-confirmed@example.com';
      const { cookie } = await register(email);
      await expectConfirmed(await open(email, { cookies: cookie }), email);

      await register(email);
      expect(mailsTo(email)).toBe(1);
    });

    it('signing up again still answers 202 when the mail cannot be sent', async () => {
      const email = 'again-mail-down@example.com';
      await register(email);
      h.mailer.failNextSend = true;
      await register(email);
      expect(h.mailer.failNextSend).toBe(false);
    });
  });
});

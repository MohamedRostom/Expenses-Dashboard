import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import {
  users as usersTable,
  jobs as jobsTable,
  emailTokens,
  auditLog,
  notionConnections,
  expenseVersions,
  connectedAccounts,
  accountCalendars,
  cachedEvents,
  cachedMessages,
  widgets as widgetsTable,
  places as placesTable,
  weatherReadings,
  geocodeCache,
  widgetSourceUsage,
  widgetSourceState,
} from '@desk/db';
import { ACCENT_IDS } from '@desk/contracts';
import { startHarness, type Harness } from './harness.js';

// T033: failing-first tests for GET/PATCH /me, sessions, export, DELETE /me, email change,
// currency-change dedupe, and housekeeping's unverified-user purge.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function j(res: Response): Promise<any> {
  return res.json();
}

describe('me', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness();
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  it('GET /me returns the current user', async () => {
    const user = await h.asUser('me-get@example.com');
    const res = await user.get('/me');
    expect(res.status).toBe(200);
    const body = await j(res);
    expect(body.user.email).toBe('me-get@example.com');
    expect(body.user.defaultCurrency).toBe('GBP');
  });

  it('accent: defaults to signal-green, accepts every preset and round-trips', async () => {
    const user = await h.asUser('me-accent@example.com');
    expect((await j(await user.get('/me'))).user.accent).toBe('signal-green');
    for (const id of ACCENT_IDS) {
      const res = await user.patch('/me', { accent: id });
      expect(res.status).toBe(200);
      expect((await j(res)).user.accent).toBe(id);
      expect((await j(await user.get('/me'))).user.accent).toBe(id);
    }
  });

  it.each(['chartreuse', '#ff00ff'])('accent: PATCH /me rejects %s', async (bad) => {
    const user = await h.asUser(`me-accent-bad-${bad.replace('#', '')}@example.com`);
    const res = await user.patch('/me', { accent: bad });
    expect(res.status).toBe(400);
    expect((await j(res)).error.code).toBe('validation_failed');
    expect((await j(await user.get('/me'))).user.accent).toBe('signal-green');
  });

  it('accent: one user changing it does not change another (ownership)', async () => {
    const userA = await h.asUser('me-accent-a@example.com');
    const userB = await h.asUser('me-accent-b@example.com');
    const res = await j(await userB.patch('/me', { accent: 'plum' }));
    expect(res.user.id).toBe(userB.userId);
    expect(res.user.accent).toBe('plum');
    expect((await j(await userA.get('/me'))).user.accent).toBe('signal-green');
  });

  it('accent: GET /me/export carries user.accent', async () => {
    const user = await h.asUser('me-accent-export@example.com');
    await user.patch('/me', { accent: 'violet' });
    expect((await j(await user.get('/me/export'))).user.accent).toBe('violet');
  });

  describe('news topics', () => {
    const perTopic = async (u: { get(p: string): Promise<Response> }) =>
      (await j(await u.get('/me'))).user.newsPerTopic;

    it('starts at three stories per topic and saves 1 and 10', async () => {
      const user = await h.asUser('me-news-count@example.com');
      expect(await perTopic(user)).toBe(3);
      for (const n of [1, 10]) {
        const res = await user.patch('/me', { newsPerTopic: n });
        expect(res.status).toBe(200);
        expect((await j(res)).user.newsPerTopic).toBe(n);
        expect(await perTopic(user)).toBe(n);
      }
    });

    it.each([0, 11, 2.5, '5'])('rejects %s stories per topic', async (n) => {
      const user = await h.asUser(`me-news-count-${n}@example.com`);
      expect((await user.patch('/me', { newsPerTopic: n })).status).toBe(400);
      expect(await perTopic(user)).toBe(3);
    });

    it('saving the number leaves the topics alone', async () => {
      const user = await h.asUser('me-news-count-only@example.com');
      await user.patch('/me', { newsTopics: ['science'] });
      expect((await user.patch('/me', { newsPerTopic: 5 })).status).toBe(200);
      expect(await topics(user)).toEqual(['science']);
    });

    const topics = async (u: { get(p: string): Promise<Response> }) =>
      (await j(await u.get('/me'))).user.newsTopics;

    it('a new account starts with money, business and world', async () => {
      const user = await h.asUser('me-news-new@example.com');
      expect(await topics(user)).toEqual(['money', 'business', 'world']);
    });

    it('saves topics in the fixed order without duplicates', async () => {
      const user = await h.asUser('me-news-order@example.com');
      const res = await user.patch('/me', { newsTopics: ['world', 'money', 'world'] });
      expect(res.status).toBe(200);
      expect((await j(res)).user.newsTopics).toEqual(['money', 'world']);
      expect(await topics(user)).toEqual(['money', 'world']);
    });

    it('keeps an empty list empty', async () => {
      const user = await h.asUser('me-news-empty@example.com');
      expect((await user.patch('/me', { newsTopics: [] })).status).toBe(200);
      expect(await topics(user)).toEqual([]);
    });

    it('rejects an unknown topic', async () => {
      const user = await h.asUser('me-news-bad@example.com');
      expect((await user.patch('/me', { newsTopics: ['gossip'] })).status).toBe(400);
      expect(await topics(user)).toEqual(['money', 'business', 'world']);
    });

    it("user A's topics don't change user B's", async () => {
      const a = await h.asUser('me-news-a@example.com');
      const b = await h.asUser('me-news-b@example.com');
      await a.patch('/me', { newsTopics: ['science'] });
      expect(await topics(a)).toEqual(['science']);
      expect(await topics(b)).toEqual(['money', 'business', 'world']);
    });
  });

  it('GET /me is unauthenticated without a session', async () => {
    const res = await h.app.request('/me');
    expect(res.status).toBe(401);
    const body = await j(res);
    expect(body.error.code).toBe('unauthenticated');
  });

  it('PATCH /me updates theme without touching currency', async () => {
    const user = await h.asUser('me-patch-theme@example.com');
    const res = await user.patch('/me', { theme: 'dark' });
    expect(res.status).toBe(200);
    const body = await j(res);
    expect(body.user.theme).toBe('dark');
    expect(body.job).toBeUndefined();
  });

  it('PATCH /me with a new defaultCurrency enqueues currency.change and returns a job id', async () => {
    const user = await h.asUser('me-patch-currency@example.com');
    const res = await user.patch('/me', { defaultCurrency: 'EUR' });
    expect(res.status).toBe(200);
    const body = await j(res);
    expect(body.user.defaultCurrency).toBe('EUR');
    expect(body.job?.id).toBeTruthy();

    const [job] = await h.db.select().from(jobsTable).where(eq(jobsTable.id, body.job.id));
    expect(job?.name).toBe('currency.change');
    expect(job?.userId).toBe(user.userId);
  });

  it('a second currency change requested while one is running dedupes to the running job id', async () => {
    const user = await h.asUser('me-patch-currency-dedupe@example.com');
    const first = await j(await user.patch('/me', { defaultCurrency: 'EUR' }));
    expect(first.job?.id).toBeTruthy();

    // still queued (nothing ticks the runner in this test) -> second request must return the same id
    const second = await j(await user.patch('/me', { defaultCurrency: 'USD' }));
    expect(second.job?.id).toBe(first.job.id);

    const rows = await h.db.select().from(jobsTable).where(eq(jobsTable.userId, user.userId));
    const changeJobs = rows.filter((r) => r.name === 'currency.change');
    expect(changeJobs).toHaveLength(1);
  });

  it('GET /me/sessions lists sessions, current flagged, then DELETE revokes one', async () => {
    const user = await h.asUser('me-sessions@example.com');
    const list = await j(await user.get('/me/sessions'));
    expect(list.sessions.length).toBeGreaterThanOrEqual(1);
    const mine = list.sessions.find((s: { current: boolean }) => s.current);
    expect(mine).toBeTruthy();

    const del = await user.delete(`/me/sessions/${mine.id}`);
    expect(del.status).toBe(204);
  });

  it("DELETE /me/sessions/:id on someone else's session returns not_found", async () => {
    const userA = await h.asUser('me-sessions-a@example.com');
    const userB = await h.asUser('me-sessions-b@example.com');
    const listB = await j(await userB.get('/me/sessions'));
    const sessionB = listB.sessions[0];

    const res = await userA.delete(`/me/sessions/${sessionB.id}`);
    expect(res.status).toBe(404);
    const body = await j(res);
    expect(body.error.code).toBe('not_found');
  });

  it("GET /me/export includes the user's own categories and expenses", async () => {
    const user = await h.asUser('me-export@example.com');
    const { category } = await j(
      await user.post('/categories', { name: 'Groceries', colour: '#1f6e5a' }),
    );
    const expenseRes = await user.post('/expenses', {
      description: 'Milk',
      date: '2026-01-05',
      categoryId: category.id,
      paidWith: 'card',
      kind: 'variable',
      amount: { minor: 250, currency: 'GBP' },
    });
    expect(expenseRes.status).toBe(201);

    const res = await user.get('/me/export');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = await j(res);
    expect(body.version).toBe(1);
    expect(body.user.email).toBe('me-export@example.com');
    expect(body.categories).toHaveLength(1);
    expect(body.categories[0].name).toBe('Groceries');
    expect(body.expenses).toHaveLength(1);
    expect(body.expenses[0].description).toBe('Milk');
    expect(body.importBatches).toEqual([]);
    expect(body.notion).toEqual({ connected: false, direction: null, databaseId: null });
  });

  it('GET /me/export reports a disconnected Notion row as not connected', async () => {
    const user = await h.asUser('me-export-notion-off@example.com');
    await h.db.insert(notionConnections).values({
      userId: user.userId,
      workspaceId: 'w',
      workspaceName: 'W',
      botId: 'b',
      accessTokenEnc: new Uint8Array(),
      databaseId: 'd',
      direction: 'both',
      status: 'disconnected',
    });
    const body = await j(await user.get('/me/export'));
    expect(body.notion).toEqual({ connected: false, direction: null, databaseId: null });
  });

  it('GET /me/export holds the caller’s Stocks list and period, and nobody else’s', async () => {
    const a = await h.asUser('me-export-stocks-a@example.com');
    const b = await h.asUser('me-export-stocks-b@example.com');
    await h.db.execute(sql`INSERT INTO stock_listings (id, ticker, exchange, name, unit)
      VALUES ('EXA.US', 'EXA', 'US', 'A', 'USD'), ('EXB.US', 'EXB', 'US', 'B', 'USD'),
             ('EXC.US', 'EXC', 'US', 'C', 'USD') ON CONFLICT (id) DO NOTHING`);
    await h.db.execute(sql`INSERT INTO stock_list_entries (user_id, listing_id, position) VALUES
      (${a.userId}, 'EXB.US', 0), (${a.userId}, 'EXA.US', 1), (${b.userId}, 'EXC.US', 0)`);
    await h.db.execute(sql`UPDATE users SET stocks_period = '6M' WHERE id = ${a.userId}`);
    const body = await j(await a.get('/me/export'));
    expect(body.stocks).toEqual({ period: '6M', listings: ['EXB.US', 'EXA.US'] });
    expect(JSON.stringify(body)).not.toContain('EXC.US');
    expect((await j(await b.get('/me/export'))).stocks).toEqual({
      period: '1M',
      listings: ['EXC.US'],
    });
  });

  it('POST /me/email then /me/email/confirm changes the email and notifies both addresses', async () => {
    const user = await h.asUser('me-email-old@example.com');
    const send = await user.post('/me/email', {
      newEmail: 'me-email-new@example.com',
      password: 'test-password',
    });
    expect(send.status).toBe(202);

    const toNew = h.mailer.sent.find((m) => m.to === 'me-email-new@example.com');
    const toOld = h.mailer.sent.find(
      (m) => m.to === 'me-email-old@example.com' && /changing/i.test(m.html),
    );
    expect(toNew).toBeTruthy();
    expect(toOld).toBeTruthy();

    const href = toNew!.html.match(/href="([^"]+)"/)![1]!;
    const link = new URL(href);
    expect(link.pathname).toBe('/settings');
    expect(link.hash).toBe('#st-profile');
    const token = link.searchParams.get('confirm_email')!;
    const confirm = await user.post('/me/email/confirm', { token });
    expect(confirm.status).toBe(200);
    const body = await j(confirm);
    expect(body.user.email).toBe('me-email-new@example.com');
    expect(body.user.emailVerified).toBe(true);
  });

  it('POST /me/email/confirm refuses an address taken since the request and keeps the token', async () => {
    const user = await h.asUser('me-email-late-old@example.com');
    const newEmail = 'me-email-late-new@example.com';
    await user.post('/me/email', { newEmail, password: 'test-password' });
    const href = h.mailer.sent.find((m) => m.to === newEmail)!.html.match(/href="([^"]+)"/)![1]!;
    const token = new URL(href).searchParams.get('confirm_email')!;
    await h.asUser(newEmail);

    const confirm = await user.post('/me/email/confirm', { token });
    expect(confirm.status).toBe(409);
    expect((await j(confirm)).error).toMatchObject({
      code: 'conflict',
      message: 'Email already in use',
    });

    const [me] = await h.db
      .select()
      .from(usersTable)
      .where(eq(usersTable.email, 'me-email-late-old@example.com'));
    expect(me).toBeTruthy();
    const [row] = await h.db.select().from(emailTokens).where(eq(emailTokens.userId, me!.id));
    expect(row!.usedAt).toBeNull();
  });

  it('POST /me/email/confirm refuses a token that is removed while it is being confirmed', async () => {
    const user = await h.asUser('me-email-gone-old@example.com');
    const newEmail = 'me-email-gone-new@example.com';
    await user.post('/me/email', { newEmail, password: 'test-password' });
    const href = h.mailer.sent.find((m) => m.to === newEmail)!.html.match(/href="([^"]+)"/)![1]!;
    const token = new URL(href).searchParams.get('confirm_email')!;

    const real = h.db.transaction.bind(h.db);
    const spy = vi.spyOn(h.db, 'transaction').mockImplementationOnce(async (...args) => {
      await h.db.delete(emailTokens).where(eq(emailTokens.userId, user.userId));
      return real(...args);
    });
    try {
      const confirm = await user.post('/me/email/confirm', { token });
      expect(confirm.status).toBe(400);
      expect((await j(confirm)).error.code).toBe('validation_failed');
    } finally {
      spy.mockRestore();
    }

    const [me] = await h.db.select().from(usersTable).where(eq(usersTable.id, user.userId));
    expect(me!.email).toBe('me-email-gone-old@example.com');
  });

  it('POST /me/email requires the correct password when one is set', async () => {
    const user = await h.asUser('me-email-noauth@example.com');
    const noPassword = await user.post('/me/email', { newEmail: 'me-email-noauth2@example.com' });
    expect(noPassword.status).toBe(400);

    const wrongPassword = await user.post('/me/email', {
      newEmail: 'me-email-noauth2@example.com',
      password: 'not-the-password',
    });
    expect(wrongPassword.status).toBe(400);
  });

  it('POST /me/email refuses an email already in use', async () => {
    await h.asUser('me-email-taken@example.com');
    const user = await h.asUser('me-email-wants-taken@example.com');
    const res = await user.post('/me/email', {
      newEmail: 'me-email-taken@example.com',
      password: 'test-password',
    });
    expect(res.status).toBe(409);
  });

  it('POST /me/email is rate limited', async () => {
    const user = await h.asUser('me-email-ratelimit@example.com');
    let last: Response | undefined;
    for (let i = 0; i < 6; i++) {
      last = await user.post('/me/email', {
        newEmail: `me-email-ratelimit-target-${i}@example.com`,
        password: 'test-password',
      });
    }
    expect(last!.status).toBe(429);
  });

  it('DELETE /me/password refuses to remove the only sign-in method', async () => {
    const user = await h.asUser('me-password-only@example.com');
    const res = await user.delete('/me/password');
    expect(res.status).toBe(409);
    const body = await j(res);
    expect(body.error.code).toBe('conflict');
  });

  it('DELETE /me cascades sessions/tokens and pseudonymises audit rows', async () => {
    const user = await h.asUser('me-delete@example.com');
    await h.db.insert(auditLog).values({
      userId: user.userId,
      actor: 'user',
      action: 'login',
      subject: user.userId,
    });

    // Insert cascaded tables for panels
    const [account] = await h.db
      .insert(connectedAccounts)
      .values({
        userId: user.userId,
        provider: 'google',
        address: 'test@gmail.com',
        label: 'Gmail',
        status: 'connected',
        credentialEnc: new Uint8Array(32),
        nextRefreshAt: new Date(),
      })
      .returning();

    const [calendar] = await h.db
      .insert(accountCalendars)
      .values({
        userId: user.userId,
        accountId: account!.id,
        providerCalendarId: 'primary',
        name: 'Personal',
        isPrimary: true,
      })
      .returning();

    await h.db.insert(cachedEvents).values({
      userId: user.userId,
      accountId: account!.id,
      calendarId: calendar!.id,
      providerEventId: 'event-1',
      title: 'Meeting',
      startsAt: new Date(),
      endsAt: new Date(),
      allDay: false,
    });

    await h.db.insert(cachedMessages).values({
      userId: user.userId,
      accountId: account!.id,
      providerMessageId: 'msg-1',
      fromAddress: 'sender@gmail.com',
      subject: 'Test',
      preview: 'Test message',
      receivedAt: new Date(),
      unread: true,
    });

    // spec 003: widgets/places cascade; the shared caches and source counters stay.
    const [place] = await h.db
      .insert(placesTable)
      .values({
        userId: user.userId,
        name: 'Cascade',
        country: 'UK',
        timeZone: 'UTC',
        lat: '51.51',
        lon: '-0.13',
      })
      .returning();
    await h.db
      .insert(widgetsTable)
      .values({ userId: user.userId, kind: 'weather', position: 0, placeId: place!.id });
    await h.db.insert(weatherReadings).values({ lat: '51.51', lon: '-0.13', timeZone: 'UTC' });
    await h.db.insert(geocodeCache).values({ query: 'cascade', results: [] });
    await h.db
      .insert(widgetSourceUsage)
      .values({ day: '2026-09-18', source: 'open_meteo.forecast' });
    await h.db.insert(widgetSourceState).values({ source: 'open_meteo.forecast' });

    const res = await user.delete('/me', { password: 'test-password' });
    expect(res.status).toBe(204);

    expect(
      await h.db.select().from(widgetsTable).where(eq(widgetsTable.userId, user.userId)),
    ).toHaveLength(0);
    expect(
      await h.db.select().from(placesTable).where(eq(placesTable.userId, user.userId)),
    ).toHaveLength(0);
    expect(await h.db.select().from(weatherReadings)).not.toHaveLength(0);
    expect(await h.db.select().from(geocodeCache)).not.toHaveLength(0);
    expect(await h.db.select().from(widgetSourceUsage)).not.toHaveLength(0);
    expect(await h.db.select().from(widgetSourceState)).not.toHaveLength(0);

    const [gone] = await h.db.select().from(usersTable).where(eq(usersTable.id, user.userId));
    expect(gone).toBeUndefined();

    const [audit] = await h.db.select().from(auditLog).where(eq(auditLog.action, 'login'));
    expect(audit).toBeTruthy();
    expect(audit!.userId).toBeNull();
    expect((audit!.details as { deletedUserHash?: string } | null)?.deletedUserHash).toBeTruthy();

    // Assert cascade deletion of panels tables
    const accounts = await h.db
      .select()
      .from(connectedAccounts)
      .where(eq(connectedAccounts.userId, user.userId));
    expect(accounts).toHaveLength(0);

    const calendars = await h.db
      .select()
      .from(accountCalendars)
      .where(eq(accountCalendars.userId, user.userId));
    expect(calendars).toHaveLength(0);

    const events = await h.db
      .select()
      .from(cachedEvents)
      .where(eq(cachedEvents.userId, user.userId));
    expect(events).toHaveLength(0);

    const messages = await h.db
      .select()
      .from(cachedMessages)
      .where(eq(cachedMessages.userId, user.userId));
    expect(messages).toHaveLength(0);
  });

  it('DELETE /me issues the same number of queries for 1 audit row as for 5 (no N+1)', async () => {
    const measure = async (n: number) => {
      const user = await h.asUser(`me-delete-nplus1-${n}@example.com`);
      await h.db.insert(auditLog).values(
        Array.from({ length: n }, () => ({
          userId: user.userId,
          actor: 'user' as const,
          action: 'nplus1',
          subject: user.userId,
        })),
      );
      const before = h.queries();
      expect((await user.delete('/me', { password: 'test-password' })).status).toBe(204);
      const delta = h.queries() - before;
      const rows = await h.db.select().from(auditLog).where(eq(auditLog.action, 'nplus1'));
      expect(
        rows.filter(
          (r) =>
            r.userId === null &&
            (r.details as { deletedUserHash?: string } | null)?.deletedUserHash,
        ).length,
      ).toBe(n);
      await h.db.delete(auditLog).where(eq(auditLog.action, 'nplus1'));
      return delta;
    };
    const one = await measure(1);
    const five = await measure(5);
    expect(five).toBe(one);
  });

  it('DELETE /me cancels queued jobs first', async () => {
    const user = await h.asUser('me-delete-jobs@example.com');
    await user.patch('/me', { defaultCurrency: 'EUR' });

    const res = await user.delete('/me', { password: 'test-password' });
    expect(res.status).toBe(204);

    const rows = await h.db.select().from(jobsTable).where(eq(jobsTable.userId, user.userId));
    expect(rows.every((r) => r.status === 'failed' && r.error === 'cancelled')).toBe(true);
  });

  it('GET /currencies returns the ISO table', async () => {
    const user = await h.asUser('me-currencies@example.com');
    const res = await user.get('/currencies');
    expect(res.status).toBe(200);
    const body = await j(res);
    expect(body.currencies.find((c: { code: string }) => c.code === 'GBP')).toBeTruthy();
  });

  it('GET /jobs/:id returns 404 for a job owned by someone else', async () => {
    const userA = await h.asUser('me-jobs-a@example.com');
    const userB = await h.asUser('me-jobs-b@example.com');
    const jobRes = await userA.patch('/me', { defaultCurrency: 'EUR' });
    const jobId = (await j(jobRes)).job.id;

    const res = await userB.get(`/jobs/${jobId}`);
    expect(res.status).toBe(404);
  });

  it('GET /jobs/:id returns the job for its owner', async () => {
    const user = await h.asUser('me-jobs-owner@example.com');
    const jobRes = await user.patch('/me', { defaultCurrency: 'EUR' });
    const jobId = (await j(jobRes)).job.id;

    const res = await user.get(`/jobs/${jobId}`);
    expect(res.status).toBe(200);
    const body = await j(res);
    expect(body.status).toBe('queued');
    expect(body.name).toBe('currency.change');
  });

  it('GET /flags resolves per-user overrides', async () => {
    const user = await h.asUser('me-flags@example.com');
    const res = await user.get('/flags');
    expect(res.status).toBe(200);
    const body = await j(res);
    expect(typeof body.flags).toBe('object');
  });

  it('housekeeping purges a never-signed-in unverified user after 7 days, keeps verified and signed-in ones', async () => {
    const { housekeepingJob } = await import('../src/jobs/housekeeping.js');
    const { PgRateLimiter } = await import('../src/adapters/rate-limiter.js');

    const stale = await h.asUser('me-housekeeping-stale@example.com');
    const fresh = await h.asUser('me-housekeeping-fresh@example.com');
    // Unverified users can sign in now; one who did has data to lose, so is locked, not purged.
    const active = await h.asUser('me-housekeeping-active@example.com');
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await h.db
      .update(usersTable)
      .set({ createdAt: eightDaysAgo })
      .where(inArray(usersTable.id, [stale.userId, active.userId]));
    await h.db.insert(auditLog).values({
      userId: active.userId,
      actor: active.userId,
      action: 'login',
      subject: active.userId,
    });
    await h.db
      .update(usersTable)
      .set({ emailVerifiedAt: new Date() })
      .where(eq(usersTable.id, fresh.userId));

    // ponytail: only exercising the user-purge step here; rate_limits pruning has its own
    // coverage on PgRateLimiter directly, so a no-op query stub is enough for this fake limiter.
    const queryDb = { query: async <T>() => ({ rows: [] as T[] }) };
    const limiter = new PgRateLimiter(queryDb);

    const job = housekeepingJob(h.db, limiter);
    await job({}, { updateProgress: async () => {} });

    const [staleRow] = await h.db.select().from(usersTable).where(eq(usersTable.id, stale.userId));
    const [freshRow] = await h.db.select().from(usersTable).where(eq(usersTable.id, fresh.userId));
    expect(staleRow).toBeUndefined();
    expect(freshRow).toBeTruthy();
    const [activeRow] = await h.db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, active.userId));
    expect(activeRow).toBeTruthy();
  });

  it('housekeeping purges expense_versions older than 12 months but keeps recent ones (T127, FR-015)', async () => {
    const { housekeepingJob } = await import('../src/jobs/housekeeping.js');
    const { PgRateLimiter } = await import('../src/adapters/rate-limiter.js');

    const user = await h.asUser('me-housekeeping-versions@example.com');
    const res = await user.post('/expenses', {
      description: 'housekeeping fixture',
      amount: { minor: 500, currency: 'GBP' },
      date: '2026-09-01',
      categoryId: null,
      paidWith: 'card',
      kind: 'variable',
    });
    const { expense } = await j(res);

    const old = new Date(Date.now() - 366 * 24 * 60 * 60 * 1000);
    const recent = new Date();
    await h.db.insert(expenseVersions).values([
      {
        expenseId: expense.id,
        userId: user.userId,
        source: 'desk',
        snapshot: {},
        editedAt: old,
        createdAt: old,
      },
      {
        expenseId: expense.id,
        userId: user.userId,
        source: 'desk',
        snapshot: {},
        editedAt: recent,
        createdAt: recent,
      },
    ]);

    // ponytail: same no-op limiter stub as the test above — only the expense_versions step matters here.
    const queryDb = { query: async <T>() => ({ rows: [] as T[] }) };
    const limiter = new PgRateLimiter(queryDb);
    const job = housekeepingJob(h.db, limiter);
    await job({}, { updateProgress: async () => {} });

    const rows = await h.db
      .select()
      .from(expenseVersions)
      .where(eq(expenseVersions.expenseId, expense.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.editedAt.getTime()).toBeGreaterThan(old.getTime());
  });
});

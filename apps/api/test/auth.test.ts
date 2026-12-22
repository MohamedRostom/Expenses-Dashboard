import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { ExecutionContext } from 'hono';
import { sessions as sessionsTable, users as usersTable } from '@desk/db';
import { startHarness, type Harness } from './harness.js';
import { SESSION_COOKIE } from '../src/middleware/session.js';
import { passwordHasher } from '../src/adapters/password.js';
import { hashUserId, logger, type LogEvent } from '../src/adapters/logger.js';

// T030: failing-first tests for /auth/register, /auth/verify, /auth/login, /auth/logout.

describe('auth', () => {
  let h: Harness;

  beforeAll(async () => {
    // One file, one address: more sign-ups than the default hourly limit.
    h = await startHarness(undefined, { registerIpLimitPerHour: 100 });
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  const csrfHeaders = { 'content-type': 'application/json', 'x-csrf-token': 'test-csrf-token' };
  function withCsrf(cookies = ''): Record<string, string> {
    return {
      ...csrfHeaders,
      cookie: `__Host-desk_csrf=test-csrf-token${cookies ? '; ' + cookies : ''}`,
    };
  }

  async function registerAndVerify(
    email: string,
    password = 'a-good-long-password',
  ): Promise<{
    cookie: string;
    body: { user: Record<string, unknown> };
  }> {
    const registered = await h.app.request('/auth/register', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({
        email,
        password,
        defaultCurrency: 'GBP',
        timeZone: 'UTC',
      }),
    });
    // pull the raw token out of the sent mail link
    const msg = h.mailer.sent.find((m) => m.to === email);
    if (!msg) throw new Error('verify mail not sent');
    const href = msg.html.match(/href="([^"]+)"/)![1] as string;
    // Links must point at the deployed app (APP_ORIGIN), not a placeholder host.
    expect(href.startsWith('https://app.test/verify?token=')).toBe(true);
    const token = new URL(href).searchParams.get('token')!;
    // Same browser as the sign-up, so the link alone is enough.
    const signup = registered.headers.get('set-cookie')!.match(/__Host-desk_signup=[^;]+/)![0];
    const res = await h.app.request('/auth/verify', {
      method: 'POST',
      headers: withCsrf(signup),
      body: JSON.stringify({ token }),
    });
    const setCookie = res.headers.get('set-cookie') ?? '';
    const cookieVal = setCookie.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`))?.[1];
    if (!cookieVal) throw new Error('verify did not set session cookie');
    return {
      cookie: `${SESSION_COOKIE}=${cookieVal}`,
      body: (await res.json()) as { user: Record<string, unknown> },
    };
  }

  it('register always returns 202', async () => {
    const email = `reg-${crypto.randomUUID()}@example.com`;
    const res = await h.app.request('/auth/register', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({
        email,
        password: 'a-good-long-password',
        defaultCurrency: 'GBP',
        timeZone: 'UTC',
      }),
    });
    expect(res.status).toBe(202);

    // registering the same email again still returns 202 (no enumeration)
    const res2 = await h.app.request('/auth/register', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({
        email,
        password: 'another-good-password',
        defaultCurrency: 'GBP',
        timeZone: 'UTC',
      }),
    });
    expect(res2.status).toBe(202);
  });

  async function registerUnverified(prefix: string): Promise<string> {
    const email = `${prefix}-${crypto.randomUUID()}@example.com`;
    const res = await h.app.request('/auth/register', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({
        email,
        password: 'a-good-long-password',
        defaultCurrency: 'GBP',
        timeZone: 'UTC',
      }),
    });
    expect(res.status).toBe(202);
    return email;
  }

  function register(email: string, ctx?: ExecutionContext): Promise<Response> | Response {
    return postWith(ctx, '/auth/register', {
      email,
      password: 'a-good-long-password',
      defaultCurrency: 'GBP',
      timeZone: 'UTC',
    });
  }

  function postWith(ctx: ExecutionContext | undefined, path: string, body: unknown) {
    const init = { method: 'POST', headers: withCsrf(), body: JSON.stringify(body) };
    return h.app.request(path, init, {}, ctx);
  }

  it('sign-up, resend and forgot password answer before the mail is sent', async () => {
    const known = await registerUnverified('mail-later');
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const send = vi.spyOn(h.mailer, 'send').mockReturnValue(gate);
    const later: Promise<unknown>[] = [];
    const ctx: ExecutionContext = {
      waitUntil: (p: Promise<unknown>) => void later.push(p),
      passThroughOnException: () => {},
      props: {},
    };
    const held = new Promise<'held'>((resolve) => setTimeout(() => resolve('held'), 5_000));
    try {
      const answers = await Promise.all(
        [
          register(`new-${crypto.randomUUID()}@example.com`, ctx),
          register(known, ctx),
          postWith(ctx, '/auth/verify/resend', { email: known }),
          postWith(ctx, '/auth/password/forgot', { email: known }),
        ].map(async (res) => {
          const first = await Promise.race([res, held]);
          return first === 'held' ? first : first.status;
        }),
      );
      expect(answers).toEqual([202, 202, 202, 202]);
      release();
      await Promise.all(later);
      expect(send).toHaveBeenCalledTimes(4);
    } finally {
      release();
      send.mockRestore();
    }
  });

  it('forgot password still answers 202 when the mail cannot be sent', async () => {
    const email = await registerUnverified('forgot-mail-down');
    h.mailer.failNextSend = true;
    expect((await postWith(undefined, '/auth/password/forgot', { email })).status).toBe(202);
    expect(h.mailer.failNextSend).toBe(false);
  });

  async function login(email: string): Promise<Response> {
    return h.app.request('/auth/login', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email, password: 'a-good-long-password' }),
    });
  }

  it('login lets an unverified account in during its first 7 days, flagged unverified (FR-001)', async () => {
    const email = await registerUnverified('unverified');

    const res = await login(email);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { emailVerified: boolean } };
    expect(body.user.emailVerified).toBe(false);
  });

  it('login locks an account still unverified after 7 days (FR-001)', async () => {
    const email = await registerUnverified('unverified-stale');
    await h.db
      .update(usersTable)
      .set({ createdAt: new Date(h.clock.now().getTime() - 8 * 24 * 60 * 60 * 1000) })
      .where(eq(usersTable.email, email));

    const res = await login(email);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('email_unverified');
  });

  it('register keeps the account and still 202s when the verify mail fails to send', async () => {
    h.mailer.failNextSend = true;
    const email = await registerUnverified('mail-down');

    const [row] = await h.db.select().from(usersTable).where(eq(usersTable.email, email));
    expect(row?.emailVerifiedAt).toBeNull();
    expect((await login(email)).status).toBe(200);
  });

  it('POST /auth/verify/resend sends a new verify link for an unverified account', async () => {
    const email = `resend-${crypto.randomUUID()}@example.com`;
    await h.app.request('/auth/register', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({
        email,
        password: 'a-good-long-password',
        defaultCurrency: 'GBP',
        timeZone: 'UTC',
      }),
    });
    const before = h.mailer.sent.filter((m) => m.to === email).length;

    const res = await h.app.request('/auth/verify/resend', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email }),
    });
    expect(res.status).toBe(202);
    expect(h.mailer.sent.filter((m) => m.to === email).length).toBe(before + 1);
  });

  it('POST /auth/verify/resend is a no-op (still 202) for an unknown email', async () => {
    const res = await h.app.request('/auth/verify/resend', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email: `nobody-${crypto.randomUUID()}@example.com` }),
    });
    expect(res.status).toBe(202);
  });

  it('register refuses breached passwords', async () => {
    const email = `breach-${crypto.randomUUID()}@example.com`;
    const before = h.mailer.sent.length;
    const res = await h.app.request('/auth/register', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({
        email,
        password: 'password123456',
        defaultCurrency: 'GBP',
        timeZone: 'UTC',
      }),
    });
    const body = (await res.json()) as { error: { code: string } };
    expect(res.status).toBe(400);
    expect(body.error.code).toBe('validation_failed');
    expect(h.mailer.sent.length).toBe(before);
  });

  it('verify sets a session cookie tied to a live session row', async () => {
    const email = `verify-${crypto.randomUUID()}@example.com`;
    const { cookie } = await registerAndVerify(email);
    expect(cookie).toContain(SESSION_COOKIE);

    const [user] = await h.db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
    expect(user?.emailVerifiedAt).toBeTruthy();

    const rows = await h.db.select().from(sessionsTable).where(eq(sessionsTable.userId, user!.id));
    expect(rows.some((r) => r.revokedAt === null)).toBe(true);
  });

  it('verify and login return the three free colours (ADR-0008): null by default, the stored value once set', async () => {
    const email = `colours-${crypto.randomUUID()}@example.com`;
    const { body } = await registerAndVerify(email);
    const NULLS = { accentCustom: null, groundTint: null, navColour: null };
    expect(body.user).toMatchObject(NULLS);

    const set = { accentCustom: '#aabbcc', groundTint: '#a8501f', navColour: '#00ff99' };
    await h.db.update(usersTable).set(set).where(eq(usersTable.email, email));
    const res = await login(email);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: unknown }).user).toMatchObject(set);
  });

  it('login rotates the session (new cookie value each login)', async () => {
    const email = `login-${crypto.randomUUID()}@example.com`;
    const password = 'a-good-long-password';
    await registerAndVerify(email, password);

    const res1 = await h.app.request('/auth/login', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email, password }),
    });
    expect(res1.status).toBe(200);
    const cookie1 = res1.headers
      .get('set-cookie')
      ?.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`))?.[1];

    const res2 = await h.app.request('/auth/login', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email, password }),
    });
    expect(res2.status).toBe(200);
    const cookie2 = res2.headers
      .get('set-cookie')
      ?.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`))?.[1];

    expect(cookie1).toBeTruthy();
    expect(cookie2).toBeTruthy();
    expect(cookie1).not.toBe(cookie2);
  });

  it('wrong password returns 401', async () => {
    const email = `wrongpw-${crypto.randomUUID()}@example.com`;
    await registerAndVerify(email, 'a-good-long-password');

    const res = await h.app.request('/auth/login', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email, password: 'totally-wrong-password' }),
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('unauthenticated');
  });

  it('sign-up and sign-in do the same password work whatever the address', async () => {
    const google = `google-only-${crypto.randomUUID()}@example.com`;
    await h.asUser(google);
    await h.db.update(usersTable).set({ passwordHash: null }).where(eq(usersTable.email, google));

    const known = await registerUnverified('known');
    const again = vi.spyOn(passwordHasher, 'hash');
    try {
      expect((await register(known)).status).toBe(202);
      expect(again).toHaveBeenCalledTimes(1);
    } finally {
      again.mockRestore();
    }

    for (const email of [google, `nobody-${crypto.randomUUID()}@example.com`]) {
      const hash = vi.spyOn(passwordHasher, 'hash');
      try {
        expect((await login(email)).status).toBe(401);
        expect(hash).toHaveBeenCalledTimes(1);
      } finally {
        hash.mockRestore();
      }
    }
  });

  it('locks out after 10 attempts per email within 15 minutes', async () => {
    const email = `lockout-${crypto.randomUUID()}@example.com`;
    await registerAndVerify(email, 'a-good-long-password');

    let last: Response | undefined;
    for (let i = 0; i < 11; i++) {
      last = await h.app.request('/auth/login', {
        method: 'POST',
        headers: withCsrf(),
        body: JSON.stringify({ email, password: 'wrong-password-again' }),
      });
    }
    expect(last!.status).toBe(429);
    const body = (await last!.json()) as { error: { message: string } };
    expect(body.error.message).toBe('Too many attempts');
  });

  it('an empty password is refused with 400', async () => {
    const email = await registerUnverified('empty-password');
    for (const address of [email, `other-${crypto.randomUUID()}@example.com`]) {
      const res = await postWith(undefined, '/auth/login', { email: address, password: '' });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'validation_failed',
      );
    }

    const msg = h.mailer.sent.find((m) => m.to === email)!;
    const token = new URL(msg.html.match(/href="([^"]+)"/)![1]!).searchParams.get('token')!;
    const empty = await postWith(undefined, '/auth/verify', { token, password: '' });
    expect(empty.status).toBe(400);
    const right = { token, password: 'a-good-long-password' };
    expect((await postWith(undefined, '/auth/verify', right)).status).toBe(200);
  });

  it('logs a failed account mail once, without the address or the raw id', async () => {
    const userId = async (email: string) => {
      const [row] = await h.db.select().from(usersTable).where(eq(usersTable.email, email));
      return row!.id;
    };
    const failing = async (
      route: string,
      email: string,
      send: () => Promise<Response> | Response,
    ) => {
      const log = vi.spyOn(logger, 'log');
      try {
        h.mailer.failNextSend = true;
        expect((await send()).status).toBe(202);
        const events = log.mock.calls
          .map(([event]) => event as LogEvent)
          .filter((event) => event.route === route);
        expect(events).toHaveLength(1);
        const [event] = events;
        const id = await userId(email);
        expect(event).toMatchObject({
          status: 500,
          durationMs: 0,
          hashedUserId: await hashUserId(id),
          error: 'Error',
        });
        const original = Object.getOwnPropertyDescriptor(event, 'errorObject');
        expect(original?.enumerable).toBe(false);
        expect((original?.value as Error).message).toContain('simulated send failure');
        const line = JSON.stringify(event);
        for (const secret of [email, id, 'simulated send failure']) {
          expect(line).not.toContain(secret);
        }
      } finally {
        log.mockRestore();
      }
    };

    const created = `log-new-${crypto.randomUUID()}@example.com`;
    await failing('register: verify mail', created, () => register(created));

    const email = await registerUnverified('log-mail');
    await failing('register: verify mail', email, () => register(email));

    // Signed in as someone else: the line names the account the mail is for.
    const { sessionToken } = await h.asUser(`log-other-${crypto.randomUUID()}@example.com`);
    await failing('resend: verify mail', email, () =>
      h.app.request('/auth/verify/resend', {
        method: 'POST',
        headers: withCsrf(`${SESSION_COOKIE}=${sessionToken}`),
        body: JSON.stringify({ email }),
      }),
    );
    await failing('forgot: reset mail', email, () =>
      postWith(undefined, '/auth/password/forgot', { email }),
    );
  });

  it('logs the error code of a failed account mail', async () => {
    const email = await registerUnverified('log-code');
    const log = vi.spyOn(logger, 'log');
    vi.spyOn(h.mailer, 'send').mockRejectedValueOnce(
      Object.assign(new Error('refused for someone@example.com'), { code: 'http_403' }),
    );
    try {
      await postWith(undefined, '/auth/password/forgot', { email });
      const line = () =>
        JSON.stringify(log.mock.calls.filter(([e]) => e.route.startsWith('forgot')));
      await vi.waitFor(() => expect(line()).toContain('"errorCode":"http_403"'));
      expect(line()).not.toContain('someone@example.com');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('logout revokes the session', async () => {
    const email = `logout-${crypto.randomUUID()}@example.com`;
    const { cookie } = await registerAndVerify(email);

    const out = await h.app.request('/auth/logout', {
      method: 'POST',
      headers: withCsrf(cookie),
    });
    expect(out.status).toBe(204);

    const [user] = await h.db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
    const rows = await h.db.select().from(sessionsTable).where(eq(sessionsTable.userId, user!.id));
    expect(rows.every((r) => r.revokedAt !== null)).toBe(true);
  });
});

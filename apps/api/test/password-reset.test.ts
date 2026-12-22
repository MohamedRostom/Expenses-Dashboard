import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { sessions as sessionsTable, users as usersTable } from '@desk/db';
import { startHarness, type Harness } from './harness.js';
import { SESSION_COOKIE } from '../src/middleware/session.js';
import { passwordHasher } from '../src/adapters/password.js';

// T031: failing-first tests for /auth/password/forgot and /auth/password/reset.

describe('password reset', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness();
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
  }> {
    const registered = await h.app.request('/auth/register', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email, password, defaultCurrency: 'GBP', timeZone: 'UTC' }),
    });
    const msg = h.mailer.sent.find((m) => m.to === email);
    if (!msg) throw new Error('verify mail not sent');
    const href = msg.html.match(/href="([^"]+)"/)![1] as string;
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
    return { cookie: `${SESSION_COOKIE}=${cookieVal}` };
  }

  function extractResetToken(html: string): string {
    const href = html.match(/href="([^"]+)"/)![1] as string;
    return new URL(href).searchParams.get('token')!;
  }

  it('forgot always returns 202', async () => {
    const res = await h.app.request('/auth/password/forgot', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email: `nobody-${crypto.randomUUID()}@example.com` }),
    });
    expect(res.status).toBe(202);
  });

  it('forgot sends a reset mail for a known email', async () => {
    const email = `forgot-${crypto.randomUUID()}@example.com`;
    await registerAndVerify(email);
    const before = h.mailer.sent.length;

    const res = await h.app.request('/auth/password/forgot', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email }),
    });
    expect(res.status).toBe(202);
    expect(h.mailer.sent.length).toBe(before + 1);
  });

  it('reset link is single use and updates the password', async () => {
    const email = `reset-${crypto.randomUUID()}@example.com`;
    await registerAndVerify(email, 'original-password-123');

    await h.app.request('/auth/password/forgot', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email }),
    });
    const msg = h.mailer.sent.filter((m) => m.to === email).pop()!;
    const token = extractResetToken(msg.html);

    const res = await h.app.request('/auth/password/reset', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ token, password: 'brand-new-password-456' }),
    });
    expect(res.status).toBe(204);

    // old password no longer works
    const loginOld = await h.app.request('/auth/login', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email, password: 'original-password-123' }),
    });
    expect(loginOld.status).toBe(401);

    // new password works
    const loginNew = await h.app.request('/auth/login', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email, password: 'brand-new-password-456' }),
    });
    expect(loginNew.status).toBe(200);

    // token cannot be reused
    const reused = await h.app.request('/auth/password/reset', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ token, password: 'yet-another-password-789' }),
    });
    expect(reused.status).toBe(404);
    const body = (await reused.json()) as { error: { code: string } };
    expect(body.error.code).toBe('not_found');
  });

  it('reset revokes other sessions', async () => {
    const email = `revoke-${crypto.randomUUID()}@example.com`;
    await registerAndVerify(email, 'original-password-123');

    const [user] = await h.db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);

    await h.app.request('/auth/password/forgot', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email }),
    });
    const msg = h.mailer.sent.filter((m) => m.to === email).pop()!;
    const token = extractResetToken(msg.html);

    await h.app.request('/auth/password/reset', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ token, password: 'brand-new-password-456' }),
    });

    const rows = await h.db.select().from(sessionsTable).where(eq(sessionsTable.userId, user!.id));
    expect(rows.every((r) => r.revokedAt !== null)).toBe(true);
  });

  /** Signs in, running `change` while the password check is held open. */
  async function loginAround(
    email: string,
    password: string,
    change: () => Promise<unknown>,
  ): Promise<Response> {
    const real = passwordHasher.verify;
    let entered = () => {};
    const atCheck = new Promise<void>((resolve) => (entered = resolve));
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const spy = vi.spyOn(passwordHasher, 'verify').mockImplementationOnce(async (given, hash) => {
      entered();
      await gate;
      return real(given, hash);
    });
    try {
      const answer = h.app.request('/auth/login', {
        method: 'POST',
        headers: withCsrf(),
        body: JSON.stringify({ email, password }),
      });
      await atCheck;
      await change();
      release();
      return await answer;
    } finally {
      release();
      spy.mockRestore();
    }
  }

  describe('sign-in re-checks the password before it answers', () => {
    it('refuses, and revokes its session, when the password has been replaced', async () => {
      const email = `recheck-${crypto.randomUUID()}@example.com`;
      await registerAndVerify(email, 'original-password-123');
      const [user] = await h.db.select().from(usersTable).where(eq(usersTable.email, email));

      const res = await loginAround(email, 'original-password-123', async () => {
        await h.app.request('/auth/password/forgot', {
          method: 'POST',
          headers: withCsrf(),
          body: JSON.stringify({ email }),
        });
        const msg = h.mailer.sent.filter((m) => m.to === email).pop()!;
        const reset = await h.app.request('/auth/password/reset', {
          method: 'POST',
          headers: withCsrf(),
          body: JSON.stringify({
            token: extractResetToken(msg.html),
            password: 'brand-new-password-456',
          }),
        });
        expect(reset.status).toBe(204);
      });

      expect(res.status).toBe(401);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe('unauthenticated');
      const rows = await h.db
        .select()
        .from(sessionsTable)
        .where(eq(sessionsTable.userId, user!.id));
      // One from confirming the address, one from this sign-in.
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.revokedAt !== null)).toBe(true);
    });

    it('accepts when the stored hash changed and the password still matches', async () => {
      const email = `rehash-${crypto.randomUUID()}@example.com`;
      await registerAndVerify(email, 'original-password-123');

      const res = await loginAround(email, 'original-password-123', async () => {
        await h.db
          .update(usersTable)
          .set({ passwordHash: await passwordHasher.hash('original-password-123') })
          .where(eq(usersTable.email, email));
      });

      expect(res.status).toBe(200);
    });

    it('never puts the old password back when it is replaced during the rehash', async () => {
      const email = `rehash-race-${crypto.randomUUID()}@example.com`;
      await registerAndVerify(email, 'original-password-123');
      const real = passwordHasher.hash;
      const stale = vi.spyOn(passwordHasher, 'needsRehash').mockReturnValueOnce(true);
      const hash = vi.spyOn(passwordHasher, 'hash').mockImplementationOnce(async (given) => {
        await h.db
          .update(usersTable)
          .set({ passwordHash: await real('brand-new-password-456') })
          .where(eq(usersTable.email, email));
        return real(given);
      });
      try {
        await h.app.request('/auth/login', {
          method: 'POST',
          headers: withCsrf(),
          body: JSON.stringify({ email, password: 'original-password-123' }),
        });
        expect(hash).toHaveBeenCalledTimes(1);
      } finally {
        stale.mockRestore();
        hash.mockRestore();
      }

      const [user] = await h.db.select().from(usersTable).where(eq(usersTable.email, email));
      expect(await passwordHasher.verify('brand-new-password-456', user!.passwordHash!)).toBe(true);
    });
  });

  it('expired reset token returns a clear error', async () => {
    const email = `expired-${crypto.randomUUID()}@example.com`;
    await registerAndVerify(email);

    h.clock.set(new Date('2026-09-18T00:00:00Z'));
    await h.app.request('/auth/password/forgot', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ email }),
    });
    const msg = h.mailer.sent.filter((m) => m.to === email).pop()!;
    const token = extractResetToken(msg.html);

    // 20 minute expiry: jump forward 21 minutes
    h.clock.set(new Date('2026-09-18T00:21:00Z'));

    const res = await h.app.request('/auth/password/reset', {
      method: 'POST',
      headers: withCsrf(),
      body: JSON.stringify({ token, password: 'brand-new-password-456' }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('not_found');
  });
});

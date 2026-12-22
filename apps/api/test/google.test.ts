import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { eq, and } from 'drizzle-orm';
import {
  auditLog,
  captureTokens,
  connectedAccounts,
  emailTokens,
  expenses,
  notionConnections,
  oauthAccounts,
  users,
} from '@desk/db';
import { startHarness, type Harness } from './harness.js';

const CLIENT_ID = 'test-client-id';
const ISSUER = 'https://accounts.google.com';
const DISCOVERY_URL = `${ISSUER}/.well-known/openid-configuration`;
const AUTH_ENDPOINT = `${ISSUER}/o/oauth2/v2/auth`;
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

/** Picks the OAuth state cookie's `name=value` pair out of a `Set-Cookie` header (the csrf
 * middleware also issues `__Host-desk_csrf` on GET, so the header can carry more than one cookie). */
function cookiePair(setCookie: string): string {
  const pair = setCookie
    .split(/,\s*(?=[^;,]+=)/)
    .map((c) => c.split(';')[0]!)
    .find((c) => c.startsWith('desk_oauth'));
  if (!pair) throw new Error(`no oauth cookie in: ${setCookie}`);
  return pair;
}

describe('GET /auth/google/start + /auth/google/callback', () => {
  let harness: Harness;
  let publicJwk: Record<string, unknown>;
  let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

  beforeAll(async () => {
    harness = await startHarness();
    const { publicKey, privateKey: priv } = await generateKeyPair('RS256');
    privateKey = priv;
    publicJwk = { ...(await exportJWK(publicKey)), kid: 'test-kid', alg: 'RS256', use: 'sig' };
  });

  afterAll(async () => {
    await harness.close();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Stubs global fetch for discovery, JWKS and token-exchange, and for the ID token returns
   * one signed with the test keypair carrying the given claims. */
  function stubGoogle(idTokenClaims: {
    sub: string;
    email: string;
    email_verified: boolean;
  }): void {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        const url = String(input instanceof Request ? input.url : input);

        if (url === DISCOVERY_URL) {
          return new Response(
            JSON.stringify({
              issuer: ISSUER,
              authorization_endpoint: AUTH_ENDPOINT,
              token_endpoint: TOKEN_ENDPOINT,
              jwks_uri: JWKS_URL,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        if (url === JWKS_URL) {
          return new Response(JSON.stringify({ keys: [publicJwk] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }

        if (url === TOKEN_ENDPOINT) {
          const idToken = await new SignJWT({
            email: idTokenClaims.email,
            email_verified: idTokenClaims.email_verified,
          })
            .setProtectedHeader({ alg: 'RS256', kid: 'test-kid' })
            .setSubject(idTokenClaims.sub)
            .setIssuer(ISSUER)
            .setAudience(CLIENT_ID)
            .setIssuedAt()
            .setExpirationTime('10m')
            .sign(privateKey);
          return new Response(JSON.stringify({ id_token: idToken, access_token: 'fake' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }

        throw new Error(`unexpected fetch in test: ${url} ${JSON.stringify(init)}`);
      }) as unknown as typeof fetch,
    );
  }

  /** Runs /auth/google/start to get a valid state+verifier cookie, then hits /callback with it. */
  async function runCallback(query: string, cookies = ''): Promise<Response> {
    const startRes = await harness.app.request('/auth/google/start');
    expect(startRes.status).toBe(302);
    const setCookie = startRes.headers.get('set-cookie');
    if (!setCookie) throw new Error('expected /auth/google/start to set a cookie');
    const location = new URL(startRes.headers.get('location')!);
    const state = location.searchParams.get('state')!;

    return harness.app.request(`/auth/google/callback?code=fake-code&state=${state}${query}`, {
      headers: { cookie: cookiePair(setCookie) + (cookies ? `; ${cookies}` : '') },
    });
  }

  it('creates a new user on first sign-in with a verified email', async () => {
    stubGoogle({ sub: 'google-sub-new', email: 'brandnew@example.com', email_verified: true });

    const res = await runCallback('');

    expect(res.status).toBe(302);
    expect(res.headers.get('set-cookie')).toMatch(/desk_session/);

    const [user] = await harness.db
      .select()
      .from(users)
      .where(eq(users.email, 'brandnew@example.com'));
    expect(user).toBeDefined();
    expect(user!.emailVerifiedAt).not.toBeNull();

    const [link] = await harness.db
      .select()
      .from(oauthAccounts)
      .where(
        and(
          eq(oauthAccounts.provider, 'google'),
          eq(oauthAccounts.providerSubject, 'google-sub-new'),
        ),
      );
    expect(link).toBeDefined();
    expect(link!.userId).toBe(user!.id);
  });

  /** An unverified password account holding one of everything a stranger could have planted. */
  async function seedUnverified(email: string) {
    const victim = await harness.asUser(email);
    const cat = (await (
      await victim.post('/categories', { name: 'Studio', colour: '#1f6e5a' })
    ).json()) as {
      category: { id: string };
    };
    const expense = await victim.post('/expenses', {
      description: 'Kept',
      amount: { minor: 500, currency: 'GBP' },
      date: '2026-09-05',
      categoryId: cat.category.id,
      paidWith: 'card',
      kind: 'variable',
    });
    expect(expense.status).toBe(201);
    const { secret } = (await (await victim.post('/capture/tokens/generic/rotate')).json()) as {
      secret: string;
    };
    await harness.db.insert(notionConnections).values({
      userId: victim.userId,
      workspaceId: 'w',
      workspaceName: 'W',
      botId: 'b',
      accessTokenEnc: new Uint8Array([1]),
      refreshTokenEnc: new Uint8Array([2]),
      direction: 'both',
      status: 'connected',
    });
    await harness.db.insert(connectedAccounts).values({
      userId: victim.userId,
      provider: 'google',
      address: email,
      label: 'Planted',
      credentialEnc: new Uint8Array([1]),
      status: 'connected',
      nextRefreshAt: new Date(),
    });
    await harness.db.insert(emailTokens).values({
      userId: victim.userId,
      purpose: 'reset',
      tokenHash: `hash-${email}`,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    return { victim, secret };
  }

  it('claims an unverified password account: keeps its data, drops every way in that predates Google sign-in', async () => {
    const { victim, secret } = await seedUnverified('victim@example.com');
    stubGoogle({ sub: 'google-sub-claim', email: 'victim@example.com', email_verified: true });

    const res = await runCallback('');

    expect(res.status).toBe(302);
    expect((await victim.get('/me')).status).toBe(401);
    const login = await harness.app.request('/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': 'x',
        cookie: '__Host-desk_csrf=x',
      },
      body: JSON.stringify({ email: 'victim@example.com', password: 'test-password' }),
    });
    expect(login.status).toBe(401);
    const hook = await harness.app.request(`/hooks/generic/${secret}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount: '1.00', currency: 'GBP', description: 'x' }),
    });
    expect(hook.status).toBe(404);

    const id = victim.userId;
    const notion = await harness.db
      .select()
      .from(notionConnections)
      .where(eq(notionConnections.userId, id));
    expect(notion).toHaveLength(1);
    expect(notion[0]!.status).toBe('disconnected');
    expect(notion[0]!.accessTokenEnc).toHaveLength(0);
    expect(notion[0]!.refreshTokenEnc).toBeNull();
    expect(
      await harness.db.select().from(connectedAccounts).where(eq(connectedAccounts.userId, id)),
    ).toHaveLength(0);
    expect(
      await harness.db.select().from(captureTokens).where(eq(captureTokens.userId, id)),
    ).toHaveLength(0);
    expect(
      await harness.db.select().from(emailTokens).where(eq(emailTokens.userId, id)),
    ).toHaveLength(0);
    expect(await harness.db.select().from(expenses).where(eq(expenses.userId, id))).toHaveLength(1);

    const [user] = await harness.db.select().from(users).where(eq(users.id, id));
    expect(user!.emailVerifiedAt).not.toBeNull();
    expect(user!.passwordHash).toBeNull();
    const [link] = await harness.db
      .select()
      .from(oauthAccounts)
      .where(eq(oauthAccounts.providerSubject, 'google-sub-claim'));
    expect(link!.userId).toBe(id);
    const audit = await harness.db.select().from(auditLog).where(eq(auditLog.userId, id));
    expect(audit.filter((a) => a.action === 'google.claim')).toHaveLength(1);

    const session = /(__Host-desk_session=[^;]+)/.exec(res.headers.get('set-cookie')!)![1]!;
    const me = await harness.app.request('/me', { headers: { cookie: session } });
    expect(me.status).toBe(200);
  });

  const PASSWORD = 'registered-long-password-1';
  const CSRF_HEADERS = {
    'content-type': 'application/json',
    'x-csrf-token': 'x',
    cookie: '__Host-desk_csrf=x',
  };

  const post = (path: string, body: unknown) =>
    harness.app.request(path, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify(body),
    });

  /** Signs `email` up and returns the sign-up cookie that browser now holds. */
  async function register(email: string): Promise<string> {
    const res = await post('/auth/register', {
      email,
      password: PASSWORD,
      defaultCurrency: 'GBP',
      timeZone: 'UTC',
    });
    expect(res.status).toBe(202);
    return /__Host-desk_signup=[^;]+/.exec(res.headers.get('set-cookie')!)![0];
  }

  it.each(['cookie', 'session'] as const)(
    'keeps the password and connections with %s proof',
    async (kind) => {
      const email = `kept-${kind}@example.com`;
      const signup = await register(email);
      const { victim, secret } = await seedUnverified(email);
      stubGoogle({ sub: `google-sub-kept-${kind}`, email, email_verified: true });

      const res = await runCallback(
        '',
        kind === 'cookie' ? signup : `__Host-desk_session=${victim.sessionToken}`,
      );
      vi.unstubAllGlobals();

      expect(res.status).toBe(302);
      expect(res.headers.get('set-cookie')).toMatch(/desk_session/);
      expect((await post('/auth/login', { email, password: PASSWORD })).status).toBe(200);
      const hook = await post(`/hooks/generic/${secret}`, {
        amount: '1.00',
        currency: 'GBP',
        description: 'x',
      });
      expect(hook.status).toBe(201);
      const id = victim.userId;
      const [notion] = await harness.db
        .select()
        .from(notionConnections)
        .where(eq(notionConnections.userId, id));
      expect(notion!.status).toBe('connected');
      const [user] = await harness.db.select().from(users).where(eq(users.id, id));
      expect(user!.emailVerifiedAt).not.toBeNull();
      const [link] = await harness.db
        .select()
        .from(oauthAccounts)
        .where(eq(oauthAccounts.providerSubject, `google-sub-kept-${kind}`));
      expect(link!.userId).toBe(id);
      expect((await victim.get('/me')).status).toBe(200);
      const audit = await harness.db.select().from(auditLog).where(eq(auditLog.userId, id));
      expect(audit.filter((a) => a.action === 'verify')).toHaveLength(1);
      expect(audit.filter((a) => a.action === 'google.claim')).toHaveLength(0);
    },
  );

  async function expectTakenOver(userId: string): Promise<void> {
    const [user] = await harness.db.select().from(users).where(eq(users.id, userId));
    expect(user!.passwordHash).toBeNull();
    const [notion] = await harness.db
      .select()
      .from(notionConnections)
      .where(eq(notionConnections.userId, userId));
    expect(notion!.status).toBe('disconnected');
  }

  it('takes over when the browser is signed in to a different account', async () => {
    const email = 'other-session@example.com';
    const { victim } = await seedUnverified(email);
    const other = await harness.asUser('bystander@example.com');
    stubGoogle({ sub: 'google-sub-other-session', email, email_verified: true });

    const res = await runCallback('', `__Host-desk_session=${other.sessionToken}`);

    expect(res.status).toBe(302);
    await expectTakenOver(victim.userId);
  });

  it('takes over when the sign-up cookie is more than 7 days old', async () => {
    const email = 'stale-cookie@example.com';
    const start = harness.clock.now();
    const signup = await register(email);
    const { victim } = await seedUnverified(email);
    stubGoogle({ sub: 'google-sub-stale', email, email_verified: true });
    harness.clock.set(new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000 + 1000));
    try {
      const res = await runCallback('', signup);

      expect(res.status).toBe(302);
      await expectTakenOver(victim.userId);
    } finally {
      harness.clock.set(start);
    }
  });

  it('takes over when the sign-up cookie belongs to another account', async () => {
    const email = 'foreign-cookie@example.com';
    await register(email);
    const foreign = await register('foreign-cookie-owner@example.com');
    const { victim } = await seedUnverified(email);
    stubGoogle({ sub: 'google-sub-foreign', email, email_verified: true });

    const res = await runCallback('', foreign);

    expect(res.status).toBe(302);
    await expectTakenOver(victim.userId);
  });

  it('a claim that fails part-way is repeated in full on the next sign-in', async () => {
    const { victim } = await seedUnverified('halfway@example.com');
    stubGoogle({ sub: 'google-sub-half', email: 'halfway@example.com', email_verified: true });

    const spy = vi.spyOn(harness.db, 'transaction').mockRejectedValueOnce(new Error('boom'));
    const failed = await runCallback('');
    spy.mockRestore();

    expect(failed.status).toBe(500);
    const [mid] = await harness.db.select().from(users).where(eq(users.id, victim.userId));
    expect(mid!.emailVerifiedAt).toBeNull();
    expect(
      await harness.db
        .select()
        .from(oauthAccounts)
        .where(eq(oauthAccounts.providerSubject, 'google-sub-half')),
    ).toHaveLength(0);

    const res = await runCallback('');
    expect(res.status).toBe(302);
    const [done] = await harness.db.select().from(users).where(eq(users.id, victim.userId));
    expect(done!.emailVerifiedAt).not.toBeNull();
    expect(done!.passwordHash).toBeNull();
    expect(
      await harness.db
        .select()
        .from(oauthAccounts)
        .where(eq(oauthAccounts.providerSubject, 'google-sub-half')),
    ).toHaveLength(1);
  });

  it('links a verified Google email to an existing password account', async () => {
    const existing = await harness.asUser('has-a-password@example.com');
    await harness.db
      .update(users)
      .set({ emailVerifiedAt: new Date() })
      .where(eq(users.id, existing.userId));
    stubGoogle({
      sub: 'google-sub-link',
      email: 'has-a-password@example.com',
      email_verified: true,
    });

    const res = await runCallback('');

    expect(res.status).toBe(302);
    const [link] = await harness.db
      .select()
      .from(oauthAccounts)
      .where(
        and(
          eq(oauthAccounts.provider, 'google'),
          eq(oauthAccounts.providerSubject, 'google-sub-link'),
        ),
      );
    expect(link).toBeDefined();
    expect(link!.userId).toBe(existing.userId);

    // Linking is additive only — the password the user already had must still be there.
    const [user] = await harness.db.select().from(users).where(eq(users.id, existing.userId));
    expect(user!.passwordHash).not.toBeNull();
    expect((await existing.get('/me')).status).toBe(200);
  });

  it('refuses an unverified Google email without creating or linking anything', async () => {
    stubGoogle({
      sub: 'google-sub-unverified',
      email: 'unverified@example.com',
      email_verified: false,
    });

    const res = await runCallback('');

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('validation_failed');

    const [user] = await harness.db
      .select()
      .from(users)
      .where(eq(users.email, 'unverified@example.com'));
    expect(user).toBeUndefined();
    const [link] = await harness.db
      .select()
      .from(oauthAccounts)
      .where(eq(oauthAccounts.providerSubject, 'google-sub-unverified'));
    expect(link).toBeUndefined();
  });

  // "remove-last-method refused" (per the task list) is enforced by DELETE /me/oauth/:provider
  // and DELETE /me/password (T042) — routes that don't exist yet. Google sign-in itself is
  // additive-only (it only ever creates a user or adds an oauth_accounts link, see the second
  // test above), so there is nothing to refuse at this layer; the guard belongs with T042.
});

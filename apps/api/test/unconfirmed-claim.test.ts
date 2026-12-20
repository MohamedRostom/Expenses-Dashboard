import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  captureTokens,
  connectedAccounts,
  emailTokens,
  expenses,
  notionConnections,
  users,
} from '@desk/db';
import { startHarness, type Harness } from './harness.js';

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
    h = await startHarness();
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  function post(path: string, body: unknown): Promise<Response> | Response {
    return h.app.request(path, {
      method: 'POST',
      headers: JSON_HEADERS,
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
    return { notion: notion.length, accounts: accounts.length, capture: capture.length };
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
});

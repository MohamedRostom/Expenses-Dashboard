import { eq } from 'drizzle-orm';
import type { users } from '@desk/db';
import { emailTokens, auditLog, users as usersTable } from '@desk/db';
import type { PasswordHasher } from '../adapters/password.js';
import type { Session } from '../adapters/session-store.js';
import type { Mailer } from '../adapters/mailer.js';
import type { BreachChecker } from '../adapters/breach-checker.js';
import { ApiError } from '../lib/api-error.js';
import { verifyMail } from '../mail/verify.js';
import { resetMail } from '../mail/reset.js';
import { seedDefaultCategories } from './categories.js';
import { claimUnverified, type ClaimDeps } from './claim-account.js';

type UserRow = typeof users.$inferSelect;

export type AuthDeps = ClaimDeps & {
  hasher: PasswordHasher;
  mailer: Mailer;
  breachChecker: BreachChecker;
  /** Base origin for links in mail (APP_ORIGIN). */
  appOrigin: string;
};

const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
/** How long an unverified account can sign in before it is locked until verified (FR-001). */
export const UNVERIFIED_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 20 * 60 * 1000;

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function newToken(): string {
  return crypto.randomUUID() + crypto.randomUUID();
}

async function writeAudit(
  deps: AuthDeps,
  input: { userId: string | null; actor: string; action: string; subject: string },
): Promise<void> {
  await deps.db.insert(auditLog).values({
    userId: input.userId,
    actor: input.actor,
    action: input.action,
    subject: input.subject,
  });
}

export async function register(
  deps: AuthDeps,
  input: { email: string; password: string; defaultCurrency: string; timeZone: string },
): Promise<void> {
  const breached = await deps.breachChecker.check(input.password);
  if (breached) {
    throw new ApiError('validation_failed', 'This password has appeared in a data breach', 400, {
      password: 'breached',
    });
  }

  const [existing] = await deps.db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, input.email))
    .limit(1);
  if (existing) {
    // Always 202 — do not reveal that the email already has an account.
    return;
  }

  const passwordHash = await deps.hasher.hash(input.password);
  const [user] = await deps.db
    .insert(usersTable)
    .values({
      email: input.email,
      passwordHash,
      defaultCurrency: input.defaultCurrency,
      timeZone: input.timeZone,
    })
    .returning();
  if (!user) throw new Error('register: insert returned no row');

  await seedDefaultCategories(deps.db, user.id);
  // FR-001: the account is usable unverified for UNVERIFIED_GRACE_MS, so a mail outage must not
  // fail sign-up — before, the user row was already committed, the request 500'd, and every retry
  // hit the "already exists" 202 no-op. Settings offers "Resend" for exactly this case.
  try {
    await sendVerifyMail(deps, user);
  } catch (err) {
    console.error('register: verify mail failed; account kept unverified', {
      userId: user.id,
      err,
    });
  }
  await writeAudit(deps, { userId: user.id, actor: user.id, action: 'register', subject: user.id });
}

async function sendVerifyMail(deps: AuthDeps, user: UserRow): Promise<void> {
  const token = newToken();
  const tokenHash = await hashToken(token);
  const now = deps.clock.now();
  await deps.db.insert(emailTokens).values({
    userId: user.id,
    purpose: 'verify',
    tokenHash,
    expiresAt: new Date(now.getTime() + VERIFY_TOKEN_TTL_MS),
  });
  const link = `${deps.appOrigin}/verify?token=${encodeURIComponent(token)}`;
  const mail = verifyMail(link);
  await deps.mailer.send({ to: user.email, subject: mail.subject, html: mail.html });
}

async function consumeEmailToken(
  deps: AuthDeps,
  token: string,
  purpose: 'verify' | 'reset',
): Promise<{ id: string; userId: string }> {
  const tokenHash = await hashToken(token);
  const [row] = await deps.db
    .select()
    .from(emailTokens)
    .where(eq(emailTokens.tokenHash, tokenHash))
    .limit(1);
  const now = deps.clock.now();
  if (!row || row.purpose !== purpose || row.usedAt || row.expiresAt.getTime() < now.getTime()) {
    throw new ApiError('not_found', 'This link is invalid or has expired', 404);
  }
  await deps.db.update(emailTokens).set({ usedAt: now }).where(eq(emailTokens.id, row.id));
  return { id: row.id, userId: row.userId };
}

async function createSessionFor(
  deps: AuthDeps,
  userId: string,
  meta?: { userAgent?: string | null; ip?: string | null },
): Promise<{ token: string; session: Session }> {
  const token = newToken();
  const tokenHash = await hashToken(token);
  const session = await deps.sessions.create({
    userId,
    tokenHash,
    userAgent: meta?.userAgent ?? null,
    ip: meta?.ip ?? null,
  });
  return { token, session };
}

export async function verify(
  deps: AuthDeps,
  input: { token: string },
  meta?: { userAgent?: string | null; ip?: string | null },
): Promise<{ user: UserRow; sessionToken: string }> {
  const { userId } = await consumeEmailToken(deps, input.token, 'verify');
  const now = deps.clock.now();
  await deps.db.update(usersTable).set({ emailVerifiedAt: now }).where(eq(usersTable.id, userId));
  const [user] = await deps.db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  if (!user) throw new Error('verify: user not found after update');

  const { token: sessionToken } = await createSessionFor(deps, userId, meta);
  await writeAudit(deps, { userId, actor: userId, action: 'verify', subject: userId });
  return { user, sessionToken };
}

export async function login(
  deps: AuthDeps,
  input: { email: string; password: string },
  meta?: { userAgent?: string | null; ip?: string | null },
): Promise<{ user: UserRow; sessionToken: string }> {
  const [user] = await deps.db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, input.email))
    .limit(1);

  if (!user || !user.passwordHash) {
    // Constant-shape failure: don't leak whether the email exists.
    throw new ApiError('unauthenticated', 'Invalid email or password', 401);
  }

  const ok = await deps.hasher.verify(input.password, user.passwordHash);
  if (!ok) {
    throw new ApiError('unauthenticated', 'Invalid email or password', 401);
  }

  // FR-001: unverified accounts can sign in for their first 7 days (Settings shows them as
  // unverified), then are locked until verified — never deleted once used (housekeeping.ts).
  // Checked after password verify so a bad password still gets the generic 401.
  if (
    !user.emailVerifiedAt &&
    deps.clock.now().getTime() - user.createdAt.getTime() > UNVERIFIED_GRACE_MS
  ) {
    throw new ApiError('email_unverified', 'Confirm your email before signing in', 403);
  }

  if (deps.hasher.needsRehash(user.passwordHash)) {
    const rehashed = await deps.hasher.hash(input.password);
    await deps.db
      .update(usersTable)
      .set({ passwordHash: rehashed })
      .where(eq(usersTable.id, user.id));
  }

  const { token: sessionToken } = await createSessionFor(deps, user.id, meta);
  await writeAudit(deps, { userId: user.id, actor: user.id, action: 'login', subject: user.id });
  return { user, sessionToken };
}

export async function logout(
  deps: AuthDeps,
  tokenHash: string,
  userId: string | null,
): Promise<void> {
  await deps.sessions.revoke(tokenHash);
  await writeAudit(deps, {
    userId,
    actor: userId ?? 'unknown',
    action: 'logout',
    subject: userId ?? 'unknown',
  });
}

/** Was previously unreachable: VerifyView's "Get a new link" sent the user to /register, but
 * register() is a silent no-op for an already-existing email (even an unverified one, per its
 * own no-enumeration rule) — an expired verify link had no way to actually get a new one. Same
 * enumeration-safe shape as forgotPassword: always resolves, only sends when there's an
 * unverified account to send it to. */
export async function resendVerification(deps: AuthDeps, input: { email: string }): Promise<void> {
  const [user] = await deps.db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, input.email))
    .limit(1);
  if (!user || user.emailVerifiedAt) return;
  await sendVerifyMail(deps, user);
}

export async function forgotPassword(deps: AuthDeps, input: { email: string }): Promise<void> {
  const [user] = await deps.db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, input.email))
    .limit(1);
  if (!user) return; // always 202, no enumeration

  const token = newToken();
  const tokenHash = await hashToken(token);
  const now = deps.clock.now();
  await deps.db.insert(emailTokens).values({
    userId: user.id,
    purpose: 'reset',
    tokenHash,
    expiresAt: new Date(now.getTime() + RESET_TOKEN_TTL_MS),
  });
  const link = `${deps.appOrigin}/reset?token=${encodeURIComponent(token)}`;
  const mail = resetMail(link);
  await deps.mailer.send({ to: user.email, subject: mail.subject, html: mail.html });
  await writeAudit(deps, {
    userId: user.id,
    actor: user.id,
    action: 'password.forgot',
    subject: user.id,
  });
}

export async function resetPassword(
  deps: AuthDeps,
  input: { token: string; password: string },
): Promise<void> {
  const breached = await deps.breachChecker.check(input.password);
  if (breached) {
    throw new ApiError('validation_failed', 'This password has appeared in a data breach', 400, {
      password: 'breached',
    });
  }

  const { userId } = await consumeEmailToken(deps, input.token, 'reset');
  const passwordHash = await deps.hasher.hash(input.password);
  const [user] = await deps.db
    .select({ emailVerifiedAt: usersTable.emailVerifiedAt })
    .from(usersTable)
    .where(eq(usersTable.id, userId));
  if (user && !user.emailVerifiedAt) {
    // The mailed link proves the address, so this is also the moment it gets confirmed.
    await claimUnverified(deps, userId, async (tx) => {
      await tx.update(usersTable).set({ passwordHash }).where(eq(usersTable.id, userId));
    });
  } else {
    await deps.db.update(usersTable).set({ passwordHash }).where(eq(usersTable.id, userId));
    // Fresh reset: revoke every session, including whichever one the requester currently holds.
    await deps.sessions.revokeAllExcept(userId, '');
  }
  await writeAudit(deps, { userId, actor: userId, action: 'password.reset', subject: userId });
}

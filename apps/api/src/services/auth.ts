import { and, eq } from 'drizzle-orm';
import type { users } from '@desk/db';
import { emailTokens, auditLog, users as usersTable } from '@desk/db';
import type { PasswordHasher } from '../adapters/password.js';
import type { Session } from '../adapters/session-store.js';
import type { Mailer } from '../adapters/mailer.js';
import type { BreachChecker } from '../adapters/breach-checker.js';
import { forUser } from '../lib/after-response.js';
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

export function newToken(): string {
  return crypto.randomUUID() + crypto.randomUUID();
}

/** True for a value `newToken` could have made. */
export function isToken(value: string): boolean {
  return /^[0-9a-f-]{72}$/.test(value);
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

/** Creates the account and returns what is left to do once the response is out: the mail. FR-001:
 * a mail outage must not fail sign-up; signing up again, or "Resend" in Settings, sends another. */
export async function register(
  deps: AuthDeps,
  input: { email: string; password: string; defaultCurrency: string; timeZone: string },
  /** This browser's sign-up cookie: opening the mailed link here later needs no password. */
  signupToken: string,
): Promise<() => Promise<void>> {
  const breached = await deps.breachChecker.check(input.password);
  if (breached) {
    throw new ApiError('validation_failed', 'This password has appeared in a data breach', 400, {
      password: 'breached',
    });
  }

  // Before the look-up, so a known address takes the same work as a new one.
  const passwordHash = await deps.hasher.hash(input.password);
  const [existing] = await deps.db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, input.email))
    .limit(1);
  if (existing) {
    // Always 202 — do not reveal that the email already has an account. FR-001: an unconfirmed one
    // gets its link again. This browser's cookie is not recorded for it: only the browser that set
    // the account's password counts as the one that signed up.
    return () =>
      forUser(existing.id, async () => {
        if (!existing.emailVerifiedAt) await sendVerifyMail(deps, existing);
      });
  }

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
  await deps.db.insert(emailTokens).values({
    userId: user.id,
    purpose: 'signup',
    tokenHash: await signupHash(user.id, signupToken),
    expiresAt: new Date(deps.clock.now().getTime() + UNVERIFIED_GRACE_MS),
  });
  return () =>
    forUser(user.id, async () => {
      await writeAudit(deps, {
        userId: user.id,
        actor: user.id,
        action: 'register',
        subject: user.id,
      });
      await sendVerifyMail(deps, user);
    });
}

/** Hashed with the account id: one browser keeps one cookie for every account it signs up. */
function signupHash(userId: string, signupToken: string): Promise<string> {
  return hashToken(`${userId}:${signupToken}`);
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

async function findEmailToken(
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
  return { id: row.id, userId: row.userId };
}

async function markUsed(deps: AuthDeps, id: string): Promise<void> {
  await deps.db.update(emailTokens).set({ usedAt: deps.clock.now() }).where(eq(emailTokens.id, id));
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

/** What the request shows about who is opening a confirmation link. */
export type VerifyProof = {
  sessionUserId: string | null;
  signupToken: string | null;
  /** Called before a password is checked; throws when there have been too many attempts. */
  guardPassword: (email: string) => Promise<void>;
};

/** The browser alone shows it is the person who signed up: signed in to the account, or holding the
 * cookie of the browser that signed up. */
export async function isSignupBrowser(
  deps: Pick<AuthDeps, 'db' | 'clock'>,
  userId: string,
  proof: Pick<VerifyProof, 'sessionUserId' | 'signupToken'>,
): Promise<boolean> {
  if (proof.sessionUserId === userId) return true;
  if (!proof.signupToken) return false;
  const [row] = await deps.db
    .select()
    .from(emailTokens)
    .where(eq(emailTokens.tokenHash, await signupHash(userId, proof.signupToken)))
    .limit(1);
  return row?.purpose === 'signup' && row.expiresAt.getTime() >= deps.clock.now().getTime();
}

/** The link shows who owns the address; this shows whether they are also the person who signed up:
 * signed in to the account, in the browser that signed up, or able to give the password. */
async function isWhoSignedUp(
  deps: AuthDeps,
  user: UserRow,
  proof: VerifyProof,
  password: string | undefined,
): Promise<boolean> {
  if (await isSignupBrowser(deps, user.id, proof)) return true;
  if (password === undefined) return false;
  await proof.guardPassword(user.email);
  return user.passwordHash !== null && deps.hasher.verify(password, user.passwordHash);
}

export async function verify(
  deps: AuthDeps,
  input: { token: string; password?: string | undefined },
  proof: VerifyProof,
  meta?: { userAgent?: string | null; ip?: string | null },
): Promise<{ user: UserRow; sessionToken: string }> {
  const { id, userId } = await findEmailToken(deps, input.token, 'verify');
  const [found] = await deps.db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  if (!found) throw new Error('verify: user not found for token');
  // Checked before the link is used up, so it still works once the password is given.
  if (!(await isWhoSignedUp(deps, found, proof, input.password))) {
    throw new ApiError('unauthenticated', 'Enter your password to confirm this address', 401);
  }
  await markUsed(deps, id);
  const [user] = await deps.db
    .update(usersTable)
    .set({ emailVerifiedAt: deps.clock.now() })
    .where(eq(usersTable.id, userId))
    .returning();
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
    // Constant-shape failure: the same answer after the same work as a wrong password.
    await deps.hasher.hash(input.password);
    throw new ApiError('unauthenticated', 'Invalid email or password', 401);
  }

  const checkedHash = user.passwordHash;
  const ok = await deps.hasher.verify(input.password, checkedHash);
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

  const { token: sessionToken } = await createSessionFor(deps, user.id, meta);

  // The password is checked again once the session exists.
  const [current] = await deps.db
    .select({ passwordHash: usersTable.passwordHash })
    .from(usersTable)
    .where(eq(usersTable.id, user.id));
  const currentHash = current?.passwordHash;
  if (
    currentHash !== checkedHash &&
    !(currentHash && (await deps.hasher.verify(input.password, currentHash)))
  ) {
    await deps.sessions.revoke(await hashToken(sessionToken));
    throw new ApiError('unauthenticated', 'Invalid email or password', 401);
  }

  if (deps.hasher.needsRehash(checkedHash)) {
    const rehashed = await deps.hasher.hash(input.password);
    await deps.db
      .update(usersTable)
      .set({ passwordHash: rehashed })
      .where(and(eq(usersTable.id, user.id), eq(usersTable.passwordHash, checkedHash)));
  }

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

/** Sends another confirmation link. Same enumeration-safe shape as forgotPassword: always
 * resolves, only sends when there's an unverified account to send it to. */
export async function resendVerification(deps: AuthDeps, input: { email: string }): Promise<void> {
  const [user] = await deps.db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, input.email))
    .limit(1);
  if (!user || user.emailVerifiedAt) return;
  await forUser(user.id, () => sendVerifyMail(deps, user));
}

export async function forgotPassword(deps: AuthDeps, input: { email: string }): Promise<void> {
  const [user] = await deps.db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, input.email))
    .limit(1);
  if (!user) return; // always 202, no enumeration

  await forUser(user.id, async () => {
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

  const { id, userId } = await findEmailToken(deps, input.token, 'reset');
  await markUsed(deps, id);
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

import { eq } from 'drizzle-orm';
import type { Db } from '@desk/db';
import { captureTokens, connectedAccounts, emailTokens, notionConnections, users } from '@desk/db';
import type { SessionStore } from '../adapters/session-store.js';
import type { Clock, JobsDep } from '../app.js';
import type { ConnectionsService } from './connections.js';

export type ClaimDeps = {
  db: Db;
  sessions: SessionStore;
  clock: Clock;
  connections: ConnectionsService;
  revokeNotion?: ((userId: string) => Promise<void>) | undefined;
  jobs?: JobsDep;
};

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Hands an account whose address was never confirmed to someone who has just proved they own
 * that address: keeps its data, drops every way in that predates the proof (password, sessions,
 * mailed links, capture URLs, Notion, connected accounts) and marks the address confirmed.
 * `finish` runs in the last transaction and adds the new owner's own way in.
 */
export async function claimUnverified(
  deps: ClaimDeps,
  userId: string,
  finish: (tx: Tx) => Promise<void>,
): Promise<void> {
  // Close the doors first so nobody can sign in or reconnect anything during the rest.
  await deps.db.update(users).set({ passwordHash: null }).where(eq(users.id, userId));
  await deps.db.delete(emailTokens).where(eq(emailTokens.userId, userId));
  await deps.sessions.revokeAllExcept(userId, '');
  // Best effort: these already swallow provider failures.
  await deps.jobs?.cancelForUser?.(userId);
  await deps.connections.revokeAllForUser(userId);
  await deps.revokeNotion?.(userId);
  // Confirmed goes last: a failed attempt leaves the account unconfirmed, so the next proof
  // repeats the whole claim.
  await deps.db.transaction(async (tx) => {
    await tx.delete(notionConnections).where(eq(notionConnections.userId, userId));
    await tx.delete(connectedAccounts).where(eq(connectedAccounts.userId, userId));
    await tx.delete(captureTokens).where(eq(captureTokens.userId, userId));
    await tx.update(users).set({ emailVerifiedAt: deps.clock.now() }).where(eq(users.id, userId));
    await finish(tx);
  });
}

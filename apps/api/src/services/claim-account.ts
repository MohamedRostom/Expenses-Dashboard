import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '@desk/db';
import {
  captureTokens,
  connectedAccounts,
  emailTokens,
  jobs,
  notionConnections,
  users,
} from '@desk/db';
import type { SessionStore } from '../adapters/session-store.js';
import type { Clock } from '../app.js';
import type { ConnectionsService } from './connections.js';
import { disconnectedValues } from './notion.js';

export type ClaimDeps = {
  db: Db;
  sessions: SessionStore;
  clock: Clock;
  connections: ConnectionsService;
  revokeNotion?: ((userId: string) => Promise<void>) | undefined;
};

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Hands an account whose address was never confirmed to someone who has just proved they own
 * that address: keeps its data, drops every way in that predates the proof (password, sessions,
 * mailed links, capture URLs, connected accounts), disconnects Notion (the row and each expense's
 * page id stay, so a reconnect does not bin imported expenses), cancels the jobs that use those
 * connections and marks the address confirmed.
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
  // Only the jobs that use a connection: a queued currency change is the account's own data.
  await deps.db
    .update(jobs)
    .set({ status: 'failed', error: 'cancelled', finishedAt: deps.clock.now() })
    .where(
      and(
        eq(jobs.userId, userId),
        inArray(jobs.name, ['notion.sync', 'panels.refresh']),
        inArray(jobs.status, ['queued', 'running']),
      ),
    );
  await deps.connections.revokeAllForUser(userId);
  await deps.revokeNotion?.(userId);
  // Confirmed goes last: a failed attempt leaves the account unconfirmed, so the next proof
  // repeats the whole claim.
  await deps.db.transaction(async (tx) => {
    await tx
      .update(notionConnections)
      // The workspace name belongs to whoever connected it, and GET /notion/connection shows it.
      .set({ ...disconnectedValues(deps.clock.now()), workspaceName: '' })
      .where(eq(notionConnections.userId, userId));
    await tx.delete(connectedAccounts).where(eq(connectedAccounts.userId, userId));
    await tx.delete(captureTokens).where(eq(captureTokens.userId, userId));
    await tx.update(users).set({ emailVerifiedAt: deps.clock.now() }).where(eq(users.id, userId));
    await finish(tx);
  });
}

import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { eq } from 'drizzle-orm';
import type { Db } from '@desk/db';
import { users } from '@desk/db';
import type { SessionStore, Session } from '../adapters/session-store.js';

export const SESSION_COOKIE = '__Host-desk_session';
const LAST_ACTIVE_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

export type SessionUser = typeof users.$inferSelect;

export type SessionVariables = {
  user: SessionUser | null;
  session: Session | null;
};

/** SHA-256 of the raw session token, hex-encoded — matches SessionStore.tokenHash (research.md R2). */
async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Loads the session/user for the `__Host-desk_session` cookie if present and valid, and sets
 * them on context (c.get('user'), c.get('session')). Does NOT reject unauthenticated requests —
 * routes requiring auth check c.get('user') themselves and throw an `unauthenticated` ApiError.
 */
// Static assets (the built SPA's JS/CSS/images/fonts, served by node.ts's serveStatic further
// down the same middleware chain) never need a fresh session — skipping them here avoids a
// SELECT+UPDATE on the sessions/users tables for every script and stylesheet a page load pulls
// in, on top of the one that actually mattered for the HTML/API request.
const STATIC_ASSET_RE = /\.(?:js|css|map|png|jpg|jpeg|svg|webp|ico|woff2?|ttf)$/;

export function sessionMiddleware(
  db: Db,
  sessions: SessionStore,
  clock: { now(): Date } = { now: () => new Date() },
): MiddlewareHandler<{ Variables: SessionVariables }> {
  // tokenHash -> userId, ids only: validity still comes from touch() on every request. It lets
  // the user SELECT run alongside touch instead of after it.
  // ponytail: per-process, cleared past 10,000 entries; Stage 2 isolates start empty. Add LRU/TTL if it matters.
  const hints = new Map<string, string>();
  const loadUser = async (id: string) =>
    (await db.select().from(users).where(eq(users.id, id)).limit(1))[0];

  return async (c, next) => {
    c.set('user', null);
    c.set('session', null);

    const token = STATIC_ASSET_RE.test(c.req.path) ? undefined : getCookie(c, SESSION_COOKIE);
    if (token) {
      const tokenHash = await hashToken(token);
      const hinted = hints.get(tokenHash);
      const [session, hintedUser] = await Promise.all([
        sessions.touch(tokenHash),
        hinted ? loadUser(hinted) : undefined,
      ]);
      if (!session) hints.delete(tokenHash);
      if (session) {
        const user =
          hintedUser && hintedUser.id === session.userId
            ? hintedUser
            : await loadUser(session.userId);
        if (user) {
          if (hints.size > 10_000) hints.clear();
          hints.set(tokenHash, user.id);
          c.set('user', user);
          c.set('session', session);

          // Update last_active_at at most once per five minutes per user
          const now = clock.now();
          const shouldUpdate =
            !user.lastActiveAt ||
            now.getTime() - user.lastActiveAt.getTime() > LAST_ACTIVE_THRESHOLD_MS;
          if (shouldUpdate) {
            await db.update(users).set({ lastActiveAt: now }).where(eq(users.id, user.id));
          }
        }
      }
    }

    return next();
  };
}

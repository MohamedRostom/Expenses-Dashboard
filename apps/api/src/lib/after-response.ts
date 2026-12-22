import type { Context } from 'hono';
import { hashUserId, logger as defaultLogger } from '../adapters/logger.js';
import type { RequestLoggerVariables } from '../middleware/request-logger.js';

/** A failure of work done for one user, who need not be the one signed in. */
class UserWorkError extends Error {
  constructor(
    readonly userId: string,
    cause: unknown,
  ) {
    super('work for a user failed', { cause });
  }
}

/** Runs `work`, tagging a failure with the user it was for, so the log line can name them. */
export async function forUser<T>(userId: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    throw new UserWorkError(userId, err);
  }
}

/** Runs `work` without holding up the response. On Workers `waitUntil` keeps it alive once the
 * response is sent; on Node c.executionCtx throws (there is none), so it just runs detached.
 * A failure is logged, never its message, and never reaches the client. */
export function afterResponse(c: Context, label: string, work: () => Promise<unknown>): void {
  const { var: vars } = c as Context<{ Variables: RequestLoggerVariables }>;
  const p = work().catch(async (thrown: unknown) => {
    const tagged = thrown instanceof UserWorkError ? thrown : null;
    const cause = tagged ? tagged.cause : thrown;
    const error = cause instanceof Error ? cause : new Error(String(cause));
    const userId = tagged?.userId ?? vars.user?.id;
    const event = {
      requestId: vars.requestId ?? '',
      hashedUserId: userId ? await hashUserId(userId) : null,
      route: label,
      status: 500,
      durationMs: 0,
      error: error.name,
    };
    // Non-enumerable, as in middleware/request-logger.ts: for Sentry, not for the log line.
    Object.defineProperty(event, 'errorObject', { value: error });
    (vars.logger ?? defaultLogger).log(event);
  });
  try {
    c.executionCtx.waitUntil(p);
  } catch {
    // Node: no executionCtx.
  }
}

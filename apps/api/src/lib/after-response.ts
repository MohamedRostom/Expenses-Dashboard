import type { Context } from 'hono';

/** Runs `work` without holding up the response. On Workers `waitUntil` keeps it alive once the
 * response is sent; on Node c.executionCtx throws (there is none), so it just runs detached.
 * A failure is logged and never reaches the client. */
export function afterResponse(c: Context, label: string, work: () => Promise<unknown>): void {
  const p = work().catch((err: unknown) => console.error(`${label} failed`, err));
  try {
    c.executionCtx.waitUntil(p);
  } catch {
    // Node: no executionCtx.
  }
}

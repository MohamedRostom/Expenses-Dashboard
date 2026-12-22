import type { Context } from 'hono';
import { afterResponse } from './after-response.js';

/** T086: kicks the job runner once, non-blocking, right after a user-triggered enqueue
 * (SC-002) — background refreshes still wait for the JOB_TICK_MS tick. */
export function kickJobsNow(c: Context, runJobsNow: (() => Promise<void>) | undefined): void {
  if (runJobsNow) afterResponse(c, 'jobs:kick', runJobsNow);
}

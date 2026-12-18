import { sql } from 'drizzle-orm';
import type { Db } from '@desk/db';
import { logger as defaultLogger, type Logger } from '../adapters/logger.js';
import type { Clock } from '../app.js';
import type { StocksService } from '../services/stocks.js';
import type { Enqueue } from './widgets-weather-refresh.js';
import type { JobHandler } from './index.js';

import { FAILING_AFTER } from '../services/source-usage.js';

const INTERVAL_MS = 3600_000;
const BACKOFF_MS = 6 * 3600_000;

/**
 * Hourly: marks listings a widget still references as used, then refreshes those whose exchange's
 * refresh instant has passed. A failing pass is logged, never rethrown (the runner would retry the
 * row next to the successor queued below).
 */
export function widgetsStocksRefreshJob(deps: {
  db: Db;
  stocks: Pick<StocksService, 'dueListings' | 'refreshListing'>;
  clock: Clock;
  enqueue: Enqueue;
  logger?: Logger;
}): JobHandler {
  const out = deps.logger ?? defaultLogger;
  // Listing ids are public tickers, never user ids.
  const log = (listingId: string | undefined, outcome: string, error?: string) =>
    out.log({
      requestId: 'widgets-stocks-refresh',
      hashedUserId: null,
      route: 'widgets.stocks_refresh',
      status: outcome === 'gone' ? 200 : 503,
      durationMs: 0,
      event: 'stocks_refresh_outcome',
      outcome,
      ...(listingId ? { listingId } : {}),
      ...(error ? { error } : {}),
    });
  return async () => {
    const now = deps.clock.now();
    try {
      await deps.db.execute(sql`
        UPDATE stock_listings l SET last_used_at = ${now.toISOString()}::timestamptz
        WHERE EXISTS (
          SELECT 1 FROM widgets w WHERE w.kind = 'stocks' AND w.settings->'listings' ? l.id)`);
      // An outage backs off: while the streak is failing, one probe per 6 hours instead of every listing hourly.
      const [state] = (await deps.db.execute(sql`
        SELECT consecutive_failures AS n, last_failure_at AS at FROM widget_source_state
        WHERE source = 'eodhd'`)) as unknown as { n: number; at: Date | null }[];
      const failing = (state?.n ?? 0) >= FAILING_AFTER;
      const backingOff =
        failing && state?.at && now.getTime() - new Date(state.at).getTime() < BACKOFF_MS;
      if (backingOff) log(undefined, 'backing_off');
      let probing = failing;
      for (const id of backingOff ? [] : await deps.stocks.dueListings(now)) {
        let outcome: string;
        try {
          outcome = await deps.stocks.refreshListing(id);
        } catch (e) {
          outcome = 'error';
          log(id, outcome, e instanceof Error ? e.message : String(e));
          if (probing) break;
          continue;
        }
        if (outcome !== 'ok') log(id, outcome);
        // A paused source or spent budget would refuse every remaining listing too.
        if (outcome === 'paused') break;
        if (probing && outcome === 'failed') break; // the probe failed: the source is still down
        probing = false; // the probe got an answer: the rest of the pass goes ahead
      }
    } catch (e) {
      log(undefined, 'pass_failed', e instanceof Error ? e.message : String(e));
    } finally {
      await deps.enqueue(
        'widgets.stocks_refresh',
        {},
        { runAfter: new Date(now.getTime() + INTERVAL_MS) },
      );
    }
  };
}

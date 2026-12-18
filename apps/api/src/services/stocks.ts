import { sql } from 'drizzle-orm';
import type { Db } from '@desk/db';
import { auditLog, stockCloses } from '@desk/db';
import type { ListingResultT } from '@desk/contracts';
import { normaliseQuery } from '@desk/core';
import { ListingGone, SourceError, SourcePaused, type StockSource } from '@desk/connectors/stocks';
import type { Logger } from '../adapters/logger.js';
import { ApiError } from '../lib/api-error.js';
import { pauseUntil, pausedUntil, recordSourceCall } from './source-usage.js';

const SOURCE = 'eodhd';
const CACHE_TTL_MS = 7 * 86400_000;
const HISTORY_DAYS = 370;
/** Share of the daily budget that tracked listings may use up (FR-016). */
const CAPACITY_SHARE = 0.7;
/** Exchange close in local time, the zone it is read in, and the wait before refreshing (research R4). */
const EXCHANGES = {
  US: { zone: 'America/New_York', hour: 16, minute: 0 },
  LSE: { zone: 'Europe/London', hour: 16, minute: 30 },
} as const;
type Exchange = keyof typeof EXCHANGES;
const REFRESH_DELAY_MS = 3 * 3600_000;
/** A listing whose refresh was tried since its instant but not stored is retried after this long. */
const RETRY_AFTER_MS = 6 * 3600_000;
// A listing still being added after this long is abandoned; waiters poll for ~10 s.
const ABANDONED_MS = 2 * 60_000;
const WAIT_MS = 250;
const MAX_WAITS = 40;

type Parts = Record<string, number>;
function zoned(zone: string, at: Date): Parts {
  const out: Parts = {};
  for (const p of new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at)) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return out;
}

/** The zone's offset from UTC at an instant, in ms. */
function offsetMs(zone: string, at: Date): number {
  const p = zoned(zone, at);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - at.getTime();
}

/**
 * The instant a listing becomes due on the exchange's calendar day that `now` falls in:
 * close plus three hours, in the exchange's own zone. Every day has one, weekends included.
 */
export function refreshInstant(exchange: Exchange, now: Date): Date {
  const { zone, hour, minute } = EXCHANGES[exchange];
  const d = zoned(zone, now);
  const wall = Date.UTC(d.year!, d.month! - 1, d.day!, hour, minute) + REFRESH_DELAY_MS;
  // Read the offset at the guess, then again at the result, so a DST change that day is honoured.
  const first = wall - offsetMs(zone, new Date(wall));
  return new Date(wall - offsetMs(zone, new Date(first)));
}

export type RefreshOutcome = 'ok' | 'gone' | 'paused' | 'failed' | 'skipped';

export function createStocksService(deps: {
  db: Db;
  source: StockSource;
  clock: { now(): Date };
  logger: Logger;
  /** STOCKS_DAILY_CALLS */
  dailyCalls: number;
}) {
  const { db, source, clock, logger, dailyCalls } = deps;

  // ponytail: read-then-call, so N concurrent requests can overshoot by N-1 calls; EODHD's own 402/429 then pauses until 00:00 UTC. Reserve atomically (UPDATE … WHERE calls < limit RETURNING) if a paid plan makes overshoot cost money.
  async function withinBudget(): Promise<boolean> {
    const day = clock.now().toISOString().slice(0, 10);
    const rows = (await db.execute(
      sql`SELECT calls FROM widget_source_usage WHERE day = ${day} AND source = ${SOURCE}`,
    )) as unknown as { calls: number }[];
    return (rows[0]?.calls ?? 0) < dailyCalls;
  }

  /** One counted upstream call. Refuses while paused or over budget; maps source failures. */
  // ponytail: read-then-call, so N concurrent requests can overshoot by N-1 calls; EODHD's own 402/429 then pauses until 00:00 UTC. Reserve atomically (UPDATE … WHERE calls < limit RETURNING) if a paid plan makes overshoot cost money.
  async function counted<T>(call: () => Promise<T>): Promise<T> {
    if ((await pausedUntil(db, 'stocks', clock.now())) || !(await withinBudget())) {
      throw new ApiError('source_paused', 'Stock data is paused, try again later', 503);
    }
    try {
      const out = await call();
      await recordSourceCall(db, SOURCE, true, clock.now(), logger);
      return out;
    } catch (e) {
      if (e instanceof ListingGone) {
        // The source answered; the listing is what is missing.
        await recordSourceCall(db, SOURCE, true, clock.now(), logger);
        throw e;
      }
      await recordSourceCall(
        db,
        SOURCE,
        false,
        clock.now(),
        logger,
        e instanceof SourcePaused ? 'limit_reached' : undefined,
      );
      if (e instanceof SourcePaused) {
        const until = new Date(clock.now().getTime() + e.retryAfterMs);
        await pauseUntil(db, 'stocks', until);
        await db.insert(auditLog).values({
          userId: null,
          actor: 'system',
          action: 'stocks.quota_pause',
          subject: SOURCE,
          details: { until: until.toISOString() },
        });
        throw new ApiError('source_paused', 'Stock data is paused, try again later', 503);
      }
      if (e instanceof SourceError) {
        throw new ApiError('source_unreachable', 'Stock data is unavailable', 502);
      }
      throw e;
    }
  }

  async function search(q: string): Promise<ListingResultT[]> {
    const key = normaliseQuery(q).slice(0, 40);
    const fresh = new Date(clock.now().getTime() - CACHE_TTL_MS).toISOString();
    const hit = (await db.execute(
      sql`SELECT results FROM stock_search_cache WHERE query = ${key} AND fetched_at > ${fresh}::timestamptz`,
    )) as unknown as { results: ListingResultT[] }[];
    if (hit[0]) return hit[0].results;
    const results = await counted(() => source.search(key));
    await db.execute(sql`
      INSERT INTO stock_search_cache (query, results, fetched_at)
      VALUES (${key}, ${JSON.stringify(results)}::jsonb, ${clock.now().toISOString()})
      ON CONFLICT (query) DO UPDATE SET results = EXCLUDED.results, fetched_at = EXCLUDED.fetched_at`);
    return results;
  }

  /** Fetches and upserts the last year of closes for a tracked listing. Throws ListingGone or ApiError. */
  async function storeYear(id: string): Promise<void> {
    const now = clock.now();
    const from = new Date(now.getTime() - HISTORY_DAYS * 86400_000).toISOString().slice(0, 10);
    const closes = await counted(() => source.history(id, from, now.toISOString().slice(0, 10)));
    for (let i = 0; i < closes.length; i += 1000) {
      await db
        .insert(stockCloses)
        .values(
          closes.slice(i, i + 1000).map(([tradeDate, closeUnits]) => ({
            listingId: id,
            tradeDate,
            closeUnits,
          })),
        )
        .onConflictDoUpdate({
          target: [stockCloses.listingId, stockCloses.tradeDate],
          set: { closeUnits: sql`excluded.close_units` },
        });
    }
    await db.execute(sql`
      UPDATE stock_listings SET last_ok_at = ${now.toISOString()}, gone_at = NULL WHERE id = ${id}`);
  }

  /**
   * Metadata for an untracked id comes from a search the user already ran. Expired cache rows
   * still match until a new search overwrites them: deliberate, so an add never fails between
   * search and save (the 7-day TTL applies to `search`, not to this lookup).
   */
  async function fromCache(id: string): Promise<ListingResultT | undefined> {
    const rows = (await db.execute(sql`
      SELECT r AS listing FROM stock_search_cache, jsonb_array_elements(results) AS r
      WHERE r->>'id' = ${id} LIMIT 1`)) as unknown as { listing: ListingResultT }[];
    return rows[0]?.listing;
  }

  async function ensureListings(ids: string[]): Promise<void> {
    const capacity = Math.floor(dailyCalls * CAPACITY_SHARE);
    for (const id of ids) {
      let sawInFlight = false;
      for (let wait = 0; ; wait++) {
        const rows = (await db.execute(
          sql`SELECT last_ok_at, last_attempt_at, name FROM stock_listings WHERE id = ${id}`,
        )) as unknown as { last_ok_at: Date | null; last_attempt_at: Date | null; name: string }[];
        const row = rows[0];
        if (row?.last_ok_at) break;
        if (row) {
          // last_ok_at IS NULL means in flight (another request is fetching) or abandoned.
          sawInFlight = true;
          const now = clock.now();
          const cutoff = new Date(now.getTime() - ABANDONED_MS).toISOString();
          if (!row.last_attempt_at || new Date(row.last_attempt_at).toISOString() < cutoff) {
            const claimed = (await db.execute(sql`
              UPDATE stock_listings SET last_attempt_at = ${now.toISOString()}
              WHERE id = ${id} AND last_ok_at IS NULL
                AND (last_attempt_at IS NULL OR last_attempt_at < ${cutoff}::timestamptz)
              RETURNING id`)) as unknown as unknown[];
            if (claimed.length > 0) {
              await fetchOrDelete(id, row.name);
              break;
            }
            continue;
          }
          if (wait >= MAX_WAITS) throw couldNotAdd(row.name);
          await new Promise((r) => setTimeout(r, WAIT_MS));
          continue;
        }
        // The in-flight winner failed and deleted the row: do not make a second source call.
        if (sawInFlight) throw couldNotAdd(id);
        const tracked = (
          (await db.execute(sql`SELECT count(*)::int AS n FROM stock_listings`)) as unknown as {
            n: number;
          }[]
        )[0]!.n;
        if (tracked >= capacity) {
          throw new ApiError('limit_reached', 'This stock cannot be added right now', 409, {
            reason: 'stocks_capacity',
          });
        }
        const meta = await fromCache(id);
        if (!meta) {
          throw new ApiError('validation_failed', 'Search for the stock before adding it', 422);
        }
        const now = clock.now().toISOString();
        // Only the call that inserts the row fetches its history and cleans up after a failure.
        const inserted = (await db.execute(sql`
          INSERT INTO stock_listings (id, ticker, exchange, name, unit, last_attempt_at, last_used_at)
          VALUES (${id}, ${meta.ticker}, ${meta.exchange}, ${meta.name}, ${meta.unit}, ${now}, ${now})
          ON CONFLICT (id) DO NOTHING RETURNING id`)) as unknown as unknown[];
        if (inserted.length === 0) continue;
        await fetchOrDelete(id, meta.name);
        break;
      }
    }
  }

  const couldNotAdd = (name: string) =>
    new ApiError('source_unreachable', `${name} could not be added, try again`, 502);

  async function fetchOrDelete(id: string, name: string): Promise<void> {
    try {
      await storeYear(id);
    } catch (e) {
      // Nothing keeps a listing whose history could not be fetched (FR-015).
      await db.execute(sql`DELETE FROM stock_listings WHERE id = ${id}`);
      if (e instanceof ListingGone) {
        throw new ApiError('not_found', `${name} is no longer available`, 404);
      }
      if (e instanceof ApiError) {
        throw new ApiError(e.code, `${name} could not be added: ${e.message}`, e.status);
      }
      throw e;
    }
  }

  async function refreshListing(id: string): Promise<RefreshOutcome> {
    const now = clock.now().toISOString();
    // Any call that was made stamps the attempt (a failure is retried after 6 h, see dueListings);
    // a pause made no call, so it leaves the listing due.
    const settle = () =>
      db.execute(sql`UPDATE stock_listings SET last_attempt_at = ${now} WHERE id = ${id}`);
    try {
      await storeYear(id);
      await settle();
      return 'ok';
    } catch (e) {
      if (e instanceof ListingGone) {
        await db.execute(
          sql`UPDATE stock_listings SET gone_at = ${now}, last_attempt_at = ${now} WHERE id = ${id}`,
        );
        return 'gone';
      }
      if (e instanceof ApiError) {
        if (e.code === 'source_paused') return 'paused';
        await settle();
        return 'failed';
      }
      throw e;
    }
  }

  /**
   * Ids referenced by a stocks widget with no stored close since the exchange's latest refresh
   * instant and no attempt since it either, or whose last attempt failed 6 h or more ago.
   * Least recently attempted first, so one listing that always fails cannot starve the rest.
   */
  async function dueListings(now: Date): Promise<string[]> {
    const rows = (await db.execute(sql`
      SELECT l.id, l.exchange, l.last_ok_at AS "lastOkAt", l.last_attempt_at AS "lastAttemptAt"
      FROM stock_listings l
      WHERE l.gone_at IS NULL AND EXISTS (
        SELECT 1 FROM widgets w WHERE w.kind = 'stocks' AND w.settings->'listings' ? l.id)
      ORDER BY l.last_attempt_at ASC NULLS FIRST, l.id`)) as unknown as {
      id: string;
      exchange: Exchange;
      lastOkAt: Date | null;
      lastAttemptAt: Date | null;
    }[];
    const retryBefore = now.getTime() - RETRY_AFTER_MS;
    return rows
      .filter((r) => {
        // The latest instant not after `now`: today's if it has passed, else yesterday's.
        let at = refreshInstant(r.exchange, now);
        if (at > now) at = refreshInstant(r.exchange, new Date(now.getTime() - 86_400_000));
        const tried = r.lastAttemptAt && new Date(r.lastAttemptAt);
        return (
          (!r.lastOkAt || new Date(r.lastOkAt) < at) &&
          (!tried || tried < at || tried.getTime() <= retryBefore)
        );
      })
      .map((r) => r.id);
  }

  return { search, ensureListings, refreshListing, withinBudget, dueListings };
}

export type StocksService = ReturnType<typeof createStocksService>;

import { sql, type SQL } from 'drizzle-orm';
import { auditLog, type Db } from '@desk/db';
import {
  SourcePaused,
  type AirQuality,
  type Forecast,
  type WeatherSource,
} from '@desk/connectors/open-meteo';
import type { Logger } from '../adapters/logger.js';
import {
  FAILING_AFTER,
  pausedUntil,
  pauseUntil,
  recordSourceCall,
  type PauseSource,
} from './source-usage.js';

const STALE_MS = 3_600_000;
const ACTIVE_MS = 24 * 3_600_000;
// Under Workers' limit of six open connections per request.
const USER_BATCH = 5;

type WeatherDeps = {
  db: Db;
  source: WeatherSource;
  clock: { now(): Date };
  logger: Logger;
};

const DEGRADED_WINDOW_MS = 10 * 60_000;

async function sourceDegraded(db: Db, source: string, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - DEGRADED_WINDOW_MS).toISOString();
  const rows = (await db.execute(sql`
    SELECT 1 FROM widget_source_state
    WHERE source = ${source} AND consecutive_failures >= ${FAILING_AFTER}
      AND last_failure_at > ${since}::timestamptz`)) as unknown as unknown[];
  return rows.length > 0;
}

/** False for a place (table `places`, unaliased or `p`) that only prayer_times widgets use: it needs
 * no weather. NULL, so kept, for a place with no widget. */
export const needsWeather = (placeId: SQL) => sql`
  (SELECT bool_and(w.kind = 'prayer_times') FROM widgets w WHERE w.place_id = ${placeId})
  IS NOT TRUE`;

type Due = { lat: string; lon: string; active: string | null };

/** What the weather and the air quality refreshes do not share. */
type Feed<T> = {
  source: string;
  pause: PauseSource;
  auditAction: string;
  fetch: (lat: number, lon: number) => Promise<T>;
  /** The distinct places to fetch now. */
  due: (times: { staleBefore: string; activeSince: string }) => Promise<Due[]>;
  store: (d: Due, value: T, iso: string) => Promise<unknown>;
  fail: (d: Due, iso: string) => Promise<unknown>;
};

/** Fetches what is due: five at a time for a waiting user (`inline`), stopping after
 * `FAILING_AFTER` failures in a row, one at a time for the job. Source failures never throw; a
 * refusal (SourcePaused) pauses that source and ends the run. */
async function refresh<T>(deps: WeatherDeps, feed: Feed<T>, inline: boolean) {
  const { db, clock, logger } = deps;
  const now = clock.now();
  if (await pausedUntil(db, feed.pause, now)) return;
  // ponytail: global backoff while the source is degraded; per-row next_attempt_at if needed.
  // Job path only: a single user's new place (inline) still gets its one try.
  if (!inline && (await sourceDegraded(db, feed.source, now))) return;
  const iso = now.toISOString();
  const due = await feed.due({
    staleBefore: new Date(now.getTime() - STALE_MS).toISOString(),
    activeSince: new Date(now.getTime() - ACTIVE_MS).toISOString(),
  });

  // The job goes one at a time and past failures. A waiting user gets a few at once and gives up
  // on a source that keeps failing; places not tried stay due for the job.
  const size = inline ? USER_BATCH : 1;
  let failedInARow = 0;
  let giveUp = false;
  for (let i = 0; i < due.length && !giveUp; i += size) {
    const batch = due.slice(i, i + size);
    const answers = await Promise.allSettled(
      batch.map((d) => feed.fetch(Number(d.lat), Number(d.lon))),
    );
    let pauseMs: number | undefined;
    // Recorded one after another, so the failure streak follows the order of the batch.
    for (const [n, answer] of answers.entries()) {
      const d = batch[n]!;
      if (answer.status === 'rejected') {
        const paused = answer.reason instanceof SourcePaused ? answer.reason : null;
        await recordSourceCall(
          db,
          feed.source,
          false,
          now,
          logger,
          paused ? 'limit_reached' : undefined,
        );
        if (++failedInARow >= FAILING_AFTER && inline) giveUp = true;
        if (paused) {
          pauseMs = Math.max(pauseMs ?? 0, paused.retryAfterMs);
          continue;
        }
        // keep the old figures; B2 reads `error` as cause source_unreachable
        await feed.fail(d, iso);
        continue;
      }
      failedInARow = 0;
      // A failure below (DB, mapping) is not the source's fault: it propagates unrecorded.
      await recordSourceCall(db, feed.source, true, now, logger);
      await feed.store(d, answer.value, iso);
    }
    if (pauseMs !== undefined) {
      const until = new Date(now.getTime() + pauseMs);
      await pauseUntil(db, feed.pause, until);
      await db.insert(auditLog).values({
        actor: 'system',
        action: feed.auditAction,
        subject: 'open_meteo',
        details: { until: until.toISOString() },
      });
      return; // the quota is shared; every further call would be refused too
    }
  }
}

/**
 * Fetches one forecast per distinct rounded (lat, lon), leaving out places that only prayer_times
 * widgets use (they need no weather). Job path: places of users active in the
 * last 24h whose reading is missing, outdated or older than 1h. Inline path (`userId`): that user's
 * places with no reading yet or an outdated one (plus stale ones with `includeStale`). Only rounded
 * coordinates reach the source, and the stored zone is always the one the source returns for them
 * (`auto`), never a client-sent one.
 */
export async function refreshReadings(
  deps: WeatherDeps,
  opts: { userId?: string; includeStale?: boolean } = {},
) {
  const { db, source } = deps;
  const feed: Feed<Forecast> = {
    source: 'open_meteo.forecast',
    pause: 'weather',
    auditAction: 'weather.quota_pause',
    fetch: (lat, lon) => source.forecast(lat, lon, 'auto'),
    async due({ staleBefore, activeSince }) {
      // A reading stored before the rain and UV fields (no key at all; a stored null has one). An
      // empty or absent forecast is not "old": that row follows the age rule.
      const outdated = sql`(r.daily->0 IS NOT NULL AND r.daily->0->'rainChancePct' IS NULL)`;
      const missing = sql`r.lat IS NULL OR ${outdated}`;
      const old = sql`${missing} OR r.fetched_at < ${staleBefore}::timestamptz`;
      const scope = opts.userId
        ? sql`p.user_id = ${opts.userId} AND (${opts.includeStale ? old : missing})`
        : sql`u.last_active_at > ${activeSince}::timestamptz AND (${old})`;
      return (await db.execute(sql`
        SELECT p.lat::text AS lat, p.lon::text AS lon,
               max(u.last_active_at)::text AS active
        FROM places p
        JOIN users u ON u.id = p.user_id
        LEFT JOIN weather_readings r ON r.lat = p.lat AND r.lon = p.lon
        WHERE (${scope}) AND ${needsWeather(sql`p.id`)}
        GROUP BY p.lat, p.lon`)) as unknown as Due[];
    },
    store: (d, f, iso) =>
      db.execute(sql`
        INSERT INTO weather_readings (lat, lon, time_zone, current, daily, fetched_at, last_active_at, error)
        VALUES (${d.lat}, ${d.lon}, ${f.timeZone}, ${JSON.stringify(f.current)}::jsonb,
                ${JSON.stringify(f.daily)}::jsonb, ${iso}::timestamptz,
                coalesce(${d.active}::timestamptz, ${iso}::timestamptz), NULL)
        ON CONFLICT (lat, lon) DO UPDATE SET
          time_zone = EXCLUDED.time_zone, current = EXCLUDED.current, daily = EXCLUDED.daily,
          fetched_at = EXCLUDED.fetched_at, last_active_at = EXCLUDED.last_active_at, error = NULL`),
    // time_zone is NOT NULL: 'UTC' is a placeholder only a failed first call can leave; the next
    // success overwrites it, and no figure reads the zone without a stored forecast.
    fail: (d, iso) =>
      db.execute(sql`
        INSERT INTO weather_readings (lat, lon, time_zone, last_active_at, error)
        VALUES (${d.lat}, ${d.lon}, 'UTC', coalesce(${d.active}::timestamptz, ${iso}::timestamptz), 'source_unreachable')
        ON CONFLICT (lat, lon) DO UPDATE SET error = 'source_unreachable'`),
  };
  await refresh(deps, feed, !!opts.userId);
}

/** As `refreshReadings`, for air quality: only places an air_quality widget shows. */
export async function refreshAir(
  deps: WeatherDeps,
  opts: { userId?: string; includeStale?: boolean } = {},
) {
  const { db, source } = deps;
  const feed: Feed<AirQuality> = {
    source: 'open_meteo.air_quality',
    pause: 'air',
    auditAction: 'air.quota_pause',
    fetch: (lat, lon) => source.airQuality(lat, lon),
    async due({ staleBefore, activeSince }) {
      // No row, or only failed calls so far.
      const missing = sql`r.fetched_at IS NULL`;
      const old = sql`${missing} OR r.fetched_at < ${staleBefore}::timestamptz`;
      const scope = opts.userId
        ? sql`p.user_id = ${opts.userId} AND (${opts.includeStale ? old : missing})`
        : sql`u.last_active_at > ${activeSince}::timestamptz AND (${old})`;
      return (await db.execute(sql`
        SELECT p.lat::text AS lat, p.lon::text AS lon,
               max(u.last_active_at)::text AS active
        FROM widgets w
        JOIN places p ON p.id = w.place_id
        JOIN users u ON u.id = p.user_id
        LEFT JOIN air_readings r ON r.lat = p.lat AND r.lon = p.lon
        WHERE w.kind = 'air_quality' AND ${scope}
        GROUP BY p.lat, p.lon`)) as unknown as Due[];
    },
    store: (d, a, iso) =>
      db.execute(sql`
        INSERT INTO air_readings (lat, lon, current, fetched_at, last_active_at, error)
        VALUES (${d.lat}, ${d.lon}, ${JSON.stringify(a)}::jsonb, ${iso}::timestamptz,
                coalesce(${d.active}::timestamptz, ${iso}::timestamptz), NULL)
        ON CONFLICT (lat, lon) DO UPDATE SET current = EXCLUDED.current,
          fetched_at = EXCLUDED.fetched_at, last_active_at = EXCLUDED.last_active_at, error = NULL`),
    fail: (d, iso) =>
      db.execute(sql`
        INSERT INTO air_readings (lat, lon, last_active_at, error)
        VALUES (${d.lat}, ${d.lon}, coalesce(${d.active}::timestamptz, ${iso}::timestamptz), 'source_unreachable')
        ON CONFLICT (lat, lon) DO UPDATE SET error = 'source_unreachable'`),
  };
  await refresh(deps, feed, !!opts.userId);
}

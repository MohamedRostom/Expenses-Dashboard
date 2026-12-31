import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import {
  airReadings,
  auditLog,
  places as placesTable,
  users,
  weatherReadings,
  widgets as widgetsTable,
  type Db,
} from '@desk/db';
import type {
  HiddenWidgetT,
  PlaceCandidateT,
  WidgetCreateT,
  WidgetPatchT,
  WidgetTypeT,
  WidgetKindT,
  WidgetPageT,
} from '@desk/contracts';
import {
  CURRENCIES,
  MONTH_WIDGET_LIMIT,
  WIDGET_CAP,
  WIDGET_KINDS,
  normaliseSettings,
  roundCoord,
  settingsDescriptor,
  validateSettings,
} from '@desk/core';
import { ApiError } from '../lib/api-error.js';
import { validationError } from '../lib/parse.js';
import type { SessionUser } from '../middleware/session.js';
import { enqueueIfShort } from '../jobs/widgets-rates-backfill.js';
import { todayInTimeZone } from './capture.js';
import { needsWeather } from './weather.js';
import type { StocksService } from './stocks.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Q = Db | Tx;

export type WidgetRow = {
  id: string;
  kind: WidgetKindT;
  position: number;
  starred: boolean;
  settings: Record<string, unknown>;
  place?: PlaceCandidateT;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TYPE_INFO: Record<WidgetKindT, { name: string; description: string }> = {
  currency: {
    name: 'Currency rates',
    description: 'Rates for up to six currencies against yours.',
  },
  weather: { name: 'Weather', description: 'Current weather and a three-day outlook.' },
  sunrise: { name: 'Sunrise and sunset', description: 'Sunrise, sunset and daylight for a place.' },
  spend_pace: { name: 'Spend pace', description: 'This month against budget.' },
  fixed_costs: {
    name: 'Fixed costs left',
    description: 'Fixed costs not yet recorded this month.',
  },
  stocks: {
    name: 'Stocks',
    description: 'Last close and daily change for the companies on your Stocks tab.',
  },
  rain_uv: { name: 'Rain and UV', description: 'Chance of rain and UV index for a place.' },
  countdown: { name: 'Countdown', description: 'Days left until dates you choose.' },
  world_clock: { name: 'World clock', description: 'The time in cities you choose.' },
  air_quality: { name: 'Air quality', description: 'European air quality index for a place.' },
  headlines: {
    name: 'Top headlines',
    description: 'The newest Guardian stories from your topics.',
  },
  prayer_times: {
    name: 'Prayer times',
    description: "The next prayer and the day's times for a place.",
  },
};

const convertible: ReadonlySet<string> = new Set(CURRENCIES.map((c) => c.code));

const round2 = (n: number) => roundCoord(n).toFixed(2);

async function audit(q: Q, userId: string, action: string, subject: string, details?: object) {
  await q.insert(auditLog).values({
    userId,
    actor: 'user',
    action,
    subject,
    ...(details && { details }),
  });
}

export const placeOf = (p: typeof placesTable.$inferSelect): PlaceCandidateT => ({
  name: p.name,
  admin1: p.admin1,
  country: p.country,
  lat: Number(p.lat),
  lon: Number(p.lon),
  timeZone: p.timeZone,
});

function toRow(
  w: typeof widgetsTable.$inferSelect,
  p: typeof placesTable.$inferSelect | null,
): WidgetRow {
  return {
    id: w.id,
    kind: w.kind as WidgetKindT,
    position: w.position,
    starred: w.monthPosition !== null,
    settings: w.settings as Record<string, unknown>,
    ...(p && { place: placeOf(p) }),
  };
}

/** Serialises a user's widget writes so both limits and both orders hold under concurrency. Take it
 * first in the transaction. NO KEY UPDATE, so inserts referencing the user (expenses, sessions,
 * audit) are not blocked meanwhile. */
async function lockUser(tx: Tx, userId: string) {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update');
}

type Stored = { w: typeof widgetsTable.$inferSelect };

const monthOrder = <T extends Stored>(rows: T[]) =>
  rows
    .filter((r) => r.w.monthPosition !== null)
    .sort((a, b) => a.w.monthPosition! - b.w.monthPosition!);

/** The position a newly starred widget takes: last on Month. */
function nextStar(rows: Stored[]): number {
  const taken = monthOrder(rows);
  if (taken.length >= MONTH_WIDGET_LIMIT) {
    throw new ApiError(
      'month_full',
      `Month is full (${MONTH_WIDGET_LIMIT} of ${MONTH_WIDGET_LIMIT}). Unstar one first.`,
      409,
    );
  }
  return (taken.at(-1)?.w.monthPosition ?? -1) + 1;
}

/** Reuse-or-insert on the user's rounded (lat, lon); an existing row is never updated. */
async function ensurePlace(q: Q, userId: string, place: PlaceCandidateT): Promise<string> {
  const lat = round2(place.lat);
  const lon = round2(place.lon);
  const find = async () =>
    (
      await q
        .select({ id: placesTable.id })
        .from(placesTable)
        .where(
          and(eq(placesTable.userId, userId), eq(placesTable.lat, lat), eq(placesTable.lon, lon)),
        )
        .limit(1)
    )[0]?.id;
  const existing = await find();
  if (existing) {
    await audit(q, userId, 'place.chosen', existing);
    return existing;
  }
  await q
    .insert(placesTable)
    .values({
      userId,
      name: place.name,
      admin1: place.admin1,
      country: place.country,
      timeZone: place.timeZone,
      lat,
      lon,
    })
    .onConflictDoNothing();
  const id = (await find())!;
  await audit(q, userId, 'place.chosen', id); // the place id only, never coordinates
  return id;
}

async function ownedPlaceId(q: Q, userId: string, id: string): Promise<string> {
  const [row] = UUID.test(id)
    ? await q
        .select({ id: placesTable.id })
        .from(placesTable)
        .where(and(eq(placesTable.id, id), eq(placesTable.userId, userId)))
    : [];
  if (!row) throw new ApiError('not_found', 'Place not found', 404);
  return row.id;
}

/** Deletes the place when no widget references it any more. */
async function dropIfUnreferenced(q: Q, userId: string, placeId: string | null) {
  if (!placeId) return;
  const [ref] = await q
    .select({ id: widgetsTable.id })
    .from(widgetsTable)
    .where(and(eq(widgetsTable.userId, userId), eq(widgetsTable.placeId, placeId)))
    .limit(1);
  if (ref) return;
  await q
    .delete(placesTable)
    .where(and(eq(placesTable.id, placeId), eq(placesTable.userId, userId)));
  await audit(q, userId, 'place.removed', placeId);
}

/** Throws 422 for invalid settings; answers what to store. */
function check(
  user: SessionUser,
  kind: WidgetKindT,
  settings: unknown,
  previous: string[],
  placeId: string | null,
) {
  const issues = validateSettings(kind, settings, {
    defaultCurrency: user.defaultCurrency,
    convertible,
    previous,
    placeId,
  });
  if (issues.length > 0) throw validationError(issues, 'Invalid widget settings');
  return normaliseSettings(kind, settings);
}

const codesOf = (settings: unknown): string[] => {
  const c = (settings as { currencies?: unknown } | null)?.currencies;
  return Array.isArray(c) ? c.filter((x): x is string => typeof x === 'string') : [];
};

/** Keys whose value differs, for the widget.updated audit row. Values are never logged. */
const changedKeys = (before: Record<string, unknown>, after: Record<string, unknown>) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .sort();

export function createWidgetsService(
  db: Db,
  clock: { now(): Date } = { now: () => new Date() },
  /** Undefined without STOCKS_API_KEY: the stocks kind is then unavailable (spec 008 FR-017). */
  stocks?: StocksService,
) {
  /** T029: queue a rates backfill for each code whose fx_rates history is short. */
  const backfill = (user: SessionUser, settings: unknown) =>
    enqueueIfShort(
      db,
      codesOf(settings),
      user.defaultCurrency,
      todayInTimeZone(user.timeZone, clock.now()),
    );

  const base = (q: Q) =>
    q
      .select({ w: widgetsTable, p: placesTable })
      .from(widgetsTable)
      .leftJoin(placesTable, eq(widgetsTable.placeId, placesTable.id));
  const select = (q: Q, userId: string) =>
    base(q).where(eq(widgetsTable.userId, userId)).orderBy(asc(widgetsTable.position));

  async function load(q: Q, userId: string, id: string) {
    const [row] = UUID.test(id)
      ? await base(q).where(and(eq(widgetsTable.userId, userId), eq(widgetsTable.id, id)))
      : [];
    if (!row) throw new ApiError('not_found', 'Widget not found', 404);
    return row;
  }

  /** Today: every widget. Month: the starred ones in Month's order, plus what it leaves out (for
   * its Add sheet). One select, so a concurrent star cannot put a widget in both or neither. */
  async function list(
    user: SessionUser,
    page: WidgetPageT,
  ): Promise<{ rows: WidgetRow[]; hidden?: HiddenWidgetT[] }> {
    const all = await select(db, user.id);
    const rows = (page === 'month' ? monthOrder(all) : all).map((r) => toRow(r.w, r.p));
    if (page === 'today') return { rows };
    const hidden = all
      .filter((r) => r.w.monthPosition === null)
      .map(({ w, p }) => ({
        id: w.id,
        kind: w.kind as WidgetKindT,
        ...(p && { place: p.name }),
      }));
    return { rows, hidden };
  }

  return {
    list,

    async typesFor(user: SessionUser, flags: Record<string, boolean>): Promise<WidgetTypeT[]> {
      const owned = new Set(
        (
          await db
            .select({ k: widgetsTable.kind })
            .from(widgetsTable)
            .where(eq(widgetsTable.userId, user.id))
        ).map((r) => r.k),
      );
      return WIDGET_KINDS.filter(
        (kind) => (kind !== 'stocks' || stocks) && (flags[`widgets.${kind}`] || owned.has(kind)),
      ).map((kind) => ({
        kind,
        ...TYPE_INFO[kind],
        enabled: !!flags[`widgets.${kind}`],
        needsPlace: settingsDescriptor(kind).requiresPlace,
        settingsSchema: { ...settingsDescriptor(kind) },
      }));
    },

    async create(
      user: SessionUser,
      body: WidgetCreateT,
      flags: Record<string, boolean>,
    ): Promise<WidgetRow> {
      if (!flags[`widgets.${body.kind}`] || (body.kind === 'stocks' && !stocks)) {
        throw new ApiError('not_found', 'This feature is not available', 404);
      }
      const row = await db.transaction(async (tx) => {
        await lockUser(tx, user.id);
        const rows = await select(tx, user.id);
        let settings = body.settings;
        let placeId: string | null = null;
        let previous: string[] = [];
        // Order: a foreign duplicateOf (404), a kind mismatch (422), kind_taken (409), the cap, then
        // month_full.
        if (body.duplicateOf) {
          const src = await load(tx, user.id, body.duplicateOf);
          if (src.w.kind !== body.kind) {
            throw new ApiError('validation_failed', 'duplicateOf has a different kind', 422);
          }
          settings ??= src.w.settings as Record<string, unknown>;
          if (settingsDescriptor(body.kind).requiresPlace) placeId = src.w.placeId;
          previous = codesOf(src.w.settings);
        }
        if (body.kind !== 'weather' && rows.some((r) => r.w.kind === body.kind)) {
          throw new ApiError('kind_taken', `You already have a ${body.kind} widget`, 409);
        }
        if (rows.length >= WIDGET_CAP) {
          throw new ApiError('limit_reached', `At most ${WIDGET_CAP} widgets`, 409);
        }
        // Left out, the widget is starred while Month has room: an old cached app sends nothing.
        const starred = body.starred ?? monthOrder(rows).length < MONTH_WIDGET_LIMIT;
        const monthPosition = starred ? nextStar(rows) : null;
        // A place sent for a kind that needs none is ignored: coordinates are never kept for it.
        const { requiresPlace } = settingsDescriptor(body.kind);
        if (requiresPlace && body.place) placeId = await ensurePlace(tx, user.id, body.place);
        else if (requiresPlace && body.placeId)
          placeId = await ownedPlaceId(tx, user.id, body.placeId);
        if (body.kind !== 'weather' && requiresPlace && !placeId) {
          // contracts/api.md: a sunrise, rain_uv, air_quality or prayer_times widget with no place
          // takes the first weather widget's.
          placeId = rows.find((r) => r.w.kind === 'weather' && r.w.placeId)?.w.placeId ?? null;
          if (!placeId) {
            throw new ApiError('validation_failed', 'Invalid widget settings', 422, {
              place_id: 'place_required',
            });
          }
        }

        settings ??= {};
        const stored = check(user, body.kind, settings, previous, placeId);

        const position = rows.reduce((m, r) => Math.max(m, r.w.position + 1), 0);
        const [w] = await tx
          .insert(widgetsTable)
          .values({
            userId: user.id,
            kind: body.kind,
            position,
            monthPosition,
            settings: stored,
            placeId,
          })
          .returning();
        await audit(tx, user.id, 'widget.add', w!.id, {
          kind: body.kind,
          ...(body.duplicateOf && { duplicateOf: body.duplicateOf }),
        });
        const r = await load(tx, user.id, w!.id);
        return toRow(r.w, r.p);
      });
      await backfill(user, row.settings);
      return row;
    },

    async patch(user: SessionUser, id: string, body: WidgetPatchT): Promise<WidgetRow> {
      const editing = !!(body.settings || body.place || body.placeId);
      const row = await db.transaction(async (tx) => {
        await lockUser(tx, user.id);
        const { w } = await load(tx, user.id, id);
        if (body.starred !== undefined && body.starred !== (w.monthPosition !== null)) {
          const monthPosition = body.starred ? nextStar(await select(tx, user.id)) : null;
          await tx
            .update(widgetsTable)
            .set({ monthPosition, updatedAt: new Date() })
            .where(and(eq(widgetsTable.userId, user.id), eq(widgetsTable.id, w.id)));
          await audit(tx, user.id, body.starred ? 'widget.starred' : 'widget.unstarred', w.id);
        }
        // a star-only change never revalidates what is stored
        if (body.starred !== undefined && !editing) {
          const r = await load(tx, user.id, id);
          return toRow(r.w, r.p);
        }
        const kind = w.kind as WidgetKindT;
        let placeId = w.placeId;
        const { requiresPlace } = settingsDescriptor(kind);
        if (requiresPlace && body.place) placeId = await ensurePlace(tx, user.id, body.place);
        else if (requiresPlace && body.placeId)
          placeId = await ownedPlaceId(tx, user.id, body.placeId);

        const settings = check(
          user,
          kind,
          body.settings ?? w.settings,
          codesOf(w.settings),
          placeId,
        );

        await tx
          .update(widgetsTable)
          .set({ settings, placeId, updatedAt: new Date() })
          .where(and(eq(widgetsTable.userId, user.id), eq(widgetsTable.id, w.id)));
        if (placeId !== w.placeId) await dropIfUnreferenced(tx, user.id, w.placeId);
        const keys = changedKeys(
          w.settings as Record<string, unknown>,
          settings as Record<string, unknown>,
        );
        if (placeId !== w.placeId) keys.push('place');
        if (keys.length > 0) await audit(tx, user.id, 'widget.updated', w.id, { keys });
        const r = await load(tx, user.id, id);
        return toRow(r.w, r.p);
      });
      if (body.starred === undefined || editing) await backfill(user, row.settings);
      return row;
    },

    async remove(user: SessionUser, id: string): Promise<void> {
      await db.transaction(async (tx) => {
        await lockUser(tx, user.id);
        const { w } = await load(tx, user.id, id);
        await tx
          .delete(widgetsTable)
          .where(and(eq(widgetsTable.userId, user.id), eq(widgetsTable.id, w.id)));
        await audit(tx, user.id, 'widget.remove', w.id, { kind: w.kind });
        await dropIfUnreferenced(tx, user.id, w.placeId);
      });
    },

    /** One page's widgets in `ids` order. A foreign id is 404, checked before the set check. */
    async reorder(user: SessionUser, ids: string[], page: WidgetPageT) {
      await db.transaction(async (tx) => {
        await lockUser(tx, user.id);
        const rows = await select(tx, user.id);
        const owned = new Set(rows.map((r) => r.w.id));
        if (ids.some((id) => !owned.has(id))) {
          throw new ApiError('not_found', 'Widget not found', 404);
        }
        const onPage = new Set((page === 'month' ? monthOrder(rows) : rows).map((r) => r.w.id));
        if (
          new Set(ids).size !== ids.length ||
          ids.length !== onPage.size ||
          ids.some((id) => !onPage.has(id))
        ) {
          throw new ApiError('validation_failed', 'ids must list every widget exactly once', 422);
        }
        if (ids.length > 0) {
          // both (user_id, *position) uniques are deferred, so intermediate clashes are fine
          const cases = ids.map((id, i) => sql`when ${id}::uuid then ${i}::int`);
          const order = sql`case ${widgetsTable.id} ${sql.join(cases, sql` `)} end`;
          await tx
            .update(widgetsTable)
            .set(page === 'month' ? { monthPosition: order } : { position: order })
            .where(and(eq(widgetsTable.userId, user.id), inArray(widgetsTable.id, ids)));
        }
        await audit(tx, user.id, 'widget.reorder', user.id);
      });
      return list(user, page);
    },

    /** T067: make the readings behind the caller's places due for the next refresh job. */
    async markDue(user: SessionUser): Promise<number> {
      const due = new Date(clock.now().getTime() - 3_600_000 - 1000).toISOString();
      const mine = db
        .select({ lat: placesTable.lat, lon: placesTable.lon })
        .from(placesTable)
        // Not a prayer-only place: its refresh fetches nothing, and the reading may be shared.
        .where(and(eq(placesTable.userId, user.id), needsWeather(sql`places.id`)));
      const rows = await db
        .update(weatherReadings)
        .set({ fetchedAt: sql`least(${weatherReadings.fetchedAt}, ${due}::timestamptz)` })
        .where(inArray(sql`(${weatherReadings.lat}, ${weatherReadings.lon})`, mine))
        .returning({ lat: weatherReadings.lat });
      const withAir = db
        .select({ lat: placesTable.lat, lon: placesTable.lon })
        .from(widgetsTable)
        .innerJoin(placesTable, eq(widgetsTable.placeId, placesTable.id))
        .where(and(eq(widgetsTable.userId, user.id), eq(widgetsTable.kind, 'air_quality')));
      const air = await db
        .update(airReadings)
        .set({ fetchedAt: sql`least(${airReadings.fetchedAt}, ${due}::timestamptz)` })
        // A row with no fetch time is already due; least() would invent one for it.
        .where(
          and(
            isNotNull(airReadings.fetchedAt),
            inArray(sql`(${airReadings.lat}, ${airReadings.lon})`, withAir),
          ),
        )
        .returning({ lat: airReadings.lat });
      return rows.length + air.length;
    },

    /** GET /me/export: place details repeated per widget, never cached readings. */
    async exportFor(user: SessionUser) {
      return (await select(db, user.id)).map(({ w, p }) => {
        const { kind, position, monthPosition, settings } = w;
        if (!p) return { kind, position, monthPosition, settings };
        const { name, admin1, country, lat, lon } = placeOf(p);
        const place = { name, admin1, country, lat, lon };
        return { kind, position, monthPosition, settings, place };
      });
    },
  };
}

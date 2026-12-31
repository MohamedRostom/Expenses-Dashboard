import { and, asc, eq, gte, inArray, lte, max, or, sql } from 'drizzle-orm';
import {
  airReadings,
  categories,
  expenses,
  fxRates,
  stockCloses,
  stockListings,
  weatherReadings,
  type Db,
} from '@desk/db';
import {
  AIR_ATTRIBUTION,
  WEATHER_ATTRIBUTION,
  type CurrencyRowT,
  type WidgetCauseT,
  type WidgetKindT,
  type StocksListingFiguresT,
  type WidgetStateT,
} from '@desk/contracts';
import type { AirQuality, Forecast } from '@desk/connectors/open-meteo';
import {
  fixedCosts,
  monthSummary,
  prayerSettings,
  rateChanges,
  roundCoord,
  spendPace,
  type RateChange,
} from '@desk/core';
import { wmo } from '@desk/connectors/open-meteo/wmo';
import type { SessionUser } from '../middleware/session.js';
import { toCategoryRow, toExpenseRow } from '../routes/summary.js';
import { todayInTimeZone } from './capture.js';
import { stockListOf } from './stock-list.js';
import type { StocksService } from './stocks.js';
import { FAILING_AFTER, pausedUntil, weatherPausedUntil } from './source-usage.js';

type WidgetFigures = {
  state: WidgetStateT;
  asOf: string;
  cause?: WidgetCauseT;
  figures?: unknown;
};

/** The user's day, computed once per request in their time zone (research R10). Lookups shared
 * by several widgets are memoised here so a strip of N widgets runs each query once. */
type FigureContext = {
  now: Date;
  /** YYYY-MM-DD in the user's time zone. */
  day: string;
  /** First and last day (YYYY-MM-DD) of the month containing `day`. */
  monthStart: string;
  monthEnd: string;
  latestRateDate: () => Promise<string | null>;
  pausedUntil: () => Promise<Date | null>;
  /** Why stocks data is not arriving, if it is not: the stocks pause, else the eodhd streak. */
  stocksCause: () => Promise<WidgetCauseT | undefined>;
  rollups: () => ReturnType<typeof monthRollups>;
  /** Weather readings for every place in the request, keyed by `coordKey`. */
  readings: () => Promise<Map<string, typeof weatherReadings.$inferSelect>>;
  /** As `readings`, for the air quality widgets' places. */
  airReadings: () => Promise<Map<string, typeof airReadings.$inferSelect>>;
  airPausedUntil: () => Promise<Date | null>;
};

const coordKey = (p: { lat: number; lon: number }) =>
  `${roundCoord(p.lat).toFixed(2)}:${roundCoord(p.lon).toFixed(2)}`;

const once = <T>(f: () => Promise<T>) => {
  let p: Promise<T> | undefined;
  return () => (p ??= f());
};

type Built = { state: WidgetStateT; figures?: unknown; cause?: WidgetCauseT; asOf?: string };

type Builder = (
  db: Db,
  user: SessionUser,
  widget: { id: string; settings: unknown; place?: WidgetPlace },
  ctx: FigureContext,
) => Promise<Built>;

type WidgetPlace = { name: string; timeZone: string; lat: number; lon: number };

const toChange = (c: RateChange | null) =>
  c && { pct: Number(c.pct), direction: c.direction, ...(c.since && { since: c.since }) };

/** T030: rows from fx_rates for (code, default) up to the user's day, newest row as the rate. */
const currency: Builder = async (db, user, widget, ctx) => {
  const codes = (widget.settings as { currencies?: string[] }).currencies ?? [];
  const rows: CurrencyRowT[] = [];
  let newest = '';
  // T072: one query for every non-default code, newest 31 rows per code.
  const others = codes.filter((c) => c !== user.defaultCurrency);
  const ranked = others.length
    ? db
        .select({
          base: fxRates.base,
          date: fxRates.rateDate,
          rate: fxRates.rate,
          rn: sql<number>`row_number() over (partition by ${fxRates.base} order by ${fxRates.rateDate} desc)`.as(
            'rn',
          ),
        })
        .from(fxRates)
        .where(
          and(
            inArray(fxRates.base, others),
            eq(fxRates.quote, user.defaultCurrency),
            lte(fxRates.rateDate, ctx.day),
          ),
        )
        .as('ranked')
    : null;
  const byCode = new Map<string, { date: string; rate: string }[]>();
  if (ranked) {
    const found = await db
      .select({ base: ranked.base, date: ranked.date, rate: ranked.rate })
      .from(ranked)
      .where(lte(ranked.rn, 31))
      .orderBy(ranked.base, asc(ranked.date));
    for (const r of found) byCode.set(r.base, [...(byCode.get(r.base) ?? []), r]);
  }
  for (const code of codes) {
    if (code === user.defaultCurrency) {
      rows.push({ code, isDefault: true });
      continue;
    }
    const history = byCode.get(code) ?? [];
    const last = history[history.length - 1];
    if (!last) {
      rows.push({ code, pending: true });
      continue;
    }
    const { prevChange, monthChange } = rateChanges(history);
    if (last.date > newest) newest = last.date;
    rows.push({
      code,
      rate: Number(last.rate),
      rateDate: last.date,
      prevChange: toChange(prevChange),
      monthChange: toChange(monthChange),
      ...(history.length < 2 && { changesPending: true }),
    });
  }
  if (rows.every((r) => 'pending' in r)) return { state: 'error', cause: 'rate_unavailable' };
  const latest = (await ctx.latestRateDate()) ?? '';
  // Stale when a newer rate exists, or when nothing has been published for longer than a long
  // weekend plus a holiday: then the rates job itself has stopped, and the newest rate is old too.
  const stopped = (newest: string) =>
    Date.parse(ctx.day) - Date.parse(newest) > RATE_STALE_AFTER_DAYS * 86_400_000;
  const stale = rows.some((r) => 'rateDate' in r && (r.rateDate < latest || stopped(r.rateDate)));
  return { state: stale ? 'stale' : 'ready', figures: { rows }, ...(newest && { asOf: newest }) };
};

const STALE_AFTER_MS = 3600_000;
const RATE_STALE_AFTER_DAYS = 5;

/** T044/T059: the shared reading for the widget's rounded place plus its state and cause. `daily`
 * starts at today and is never empty. */
async function reading(place: WidgetPlace | undefined, ctx: FigureContext) {
  if (!place) return { fail: { state: 'error', cause: 'place_not_found' } as Built };
  const r = (await ctx.readings()).get(coordKey(place));
  const paused = await ctx.pausedUntil();
  const cause: WidgetCauseT | undefined = paused
    ? 'source_limit_reached'
    : r?.error
      ? 'source_unreachable'
      : undefined;
  const none = (cause ? { state: 'error', cause } : { state: 'empty' }) as Built;
  if (!r?.current || !r.daily) return { fail: none };
  // A stored forecast outlives its first days: today, in the place's zone, comes first.
  const today = todayInTimeZone(r.timeZone, ctx.now);
  const daily = (r.daily as Forecast['daily']).filter((d) => d.date >= today);
  if (!daily[0]) return { fail: none };
  const stale = ctx.now.getTime() - r.fetchedAt.getTime() > STALE_AFTER_MS;
  return {
    timeZone: r.timeZone,
    current: r.current as Forecast['current'],
    daily,
    state: (stale || cause ? 'stale' : 'ready') as WidgetStateT,
    ...(cause && { cause }),
    ...(stale && { staleSince: r.fetchedAt.toISOString() }),
  };
}

const weather: Builder = async (_db, _user, widget, ctx) => {
  const r = await reading(widget.place, ctx);
  if ('fail' in r) return r.fail;
  const { current, daily } = r;
  const today = daily[0]!;
  return {
    state: r.state,
    ...(r.cause && { cause: r.cause }),
    asOf: current.observedAt,
    figures: {
      place: widget.place!.name,
      temperatureC: current.temperatureC,
      condition: wmo(current.weatherCode).condition,
      icon: wmo(current.weatherCode).icon,
      todayMaxC: today.maxC,
      todayMinC: today.minC,
      outlook: daily.slice(1, 4).map((d) => ({
        date: d.date,
        maxC: d.maxC,
        minC: d.minC,
        icon: wmo(d.weatherCode).icon,
        condition: wmo(d.weatherCode).condition,
      })),
      observedAt: current.observedAt,
      ...(r.staleSince && { staleSince: r.staleSince }),
      attribution: WEATHER_ATTRIBUTION,
    },
  };
};

/** Browsers and the geocoder spell some zones differently (Asia/Calcutta, Asia/Kolkata). Names
 * are compared, not offsets: two zones that agree today may not next month. */
export function sameZone(a: string, b: string): boolean {
  if (a === b) return true;
  const known = (timeZone: string) =>
    new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone;
  try {
    return known(a) === known(b);
  } catch {
    return false;
  }
}

const sunrise: Builder = async (_db, user, widget, ctx) => {
  const r = await reading(widget.place, ctx);
  if ('fail' in r) return r.fail;
  const today = r.daily[0]!;
  const noTimes = today.sunrise === null || today.sunset === null;
  const polar = !noTimes
    ? undefined
    : today.daylightSeconds >= 86400
      ? 'day'
      : today.daylightSeconds === 0
        ? 'night'
        : undefined;
  return {
    state: r.state,
    ...(r.cause && { cause: r.cause }),
    asOf: r.current.observedAt,
    figures: {
      place: widget.place!.name,
      sunrise: today.sunrise,
      sunset: today.sunset,
      daylightSeconds: today.daylightSeconds,
      placeTimeZone: r.timeZone,
      showZone: !sameZone(r.timeZone, user.timeZone),
      ...(polar && { polar }),
      attribution: WEATHER_ATTRIBUTION,
    },
  };
};

const rain_uv: Builder = async (_db, _user, widget, ctx) => {
  const r = await reading(widget.place, ctx);
  if ('fail' in r) return r.fail;
  // Nothing to show for a reading stored before these fields existed.
  if (!('rainChancePct' in r.daily[0]!)) {
    return r.cause ? { state: 'error', cause: r.cause } : { state: 'empty' };
  }
  return {
    state: r.state,
    ...(r.cause && { cause: r.cause }),
    asOf: r.current.observedAt,
    figures: {
      place: widget.place!.name,
      days: r.daily.slice(0, 4).map((d) => ({
        date: d.date,
        rainChancePct: d.rainChancePct === null ? null : Math.round(d.rainChancePct),
        uvIndex: d.uvIndex,
      })),
      observedAt: r.current.observedAt,
      ...(r.staleSince && { staleSince: r.staleSince }),
      attribution: WEATHER_ATTRIBUTION,
    },
  };
};

const air_quality: Builder = async (_db, _user, widget, ctx) => {
  if (!widget.place) return { state: 'error', cause: 'place_not_found' };
  const r = (await ctx.airReadings()).get(coordKey(widget.place));
  const cause: WidgetCauseT | undefined = (await ctx.airPausedUntil())
    ? 'source_limit_reached'
    : r?.error
      ? 'source_unreachable'
      : undefined;
  if (!r?.current || !r.fetchedAt) return cause ? { state: 'error', cause } : { state: 'empty' };
  const current = r.current as AirQuality;
  const stale = ctx.now.getTime() - r.fetchedAt.getTime() > STALE_AFTER_MS;
  return {
    state: stale || cause ? 'stale' : 'ready',
    ...(cause && { cause }),
    asOf: current.observedAt,
    figures: {
      place: widget.place.name,
      index: current.index === null ? null : Math.round(current.index),
      pm25: current.pm25,
      pm10: current.pm10,
      no2: current.no2,
      o3: current.ozone,
      observedAt: current.observedAt,
      ...(stale && { staleSince: r.fetchedAt.toISOString() }),
      attribution: AIR_ATTRIBUTION,
    },
  };
};

/** No reading: the browser works the times out from the place and these settings. */
const prayer_times: Builder = async (_db, user, widget) => {
  const { place } = widget;
  if (!place) return { state: 'error', cause: 'place_not_found' };
  return {
    state: 'ready',
    figures: {
      place: place.name,
      lat: place.lat,
      lon: place.lon,
      placeTimeZone: place.timeZone,
      showZone: !sameZone(place.timeZone, user.timeZone),
      ...prayerSettings(widget.settings),
    },
  };
};

/** Countdown and World clock hand the stored list back with the person's time zone; the browser
 * does the arithmetic, so it stays right offline and after midnight. */
const ownList =
  (key: 'dates' | 'cities'): Builder =>
  async (_db, user, widget) => ({
    state: 'ready',
    figures: {
      [key]: (widget.settings as Record<string, unknown>)[key],
      timeZone: user.timeZone,
    },
  });

/** T059: the month rollups `/summary/month` serves, for the user's current and previous month. */
async function monthRollups(
  db: Db,
  user: SessionUser,
  ctx: { monthStart: string; monthEnd: string },
) {
  const prevDay = new Date(Date.parse(`${ctx.monthStart}T00:00:00Z`) - 86400_000)
    .toISOString()
    .slice(0, 10);
  const prev = monthWindow(prevDay);
  const [expenseRows, categoryRows] = await Promise.all([
    db
      .select()
      .from(expenses)
      .where(
        and(
          eq(expenses.userId, user.id),
          gte(expenses.expenseDate, prev.monthStart),
          lte(expenses.expenseDate, ctx.monthEnd),
        ),
      ),
    db.select().from(categories).where(eq(categories.userId, user.id)),
  ]);
  const rows = expenseRows.map(toExpenseRow);
  const cats = categoryRows.map(toCategoryRow);
  return {
    categoryRows,
    cats,
    thisMonth: monthSummary(rows, cats, ctx.monthStart.slice(0, 7)),
    previousMonth: monthSummary(rows, cats, prev.monthStart.slice(0, 7)),
  };
}

const totals = (s: ReturnType<typeof monthSummary>) =>
  new Map(s.categories.filter((c) => c.spent > 0).map((c) => [c.id, c.spent]));

const spend_pace: Builder = async (_db, user, _widget, ctx) => {
  const { cats, thisMonth } = await ctx.rollups();
  const figures = spendPace(
    thisMonth,
    cats.map((c) => c.budgetMinor),
    user.timeZone,
    ctx.now,
  );
  // No budget: still carry the spend so far; the web frame adds the set-a-budget offer.
  const state = cats.every((c) => c.budgetMinor === null) ? 'empty' : 'ready';
  return { state, asOf: ctx.now.toISOString(), figures };
};

const fixed_costs: Builder = async (_db, _user, _widget, ctx) => {
  const { categoryRows, thisMonth, previousMonth } = await ctx.rollups();
  if (!categoryRows.some((c) => c.defaultKind === 'fixed')) return { state: 'empty' };
  const { remaining, totalExpectedMinor, allRecorded } = fixedCosts(
    categoryRows.map((c) => ({ ...c, defaultKind: c.defaultKind ?? '' })),
    totals(thisMonth),
    totals(previousMonth),
  );
  return {
    state: 'ready',
    asOf: ctx.now.toISOString(),
    figures: { remaining, totalExpectedMinor, allRecorded },
  };
};

/** A listing is stale once 30 h pass without a stored refresh (spec 008 FR-013). */
const STOCK_STALE_AFTER_MS = 30 * 3600_000;

/** The figures of the given listings, in the order of `ids`; an id with no row is skipped.
 * Reads stock_listings and stock_closes only, never the source. */
export async function listingFigures(
  db: Db,
  ids: string[],
  now: Date,
  /** Keep only this many of the newest closes per listing (the widget); none keeps them all. */
  closesLimit?: number,
): Promise<StocksListingFiguresT[]> {
  // With a limit the database ranks each listing's closes newest first and drops the rest.
  const closesQuery =
    closesLimit === undefined
      ? db
          .select()
          .from(stockCloses)
          .where(inArray(stockCloses.listingId, ids))
          .orderBy(asc(stockCloses.tradeDate))
      : db
          .select()
          .from(
            db
              .select({
                listingId: stockCloses.listingId,
                tradeDate: stockCloses.tradeDate,
                closeUnits: stockCloses.closeUnits,
                n: sql<number>`row_number() OVER (PARTITION BY ${stockCloses.listingId} ORDER BY ${stockCloses.tradeDate} DESC)`.as(
                  'n',
                ),
              })
              .from(stockCloses)
              .where(inArray(stockCloses.listingId, ids))
              .as('ranked'),
          )
          .where(sql`n <= ${closesLimit}`)
          .orderBy(asc(sql`trade_date`));
  const [rows, closeRows] = await Promise.all([
    db.select().from(stockListings).where(inArray(stockListings.id, ids)),
    closesQuery,
  ]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const listings = ids.flatMap((id): StocksListingFiguresT[] => {
    const l = byId.get(id);
    if (!l) return []; // a purged listing is skipped
    const closes = closeRows
      .filter((c) => c.listingId === id)
      .map((c): [string, number] => [c.tradeDate, c.closeUnits]);
    const stale = !l.lastOkAt || now.getTime() - l.lastOkAt.getTime() > STOCK_STALE_AFTER_MS;
    return [
      {
        id,
        ticker: l.ticker,
        exchange: l.exchange as 'US' | 'LSE',
        name: l.name,
        unit: l.unit as 'USD' | 'GBP' | 'GBX',
        status: l.goneAt ? 'gone' : stale ? 'stale' : 'ok',
        asOf: closes.at(-1)?.[0] ?? null,
        fetchedAt: l.lastOkAt?.toISOString() ?? null,
        closes,
      },
    ];
  });
  return listings;
}

/** Spec 008: reads stock_listings and stock_closes only; never calls the source. */
const stocks: Builder = async (db, user, _widget, ctx) => {
  const { listings: ids } = await stockListOf(db, user.id);
  if (ids.length === 0) {
    return { state: 'empty', figures: { attribution: 'EODHD', listings: [] } };
  }
  // The widget shows the last two closes; the Stocks tab reads the whole history.
  const listings = await listingFigures(db, ids, ctx.now, 2);
  const cause = await ctx.stocksCause();
  const newest = listings.reduce((m, l) => (l.asOf && l.asOf > m ? l.asOf : m), '');
  return {
    state: listings.some((l) => l.status === 'stale') ? 'stale' : 'ready',
    ...(cause && { cause }),
    ...(newest && { asOf: newest }),
    figures: { attribution: 'EODHD', listings },
  };
};

/** Why stocks data is not arriving, if it is not: the stocks pause, else the eodhd streak, else a
 * spent budget. A stored pause is the source saying "limit"; an outage outranks a budget it may
 * have eaten. */
export async function stocksCause(
  db: Db,
  now: Date,
  stocks?: Pick<StocksService, 'withinBudget'>,
): Promise<WidgetCauseT | undefined> {
  if (await pausedUntil(db, 'stocks', now)) return 'source_limit_reached';
  const rows = (await db.execute(
    sql`SELECT consecutive_failures AS n FROM widget_source_state WHERE source = 'eodhd'`,
  )) as unknown as { n: number }[];
  if ((rows[0]?.n ?? 0) >= FAILING_AFTER) return 'source_unreachable';
  return stocks && !(await stocks.withinBudget()) ? 'source_limit_reached' : undefined;
}

const builders: Record<WidgetKindT, Builder> = {
  currency,
  weather,
  sunrise,
  spend_pace,
  fixed_costs,
  stocks,
  rain_uv,
  countdown: ownList('dates'),
  world_clock: ownList('cities'),
  air_quality,
  // Nothing here: the browser reads GET /news/stories, so no story reaches an offline copy.
  headlines: async () => ({ state: 'ready', figures: {} }),
  prayer_times,
};

/** The stored rows of `table` for the widgets' rounded places, keyed by `coordKey`. */
async function rowsAt<T extends typeof weatherReadings | typeof airReadings>(
  db: Db,
  table: T,
  widgets: { place?: WidgetPlace }[],
): Promise<Map<string, T['$inferSelect']>> {
  const cells = new Map(
    widgets.flatMap((w) => (w.place ? [[coordKey(w.place), w.place] as const] : [])),
  );
  if (cells.size === 0) return new Map();
  const at = or(
    ...[...cells.values()].map((p) =>
      and(eq(table.lat, roundCoord(p.lat).toFixed(2)), eq(table.lon, roundCoord(p.lon).toFixed(2))),
    ),
  );
  // Drizzle cannot type a select from a union of tables; both are keyed by (lat, lon).
  const rows = (await db
    .select()
    .from(table as typeof weatherReadings)
    .where(at)) as T['$inferSelect'][];
  return new Map(rows.map((r) => [`${r.lat}:${r.lon}`, r]));
}

function monthWindow(day: string): { monthStart: string; monthEnd: string } {
  const [y, m] = day.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const ym = day.slice(0, 7);
  return { monthStart: `${ym}-01`, monthEnd: `${ym}-${String(last).padStart(2, '0')}` };
}

/** Figures for each widget, keyed by widget id. A flag-off kind is `unavailable`, keeping
 * whatever the builder returned. */
export async function figuresFor(
  db: Db,
  user: SessionUser,
  widgets: { id: string; kind: string; settings: unknown; place?: WidgetPlace }[],
  flags: Record<string, boolean>,
  now: Date,
  /** Undefined without STOCKS_API_KEY: stocks widgets then read `unavailable` (spec 008 FR-017). */
  stocks?: Pick<StocksService, 'withinBudget'>,
): Promise<Map<string, WidgetFigures>> {
  const day = todayInTimeZone(user.timeZone, now);
  const month = monthWindow(day);
  const ctx: FigureContext = {
    now,
    day,
    ...month,
    // ponytail: "the provider's latest published date" = newest fx_rates date up to the user's day.
    latestRateDate: once(async () => {
      const [r] = await db
        .select({ d: max(fxRates.rateDate) })
        .from(fxRates)
        .where(lte(fxRates.rateDate, day));
      return r?.d ?? null;
    }),
    pausedUntil: once(() => weatherPausedUntil(db, now)),
    stocksCause: once(() => stocksCause(db, now, stocks)),
    rollups: once(() => monthRollups(db, user, month)),
    readings: once(() => rowsAt(db, weatherReadings, widgets)),
    airReadings: once(() => {
      const air = widgets.filter((w) => w.kind === 'air_quality');
      return rowsAt(db, airReadings, air);
    }),
    airPausedUntil: once(() => pausedUntil(db, 'air', now)),
  };
  const built = await Promise.all(
    widgets.map(
      // A row of a kind this release does not know (written by a newer one) must not fail the list.
      (w): Promise<Built> =>
        builders[w.kind as WidgetKindT]?.(db, user, w, ctx) ??
        Promise.resolve({ state: 'unavailable' }),
    ),
  );
  return new Map(
    widgets.map((w, i): [string, WidgetFigures] => [
      w.id,
      {
        ...built[i]!,
        state:
          flags[`widgets.${w.kind}`] && (stocks || w.kind !== 'stocks')
            ? built[i]!.state
            : 'unavailable',
        asOf: built[i]!.asOf ?? now.toISOString(),
      },
    ]),
  );
}

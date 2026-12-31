import { z } from 'zod';
import { PlaceCandidate } from './places.js';
import { StocksWidgetFigures } from './stocks.js';

export const WidgetKind = z.enum([
  'currency',
  'weather',
  'sunrise',
  'spend_pace',
  'fixed_costs',
  'stocks',
  'rain_uv',
  'countdown',
  'world_clock',
  'air_quality',
  'headlines',
  'prayer_times',
]);
export type WidgetKindT = z.infer<typeof WidgetKind>;

export const WidgetState = z.enum(['ready', 'empty', 'stale', 'error', 'unavailable']);
export type WidgetStateT = z.infer<typeof WidgetState>;

/** Today lists every widget; Month lists the starred ones, in its own order. */
export const WidgetPage = z.enum(['month', 'today']);
export type WidgetPageT = z.infer<typeof WidgetPage>;

/** Why a widget is in `error` state; a 401 is the app-wide session_expired, never a cause. */
export const WidgetCause = z.enum([
  'rate_unavailable',
  'source_unreachable',
  'source_limit_reached',
  'place_not_found',
]);
export type WidgetCauseT = z.infer<typeof WidgetCause>;

export const WEATHER_ATTRIBUTION = 'Weather data by Open-Meteo.com';
export const AIR_ATTRIBUTION = 'Air quality by CAMS ENSEMBLE data provider, via Open-Meteo.com';
const Direction = z.enum(['up', 'down', 'flat']);

const CurrencyChange = z.object({ pct: z.number(), direction: Direction });
export const CurrencyRow = z.union([
  z.object({ code: z.string(), isDefault: z.literal(true) }),
  z.object({
    code: z.string(),
    rate: z.number(),
    rateDate: z.string(),
    prevChange: CurrencyChange.nullable(),
    monthChange: CurrencyChange.extend({ since: z.string().optional() }).nullable(),
    changesPending: z.boolean().optional(),
  }),
  /** The pair has no stored history yet (backfill pending or failed). */
  z.object({ code: z.string(), pending: z.literal(true) }),
]);
export type CurrencyRowT = z.infer<typeof CurrencyRow>;

export const CurrencyFigures = z.object({ rows: z.array(CurrencyRow) });
export const WeatherFigures = z.object({
  place: z.string(),
  temperatureC: z.number(),
  condition: z.string(),
  icon: z.string(),
  todayMaxC: z.number(),
  todayMinC: z.number(),
  outlook: z.array(
    z.object({
      date: z.string(),
      maxC: z.number(),
      minC: z.number(),
      icon: z.string(),
      condition: z.string(),
    }),
  ),
  observedAt: z.string(),
  staleSince: z.string().optional(),
  attribution: z.literal(WEATHER_ATTRIBUTION),
});
export const SunriseFigures = z.object({
  place: z.string(),
  sunrise: z.string().nullable(),
  sunset: z.string().nullable(),
  daylightSeconds: z.number(),
  placeTimeZone: z.string(),
  showZone: z.boolean(),
  polar: z.enum(['day', 'night']).optional(),
  attribution: z.literal(WEATHER_ATTRIBUTION),
});
export const SpendPaceFigures = z.object({
  spentMinor: z.number().int(),
  budgetMinor: z.number().int().nullable(),
  pct: z.number().nullable(),
  daysLeft: z.number().int(),
  daysInMonth: z.number().int().optional(),
  dailyToBudgetMinor: z.number().int().nullable(),
  overBudget: z.boolean(),
});
export const FixedCostsFigures = z.object({
  remaining: z.array(
    z.object({
      categoryId: z.string(),
      name: z.string(),
      usualMinor: z.number().int().nullable(),
      usualBasis: z.enum(['budget', 'previous', 'none']),
    }),
  ),
  totalExpectedMinor: z.number().int(),
  allRecorded: z.boolean(),
});

export const RainUvFigures = z.object({
  place: z.string(),
  /** Today first, up to four. A null is "not available", never zero. */
  days: z.array(
    z.object({
      date: z.string(),
      rainChancePct: z.number().int().nullable(),
      uvIndex: z.number().nullable(),
    }),
  ),
  observedAt: z.string(),
  staleSince: z.string().optional(),
  attribution: z.literal(WEATHER_ATTRIBUTION),
});
/** The browser works out days left and city times from these, against `timeZone` (the person's). */
export const CountdownFigures = z.object({
  dates: z.array(z.object({ name: z.string(), date: z.string() })),
  timeZone: z.string(),
});
export const WorldClockFigures = z.object({
  cities: z.array(z.object({ name: z.string(), timeZone: z.string() })),
  timeZone: z.string(),
});

export const AirQualityFigures = z.object({
  place: z.string(),
  /** European AQI, rounded. A null here or below is "not available", never zero. */
  index: z.number().int().nullable(),
  /** µg/m³, as the other three. */
  pm25: z.number().nullable(),
  pm10: z.number().nullable(),
  no2: z.number().nullable(),
  o3: z.number().nullable(),
  observedAt: z.string(),
  staleSince: z.string().optional(),
  attribution: z.literal(AIR_ATTRIBUTION),
});
/** Never a story: the browser reads GET /news/stories itself (the Guardian's 24 h limit). */
export const HeadlinesFigures = z.object({});

export const PrayerTimesFigures = z.object({
  place: z.string(),
  lat: z.number(),
  lon: z.number(),
  placeTimeZone: z.string(),
  showZone: z.boolean(),
  method: z.enum(['muslim_world_league', 'moonsighting_committee']),
  asr: z.enum(['standard', 'hanafi']),
  shortNights: z.enum(['twilight_angle', 'seventh_of_the_night', 'middle_of_the_night']),
  /** Whole minutes added to each prayer; the browser works out the times. */
  offsets: z.object({
    fajr: z.number().int(),
    dhuhr: z.number().int(),
    asr: z.number().int(),
    maghrib: z.number().int(),
    isha: z.number().int(),
  }),
});
export type PrayerTimesFiguresT = z.infer<typeof PrayerTimesFigures>;

const base = {
  id: z.string(),
  position: z.number().int(),
  starred: z.boolean(),
  settings: z.record(z.string(), z.unknown()),
  place: PlaceCandidate.optional(),
  state: WidgetState,
  asOf: z.string(),
  cause: WidgetCause.optional(),
};

/** Discriminated on `kind`; `figures` is absent when the widget is unavailable or errored. */
export const Widget = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('currency'), figures: CurrencyFigures.optional() }),
  z.object({ ...base, kind: z.literal('weather'), figures: WeatherFigures.optional() }),
  z.object({ ...base, kind: z.literal('sunrise'), figures: SunriseFigures.optional() }),
  z.object({ ...base, kind: z.literal('spend_pace'), figures: SpendPaceFigures.optional() }),
  z.object({ ...base, kind: z.literal('fixed_costs'), figures: FixedCostsFigures.optional() }),
  z.object({ ...base, kind: z.literal('stocks'), figures: StocksWidgetFigures.optional() }),
  z.object({ ...base, kind: z.literal('rain_uv'), figures: RainUvFigures.optional() }),
  z.object({ ...base, kind: z.literal('countdown'), figures: CountdownFigures.optional() }),
  z.object({ ...base, kind: z.literal('world_clock'), figures: WorldClockFigures.optional() }),
  z.object({ ...base, kind: z.literal('air_quality'), figures: AirQualityFigures.optional() }),
  z.object({ ...base, kind: z.literal('headlines'), figures: HeadlinesFigures.optional() }),
  z.object({ ...base, kind: z.literal('prayer_times'), figures: PrayerTimesFigures.optional() }),
]);
export type WidgetT = z.infer<typeof Widget>;

export const WidgetCreate = z.object({
  kind: WidgetKind,
  settings: z.record(z.string(), z.unknown()).optional(),
  placeId: z.string().optional(),
  place: PlaceCandidate.optional(),
  duplicateOf: z.string().optional(),
  starred: z.boolean().optional(),
});
export type WidgetCreateT = z.infer<typeof WidgetCreate>;

export const WidgetPatch = z.object({
  settings: z.record(z.string(), z.unknown()).optional(),
  placeId: z.string().optional(),
  place: PlaceCandidate.optional(),
  starred: z.boolean().optional(),
});
export type WidgetPatchT = z.infer<typeof WidgetPatch>;

export const OrderBody = z.object({
  ids: z.array(z.string()),
  page: WidgetPage.default('today'),
});
export type OrderBodyT = z.input<typeof OrderBody>;

export const WidgetsQuery = z.object({ page: WidgetPage.default('today') });
export type WidgetsQueryT = z.input<typeof WidgetsQuery>;

/** An unstarred widget as Month's Add sheet sees it: no settings, no figures. */
export const HiddenWidget = z.object({
  id: z.string(),
  kind: WidgetKind,
  place: z.string().optional(),
});
export type HiddenWidgetT = z.infer<typeof HiddenWidget>;

export const TemperatureUnit = z.enum(['C', 'F']);
export type TemperatureUnitT = z.infer<typeof TemperatureUnit>;

export const WidgetsResponse = z.object({
  widgets: z.array(Widget),
  limit: z.number().int(),
  temperatureUnit: TemperatureUnit,
  /** Month only. */
  hidden: z.array(HiddenWidget).optional(),
});
export type WidgetsResponseT = z.infer<typeof WidgetsResponse>;

export const WidgetResponse = z.object({ widget: Widget });
export type WidgetResponseT = z.infer<typeof WidgetResponse>;

export const WidgetType = z.object({
  kind: WidgetKind,
  name: z.string(),
  description: z.string(),
  enabled: z.boolean(),
  needsPlace: z.boolean(),
  settingsSchema: z.record(z.string(), z.unknown()),
});
export type WidgetTypeT = z.infer<typeof WidgetType>;

export const WidgetTypesResponse = z.object({ types: z.array(WidgetType) });
export type WidgetTypesResponseT = z.infer<typeof WidgetTypesResponse>;

/** POST /widgets/refresh; named apart from the RefreshResponse in today.ts (queued ids). */
export const WidgetsRefreshResponse = z.object({ queued: z.number().int() });
export type WidgetsRefreshResponseT = z.infer<typeof WidgetsRefreshResponse>;

export const HealthWidgetsResponse = z.object({ status: z.enum(['ok', 'degraded']) });
export type HealthWidgetsResponseT = z.infer<typeof HealthWidgetsResponse>;

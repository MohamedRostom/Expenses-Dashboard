// Per-kind widget settings validation (data-model.md "widgets", research R12). Pure, no zod.
export const WIDGET_KINDS = [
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
] as const;
export type WidgetKind = (typeof WIDGET_KINDS)[number];
export const MONTH_WIDGET_LIMIT = 8;
export const WIDGET_CAP = 50;
export const CURRENCY_CAP = 6;
/** Most dates on the Countdown widget and cities on the World clock. */
export const LIST_CAP = 6;
const LISTING_ID = /^[A-Z0-9.-]{1,20}\.(US|LSE)$/;
export const isListingId = (id: string): boolean => LISTING_ID.test(id);

export interface SettingsContext {
  defaultCurrency: string;
  /** Codes the rates source can convert. */
  convertible: ReadonlySet<string>;
  /** Codes already stored on this widget; exempt from the "not the default" rule (R12). */
  previous: readonly string[];
  /** The widget's place_id; required for the kinds that need a place. */
  placeId?: string | null;
}

export interface SettingsIssue {
  path: string;
  message: string;
}

export interface SettingsDescriptor {
  fields: {
    name: string;
    type: 'currency-codes' | 'countdown-dates' | 'cities';
    min: number;
    max: number;
  }[];
  requiresPlace: boolean;
}

const FIELDS: Partial<Record<WidgetKind, SettingsDescriptor['fields']>> = {
  currency: [{ name: 'currencies', type: 'currency-codes', min: 1, max: CURRENCY_CAP }],
  countdown: [{ name: 'dates', type: 'countdown-dates', min: 1, max: LIST_CAP }],
  world_clock: [{ name: 'cities', type: 'cities', min: 1, max: LIST_CAP }],
};

export function settingsDescriptor(kind: WidgetKind): SettingsDescriptor {
  return {
    fields: FIELDS[kind] ?? [],
    requiresPlace: ['weather', 'sunrise', 'rain_uv', 'air_quality'].includes(kind),
  };
}

/** A calendar date YYYY-MM-DD from 1900 to 2199. */
const isDate = (v: unknown): boolean => {
  if (typeof v !== 'string' || !/^(19|2[01])\d\d-\d\d-\d\d$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(v);
};

const isTimeZone = (v: unknown): boolean => {
  // Intl takes undefined for "the runtime's zone", so the type is checked first.
  if (typeof v !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: v });
    return true;
  } catch {
    return false;
  }
};

/** The two list settings: what each item holds beside its name. */
const LISTS = {
  countdown: {
    key: 'dates',
    nameMax: 40,
    other: 'date',
    valid: isDate,
    message: 'must be a date from 1900 to 2199',
  },
  world_clock: {
    key: 'cities',
    nameMax: 80,
    other: 'timeZone',
    valid: isTimeZone,
    message: 'must be a known time zone',
  },
} as const;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function listIssues(list: (typeof LISTS)[keyof typeof LISTS], items: unknown): SettingsIssue[] {
  const { key, nameMax, other } = list;
  if (!Array.isArray(items) || items.length < 1 || items.length > LIST_CAP) {
    return [{ path: key, message: `add between 1 and ${LIST_CAP} ${key}` }];
  }
  const issues: SettingsIssue[] = [];
  const seen = new Set<string>();
  items.forEach((item: unknown, i) => {
    const path = `${key}.${i}`;
    if (!isObject(item)) {
      issues.push({ path, message: 'must be an object' });
      return;
    }
    for (const k of Object.keys(item)) {
      if (k !== 'name' && k !== other) {
        issues.push({ path: `${path}.${k}`, message: `unknown setting "${k}"` });
      }
    }
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const length = [...name].length;
    if (length < 1 || length > nameMax || /[\p{Cc}\p{Cs}]/u.test(name)) {
      issues.push({ path: `${path}.name`, message: `must be 1 to ${nameMax} characters` });
    }
    if (!list.valid(item[other])) {
      issues.push({ path: `${path}.${other}`, message: list.message });
    }
    const id = JSON.stringify([name, item[other]]);
    if (seen.has(id)) issues.push({ path, message: `${name} is listed twice` });
    seen.add(id);
  });
  return issues;
}

/** What gets stored for settings that passed `validateSettings`: list names without outer spaces. */
export function normaliseSettings(kind: WidgetKind, settings: unknown): unknown {
  if (kind !== 'countdown' && kind !== 'world_clock') return settings;
  const { key } = LISTS[kind];
  const items = (settings as Record<string, { name: string }[]>)[key]!;
  return { [key]: items.map((item) => ({ ...item, name: item.name.trim() })) };
}

export function validateSettings(
  kind: WidgetKind,
  settings: unknown,
  ctx: SettingsContext,
): SettingsIssue[] {
  if (!isObject(settings)) return [{ path: '', message: 'settings must be an object' }];
  const { fields, requiresPlace } = settingsDescriptor(kind);
  const issues: SettingsIssue[] = Object.keys(settings)
    .filter((k) => !fields.some((f) => f.name === k))
    .map((k) => ({ path: k, message: `unknown setting "${k}"` }));
  if (kind === 'currency') {
    const codes = (settings as { currencies?: unknown }).currencies;
    const path = 'currencies';
    if (!Array.isArray(codes) || codes.some((c) => typeof c !== 'string')) {
      issues.push({ path, message: 'currencies must be an array of currency codes' });
    } else {
      if (codes.length < 1 || codes.length > CURRENCY_CAP) {
        issues.push({ path, message: `choose between 1 and ${CURRENCY_CAP} currencies` });
      }
      const seen = new Set<string>();
      for (const code of codes as string[]) {
        if (seen.has(code)) issues.push({ path, message: `${code} is listed twice` });
        else if (!ctx.convertible.has(code))
          issues.push({ path, message: `${code} cannot be converted` });
        else if (code === ctx.defaultCurrency && !ctx.previous.includes(code)) {
          issues.push({ path, message: `${code} is your default currency` });
        }
        seen.add(code);
      }
    }
  } else if (kind === 'countdown' || kind === 'world_clock') {
    issues.push(...listIssues(LISTS[kind], settings[LISTS[kind].key]));
  } else if (requiresPlace && !ctx.placeId) {
    issues.push({ path: 'place_id', message: `${kind} needs a place` });
  }
  return issues;
}

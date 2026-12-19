// Per-kind widget settings validation (data-model.md "widgets", research R12). Pure, no zod.
export const WIDGET_KINDS = [
  'currency',
  'weather',
  'sunrise',
  'spend_pace',
  'fixed_costs',
  'stocks',
] as const;
export type WidgetKind = (typeof WIDGET_KINDS)[number];
export const WIDGET_LIMIT = 8;
export const CURRENCY_CAP = 6;
export const STOCKS_CAP = 4;
const PERIODS = ['1W', '1M', '6M', '1Y'];
const LISTING_ID = /^[A-Z0-9.-]{1,20}\.(US|LSE)$/;
export const isListingId = (id: string): boolean => LISTING_ID.test(id);

export interface SettingsContext {
  defaultCurrency: string;
  /** Codes the rates source can convert. */
  convertible: ReadonlySet<string>;
  /** Codes already stored on this widget; exempt from the "not the default" rule (R12). */
  previous: readonly string[];
  /** The widget's place_id; required for weather and sunrise. */
  placeId?: string | null;
}

export interface SettingsIssue {
  path: string;
  message: string;
}

export interface SettingsDescriptor {
  fields: { name: string; type: 'currency-codes'; min: number; max: number }[];
  requiresPlace: boolean;
}

export function settingsDescriptor(kind: WidgetKind): SettingsDescriptor {
  return {
    fields:
      kind === 'currency'
        ? [{ name: 'currencies', type: 'currency-codes', min: 1, max: CURRENCY_CAP }]
        : [],
    requiresPlace: kind === 'weather' || kind === 'sunrise',
  };
}

export function validateSettings(
  kind: WidgetKind,
  settings: unknown,
  ctx: SettingsContext,
): SettingsIssue[] {
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
    return [{ path: '', message: 'settings must be an object' }];
  }
  const allowed =
    kind === 'currency' ? ['currencies'] : kind === 'stocks' ? ['listings', 'period'] : [];
  const issues: SettingsIssue[] = Object.keys(settings)
    .filter((k) => !allowed.includes(k))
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
  } else if (kind === 'stocks') {
    const { listings, period } = settings as { listings?: unknown; period?: unknown };
    if (!Array.isArray(listings) || listings.some((l) => typeof l !== 'string')) {
      issues.push({ path: 'listings', message: 'listings must be an array of listing ids' });
    } else {
      if (listings.length > STOCKS_CAP) {
        issues.push({ path: 'listings', message: `choose at most ${STOCKS_CAP} listings` });
      }
      const seen = new Set<string>();
      for (const id of listings as string[]) {
        if (!isListingId(id))
          issues.push({ path: 'listings', message: `${id} is not a valid listing` });
        else if (seen.has(id)) issues.push({ path: 'listings', message: `${id} is listed twice` });
        seen.add(id);
      }
    }
    if (period !== undefined && !PERIODS.includes(period as string)) {
      issues.push({ path: 'period', message: 'period must be 1W, 1M, 6M or 1Y' });
    }
  } else if ((kind === 'weather' || kind === 'sunrise') && !ctx.placeId) {
    issues.push({ path: 'place_id', message: `${kind} needs a place` });
  }
  return issues;
}

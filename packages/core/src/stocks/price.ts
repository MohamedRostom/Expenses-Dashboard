// Spec 008 data-model.md "Derived figures": prices are integer ten-thousandths of the quote unit.

export type Unit = 'USD' | 'GBP' | 'GBX';
export type Period = '1W' | '1M' | '6M' | '1Y';
/** [ISO trade date, close in units], oldest first. */
export type Close = [string, number];

const MAX_UNITS = 1e15;
const PERIOD_DAYS: Record<Period, number> = { '1W': 7, '1M': 30, '6M': 182, '1Y': 365 };

/** The single float step: round to the nearest ten-thousandth. */
export function toUnits(n: number): number {
  const u = Math.round(n * 10_000);
  if (!Number.isFinite(u) || u < 1 || u >= MAX_UNITS)
    throw new RangeError(`price out of range: ${n}`);
  return u;
}

export interface Change {
  units: number;
  bp: number;
  direction: 'up' | 'down' | 'unchanged';
}

/** bp = (to - from) * 10000 / from, rounded half away from zero (BigInt: the product exceeds 2^53). */
export function change(from: number, to: number): Change {
  const diff = BigInt(to) - BigInt(from);
  const f = BigInt(from);
  const abs = diff < 0n ? -diff : diff;
  const mag = (2n * abs * 10_000n + f) / (2n * f);
  const bp = Number(diff < 0n ? -mag : mag);
  return { units: to - from, bp, direction: diff > 0n ? 'up' : diff < 0n ? 'down' : 'unchanged' };
}

export function slicePeriod(closes: Close[], period: Period, today: string): Close[] {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const start = new Date(Date.UTC(y, m - 1, d - PERIOD_DAYS[period])).toISOString().slice(0, 10);
  return closes.filter(([date]) => date >= start);
}

export interface PeriodStats {
  first: number;
  last: number;
  high: number;
  low: number;
  change: Change | null;
}

export function periodStats(slice: Close[]): PeriodStats | null {
  if (slice.length === 0) return null;
  const v = slice.map((c) => c[1]);
  const first = v[0]!;
  const last = v[v.length - 1]!;
  return {
    first,
    last,
    high: Math.max(...v),
    low: Math.min(...v),
    change: slice.length < 2 ? null : change(first, last),
  };
}

/** Two decimals, or up to four (trailing zeros trimmed to two) below one unit (10 000 ten-thousandths). */
function amount(units: number): string {
  if (units >= 10_000) {
    const cents = Math.round(units / 100);
    // Fixed locale, so grouping never follows the host; no regex (CodeQL).
    return `${Math.floor(cents / 100).toLocaleString('en-US')}.${String(cents % 100).padStart(2, '0')}`;
  }
  // A loop, not /0+$/: CodeQL flags that regex as polynomial backtracking (js/polynomial-redos).
  let frac = String(units).padStart(4, '0');
  while (frac.length > 2 && frac.endsWith('0')) frac = frac.slice(0, -1);
  return `0.${frac}`;
}

export function formatPrice(units: number, unit: Unit): string {
  const a = amount(units);
  return unit === 'GBX' ? `${a}p` : unit === 'GBP' ? `£${a}` : `$${a} USD`;
}

/** ASCII hyphen for negatives, matching the rest of the app (Intl formatting). */
export function formatPercent(bp: number): string {
  const sign = bp > 0 ? '+' : bp < 0 ? '-' : '';
  const abs = Math.abs(bp);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')} %`;
}

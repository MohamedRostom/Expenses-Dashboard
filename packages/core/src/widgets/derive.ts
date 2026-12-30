// Figures the browser works out from a stored list, so they stay right offline and after midnight.

const DAY_MS = 86_400_000;

/** Whole days from `today` to `date`, both YYYY-MM-DD. Counted in UTC, so DST never shifts it. */
export const daysUntil = (date: string, today: string): number =>
  (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS;

export type UvBand = 'Low' | 'Moderate' | 'High' | 'Very high' | 'Extreme';

/** WHO bands on the rounded index. */
export function uvBand(index: number): UvBand {
  const i = Math.round(index);
  if (i <= 2) return 'Low';
  if (i <= 5) return 'Moderate';
  if (i <= 7) return 'High';
  return i <= 10 ? 'Very high' : 'Extreme';
}

export type AqiBand = 'Good' | 'Fair' | 'Moderate' | 'Poor' | 'Very poor' | 'Extremely poor';

/** European AQI bands on the rounded index. */
export function aqiBand(index: number): AqiBand {
  const i = Math.round(index);
  if (i <= 20) return 'Good';
  if (i <= 40) return 'Fair';
  if (i <= 60) return 'Moderate';
  if (i <= 80) return 'Poor';
  return i <= 100 ? 'Very poor' : 'Extremely poor';
}

/** The wall clock in `timeZone`, to the minute, as if it were UTC. */
function wallClock(timeZone: string, now: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(now);
  const n = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)!.value);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'));
}

/** How far `timeZone` is ahead of `from`, and whether its date is later, the same or earlier.
 * Zones over 24 h apart can differ by two dates for an hour or so; that still reads as ±1. */
export function zoneOffset(
  timeZone: string,
  from: string,
  now: Date,
): { minutes: number; dayDiff: -1 | 0 | 1 } {
  const there = wallClock(timeZone, now);
  const here = wallClock(from, now);
  const day = (t: number) => Math.floor(t / DAY_MS);
  return {
    minutes: (there - here) / 60_000,
    dayDiff: Math.sign(day(there) - day(here)) as -1 | 0 | 1,
  };
}

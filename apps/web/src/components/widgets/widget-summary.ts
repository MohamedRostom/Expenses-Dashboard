/** Pure helpers for the widget strip: the one-line summary each widget shows on a phone, and the
 * times and days relative to now. No DOM, no stores. */
import type { TemperatureUnitT, WidgetT } from '@desk/contracts';
import {
  aqiBand,
  change,
  daysUntil,
  formatPercent,
  formatPrice,
  uvBand,
  zoneOffset,
} from '@desk/core';

type Sun = NonNullable<Extract<WidgetT, { kind: 'sunrise' }>['figures']>;
type FiguresOf<K extends WidgetT['kind']> = NonNullable<Extract<WidgetT, { kind: K }>['figures']>;

/** "YYYY-MM-DDTHH:MM" wall time in `timeZone`, matching how sun times arrive from the server. */
export function clockIn(timeZone: string, now: Date): string {
  // sv-SE formats as "2026-11-25 09:30"
  const s = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  return s.replace(' ', 'T');
}

// Wall times compared as if UTC: both sides are in the same zone, so only the difference matters.
const minutes = (wall: string) => Date.parse(`${wall}:00Z`) / 60_000;
const hhmm = (wall: string) => wall.slice(11, 16);

export function duration(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  if (h === 0 && m > 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export function nextSunEvent(
  sun: Sun,
  now: string,
): { label: string; at: string; in: string } | null {
  if (sun.polar || !sun.sunrise || !sun.sunset) return null;
  const t = minutes(now);
  for (const [label, at] of [
    ['Sunrise', sun.sunrise],
    ['Sunset', sun.sunset],
  ] as const) {
    const left = minutes(at) - t;
    if (left > 0) return { label, at: hhmm(at), in: duration(left) };
  }
  return null;
}

/** Where the sun is between sunrise (0) and sunset (1), clamped; polar day 1, polar night 0. */
export function daylightFraction(sun: Sun, now: string): number {
  if (!sun.sunrise || !sun.sunset) return sun.polar === 'day' ? 1 : 0;
  const rise = minutes(sun.sunrise);
  const f = (minutes(now) - rise) / (minutes(sun.sunset) - rise);
  return Math.min(1, Math.max(0, f));
}

const KIND_LABELS: Record<string, string> = {
  rain_uv: 'Rain and UV',
  headlines: 'Top headlines',
};

/** A kind in words, for announcements and dialogs; also for a kind this build does not know. */
export function kindLabel(kind: string): string {
  const s = KIND_LABELS[kind] ?? kind.replaceAll('_', ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

type RainDay = FiguresOf<'rain_uv'>['days'][number];

/** A missing value says so: it is never shown as 0. */
export const rainText = (d: RainDay) =>
  d.rainChancePct === null ? 'Rain not available' : `Rain ${d.rainChancePct}%`;

/** The index the WHO band was chosen on (rounded), and the band. */
export const uvReading = (index: number) => ({ index: Math.round(index), band: uvBand(index) });

export interface CountdownRow {
  name: string;
  date: string;
  /** Days left, negative once passed; null when the date cannot be read. */
  days: number | null;
}

/** Every date with its days left from the person's own today, soonest first, unreadable ones last. */
export function countdownRows(f: FiguresOf<'countdown'>, now: Date): CountdownRow[] {
  let today = '';
  try {
    today = clockIn(f.timeZone, now).slice(0, 10);
  } catch {
    // An unreadable zone: every row says "not available".
  }
  return f.dates
    .map(({ name, date }) => {
      const days = daysUntil(date, today);
      return { name, date, days: Number.isNaN(days) ? null : days };
    })
    .sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity) || 0);
}

export const upcoming = (rows: CountdownRow[]) =>
  rows.filter((r) => r.days === null || r.days >= 0);

export function daysText(days: number | null): string {
  if (days === null) return 'not available';
  if (days === 0) return 'Today';
  return days === 1 ? 'Tomorrow' : `${days} days`;
}

export interface CityRow {
  name: string;
  /** Null when the city's zone cannot be read. */
  time: string | null;
  /** "+9 h", "Same time"; null when either zone cannot be read. */
  difference: string | null;
  day: 'tomorrow' | 'yesterday' | null;
  /** How far through its own day the city is, 0 to 1; null when its zone cannot be read. */
  dayFraction: number | null;
}

/** A name as it can be saved: a control character (a pasted tab) becomes a space. */
export const plainName = (name: string): string => name.replace(/\p{Cc}/gu, ' ').trim();

/** A found city's name, cut to 80 characters by code point so that no emoji is halved. */
export const cityName = (name: string): string => [...plainName(name)].slice(0, 80).join('').trim();

/** Each city's time now and how far it is from the person's own zone. */
export function cityRows(f: FiguresOf<'world_clock'>, now: Date): CityRow[] {
  return f.cities.map(({ name, timeZone }) => {
    const row: CityRow = { name, time: null, difference: null, day: null, dayFraction: null };
    try {
      row.time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone });
      const [h, min] = hhmm(clockIn(timeZone, now)).split(':').map(Number);
      row.dayFraction = (h! * 60 + min!) / 1440;
      const { minutes: m, dayDiff } = zoneOffset(timeZone, f.timeZone, now);
      row.difference = m === 0 ? 'Same time' : `${m > 0 ? '+' : '\u2212'}${duration(Math.abs(m))}`;
      row.day = dayDiff > 0 ? 'tomorrow' : dayDiff < 0 ? 'yesterday' : null;
    } catch {
      // What could not be read stays null.
    }
    return row;
  });
}

type Summarisable = { kind: WidgetT['kind']; figures?: WidgetT['figures'] };

/** `now` is wall time in the widget's place (sunrise); `at` is the instant (countdown, clock). */
export function summary(
  w: Summarisable,
  unit: TemperatureUnitT,
  now: string,
  at: Date = new Date(),
): string | null {
  if (!w.figures) return null;
  const deg = (c: number) => `${Math.round(unit === 'F' ? (c * 9) / 5 + 32 : c)}°`;
  switch (w.kind) {
    case 'weather': {
      const f = w.figures as FiguresOf<'weather'>;
      return `${deg(f.temperatureC)} ${f.condition} · H ${deg(f.todayMaxC)} L ${deg(f.todayMinC)}`;
    }
    case 'sunrise': {
      const f = w.figures as Sun;
      if (f.polar) return f.polar === 'day' ? 'Sun up all day' : 'Sun down all day';
      const next = nextSunEvent(f, now);
      if (next) return `${next.label} ${next.at} · in ${next.in}`;
      return `Sunrise ${hhmm(f.sunrise!)} · Sunset ${hhmm(f.sunset!)}`;
    }
    case 'currency': {
      const row = (w.figures as FiguresOf<'currency'>).rows.find((r) => 'rate' in r);
      return row && 'rate' in row ? `${row.code} ${row.rate}` : 'Rate not available yet';
    }
    case 'spend_pace': {
      const f = w.figures as FiguresOf<'spend_pace'>;
      const days = f.daysLeft === 1 ? '1 day left' : `${f.daysLeft} days left`;
      return f.pct === null ? days : `${Math.round(f.pct)}% of budget · ${days}`;
    }
    case 'fixed_costs': {
      const f = w.figures as FiguresOf<'fixed_costs'>;
      return f.allRecorded ? 'All recorded' : `${f.remaining.length} still to record`;
    }
    case 'stocks': {
      const [first, ...rest] = (w.figures as FiguresOf<'stocks'>).listings;
      if (!first) return 'No companies yet';
      const c = first.closes;
      if (c.length === 0) return `${first.ticker} no prices yet`;
      const price = formatPrice(c[c.length - 1]![1], first.unit);
      const d = c.length < 2 ? null : change(c[c.length - 2]![1], c[c.length - 1]![1]);
      const move = d ? ` ${d.direction} ${formatPercent(d.bp)}` : '';
      return `${first.ticker} ${price}${move}${rest.length ? ` · +${rest.length}` : ''}`;
    }
    case 'rain_uv': {
      const d = (w.figures as FiguresOf<'rain_uv'>).days[0];
      if (!d) return 'Forecast not available';
      const uv = d.uvIndex === null ? null : uvReading(d.uvIndex);
      return `${rainText(d)} · ${uv ? `UV ${uv.index} ${uv.band}` : 'UV not available'}`;
    }
    case 'air_quality': {
      const { index } = w.figures as FiguresOf<'air_quality'>;
      return index === null ? 'AQI not available' : `AQI ${index} ${aqiBand(index)}`;
    }
    // Never a headline: the Guardian's credit has to stand beside every story.
    case 'headlines':
      return 'The newest from your topics';
    case 'countdown': {
      const [next] = upcoming(countdownRows(w.figures as FiguresOf<'countdown'>, at));
      return next ? `${next.name} · ${daysText(next.days)}` : 'No dates coming up';
    }
    case 'world_clock': {
      const rows = cityRows(w.figures as FiguresOf<'world_clock'>, at);
      // A no-break space keeps "10:24 PM" on one line.
      const shown = rows
        .slice(0, 2)
        .map((r) => `${r.name} ${r.time?.replace(/\s/g, '\u00a0') ?? 'not available'}`);
      if (rows.length > 2) shown.push(`+${rows.length - 2} more`);
      return shown.join(' · ');
    }
    // A kind this build does not know.
    default:
      return null;
  }
}

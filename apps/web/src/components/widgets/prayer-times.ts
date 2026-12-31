/** Prayer times for a place, worked out in the browser. Pure: no DOM, no stores. */
import { CalculationMethod, Coordinates, HighLatitudeRule, Madhab, PrayerTimes } from 'adhan';
import type { PrayerTimesFiguresT } from '@desk/contracts';
import { clockIn, minutesLeft } from './widget-time.js';

const NAMES = [
  ['fajr', 'Fajr'],
  ['sunrise', 'Sunrise'],
  ['dhuhr', 'Dhuhr'],
  ['asr', 'Asr'],
  ['maghrib', 'Maghrib'],
  ['isha', 'Isha'],
] as const;

export type PrayerKey = (typeof NAMES)[number][0];
export interface Entry {
  key: PrayerKey;
  label: string;
  /** Null where the time does not exist (polar places). */
  at: Date | null;
}
export type Prayer = Entry & { at: Date };

export const NO_TIMES = 'Prayer times can’t be worked out here today.';

/** "13:44" in the place. */
export const timeIn = (timeZone: string, at: Date) => clockIn(timeZone, at).slice(11, 16);
const dateIn = (timeZone: string, at: Date) => clockIn(timeZone, at).slice(0, 10);

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const SHORT_NIGHTS = {
  twilight_angle: HighLatitudeRule.TwilightAngle,
  seventh_of_the_night: HighLatitudeRule.SeventhOfTheNight,
  middle_of_the_night: HighLatitudeRule.MiddleOfTheNight,
};

function calculate(f: PrayerTimesFiguresT, date: string): Entry[] {
  const params =
    f.method === 'moonsighting_committee'
      ? CalculationMethod.MoonsightingCommittee()
      : CalculationMethod.MuslimWorldLeague();
  params.madhab = f.asr === 'hanafi' ? Madhab.Hanafi : Madhab.Shafi;
  // Always set: the library's own default is the middle of the night.
  params.highLatitudeRule = SHORT_NIGHTS[f.shortNights];
  params.adjustments = { ...f.offsets, sunrise: 0 };
  // The library reads the local year, month and day; noon stays clear of clock changes.
  const [y, m, d] = date.split('-').map(Number);
  const times = new PrayerTimes(
    new Coordinates(f.lat, f.lon),
    new Date(y!, m! - 1, d!, 12),
    params,
  );
  const day: Entry[] = NAMES.map(([key, label]) => {
    const at = times[key];
    return { key, label, at: Number.isNaN(at.getTime()) ? null : at };
  });
  // Near polar night the library's Asr is nonsense. Judged without the person's offsets.
  const own = (i: number, key: 'dhuhr' | 'asr' | 'maghrib') => {
    const at = day[i]!.at;
    return at && at.getTime() - f.offsets[key] * 60_000;
  };
  const [dhuhr, asr, maghrib] = [own(2, 'dhuhr'), own(3, 'asr'), own(4, 'maghrib')];
  const sunIsSouth = date.slice(5) < '03-21' || date.slice(5) > '09-22';
  const real = maghrib ? asr! > dhuhr! && asr! < maghrib : f.lat > 0 !== sunIsSouth;
  if (!real) day[3]!.at = null;
  return day;
}

/** The six times of the place's calendar day `date` ("YYYY-MM-DD"), in order. */
export function timesOn(f: PrayerTimesFiguresT, date: string): Entry[] {
  const day = calculate(f, date);
  const noon = day[2]!.at;
  if (!noon) return day;
  // Far from its zone's meridian (Samoa), the library answers for the next or previous day.
  const on = dateIn(f.placeTimeZone, noon);
  return on === date ? day : calculate(f, addDays(date, on < date ? 1 : -1));
}

export interface PrayerNow {
  next: Prayer | null;
  previous: Prayer | null;
  /** How far from the previous prayer to the next, 0 to 1. */
  fraction: number;
  /** The six times of the day that owns `next`; the place's today when there is no next. */
  day: Entry[];
  /** `next` is on a later calendar day in the place than now. */
  tomorrow: boolean;
}

/** Null when the place's time zone cannot be read. */
export function prayerNow(f: PrayerTimesFiguresT, now: Date): PrayerNow | null {
  let today: string;
  try {
    today = dateIn(f.placeTimeZone, now);
  } catch {
    return null;
  }
  const days = [-1, 0, 1].map((n) => timesOn(f, addDays(today, n)));
  let next: Prayer | null = null;
  let previous: Prayer | null = null;
  let day = days[1]!;
  // Compared one by one, not by position: offsets can put a prayer past its neighbour.
  for (const entries of days) {
    for (const e of entries) {
      if (e.key === 'sunrise' || !e.at) continue;
      const prayer = e as Prayer;
      if (prayer.at > now) {
        if (!next || prayer.at < next.at) [next, day] = [prayer, entries];
      } else if (!previous || prayer.at > previous.at) previous = prayer;
    }
  }
  const fraction =
    next && previous
      ? (now.getTime() - previous.at.getTime()) / (next.at.getTime() - previous.at.getTime())
      : 0;
  const tomorrow = !!next && dateIn(f.placeTimeZone, next.at) > today;
  return { next, previous, fraction, day, tomorrow };
}

/** The widget's one line on a phone. */
export function prayerSummary(f: PrayerTimesFiguresT, at: Date): string {
  const p = prayerNow(f, at);
  if (!p) return 'Prayer times not available';
  if (!p.next) return NO_TIMES;
  const time = timeIn(f.placeTimeZone, p.next.at);
  return `${p.next.label} ${time} · in ${minutesLeft(p.next.at, at)}`;
}

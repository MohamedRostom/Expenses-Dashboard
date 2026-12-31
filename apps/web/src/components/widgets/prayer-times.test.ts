import { describe, expect, it } from 'vitest';
import type { PrayerTimesFiguresT } from '@desk/contracts';
import { prayerNow, prayerSummary, timeIn, timesOn } from './prayer-times.js';

const figures = (
  lat: number,
  lon: number,
  placeTimeZone: string,
  over: Partial<PrayerTimesFiguresT> = {},
): PrayerTimesFiguresT => ({
  place: 'x',
  lat,
  lon,
  placeTimeZone,
  showZone: false,
  method: 'muslim_world_league',
  asr: 'standard',
  shortNights: 'twilight_angle',
  offsets: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
  ...over,
});
const offsets = (o: Partial<PrayerTimesFiguresT['offsets']>) => ({
  offsets: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0, ...o },
});

const manchester = (over: Partial<PrayerTimesFiguresT> = {}) =>
  figures(53.48, -2.24, 'Europe/London', over);
const reykjavik = figures(64.15, -21.94, 'Atlantic/Reykjavik');
const tromso = figures(69.65, 18.96, 'Europe/Oslo');

/** The six times in the place's zone, "--" for a time that does not exist. */
const day = (f: PrayerTimesFiguresT, date: string) =>
  timesOn(f, date)
    .map((e) => (e.at ? timeIn(f.placeTimeZone, e.at) : '--'))
    .join(' ');

describe('timesOn', () => {
  it('lists the six times in order in the place', () => {
    expect(timesOn(manchester(), '2026-12-31').map((e) => e.label)).toEqual([
      'Fajr',
      'Sunrise',
      'Dhuhr',
      'Asr',
      'Maghrib',
      'Isha',
    ]);
    expect(day(manchester(), '2026-12-31')).toBe('06:14 08:25 12:13 13:44 15:59 18:03');
    expect(day(figures(30.04, 31.24, 'Africa/Cairo'), '2026-12-31')).toBe(
      '05:25 06:51 11:59 14:47 17:05 18:26',
    );
  });

  it('rule 1: works on instants, so both London clock-change days read right', () => {
    const london = figures(51.51, -0.13, 'Europe/London', {
      shortNights: 'middle_of_the_night',
    });
    const spring = day(london, '2026-03-29').split(' ');
    expect([spring[1], spring[2], spring[3], spring[4]]).toEqual([
      '06:43',
      '13:06',
      '16:35',
      '19:29',
    ]);
    const autumn = timesOn(london, '2026-10-25');
    expect(timeIn('Europe/London', autumn[2]!.at!)).toBe('11:46'); // GMT again
    expect(autumn[2]!.at!.toISOString()).toContain('2026-10-25T11:46');
  });

  it('rule 2: the day is the place’s calendar day (Apia)', () => {
    const apia = figures(-13.83, -171.77, 'Pacific/Apia');
    for (const e of timesOn(apia, '2026-12-31'))
      expect(e.at!.toLocaleDateString('sv-SE', { timeZone: 'Pacific/Apia' })).toBe('2026-12-31');
  });

  it('rule 6: the short-nights rule is always passed', () => {
    expect(day(manchester(), '2026-06-21')).toBe('02:34 04:40 13:12 17:38 21:42 23:40');
    const seventh = day(manchester({ shortNights: 'seventh_of_the_night' }), '2026-06-21');
    expect(seventh.split(' ')[0]).toBe('03:40');
    expect(seventh.split(' ')[5]).toBe('22:42');
    const middle = day(manchester({ shortNights: 'middle_of_the_night' }), '2026-06-21');
    expect(middle.split(' ')[0]).toBe('01:11');
    expect(middle.split(' ')[5]).toBe('01:11');
    expect(day(manchester({ method: 'moonsighting_committee' }), '2026-06-21')).toBe(
      '02:38 04:40 13:16 17:38 21:45 23:02',
    );
  });

  it('rule 7: a time that does not exist is null, and the others stay', () => {
    expect(day(tromso, '2026-06-21')).toBe('-- -- 12:47 17:58 -- --');
    expect(day(tromso, '2026-12-21')).toBe('06:28 -- 11:43 -- -- 16:44');
  });

  it('rule 7: near polar night an Asr outside Dhuhr to Maghrib does not exist', () => {
    const south = figures(-68, -68, 'America/Punta_Arenas');
    for (const [place, winter] of [
      [tromso, ['11', '12', '01']],
      [south, ['05', '06', '07']],
    ] as const)
      for (const method of ['muslim_world_league', 'moonsighting_committee'] as const)
        for (const asr of ['standard', 'hanafi'] as const)
          for (let n = 0; n < 365; n++) {
            const date = new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
            const [, sunrise, dhuhr, a, maghrib] = timesOn({ ...place, method, asr }, date).map(
              (e) => e.at?.getTime(),
            );
            const where = `${place.lat} ${date} ${method} ${asr}`;
            if (a && maghrib) {
              expect(a, where).toBeGreaterThan(dhuhr!);
              expect(a, where).toBeLessThan(maghrib);
            }
            if (!sunrise && !maghrib && (winter as readonly string[]).includes(date.slice(5, 7)))
              expect(a, where).toBeUndefined();
          }
  });

  it('rule 7: offsets do not decide whether Asr exists', () => {
    const moved = { ...tromso, ...offsets({ asr: -60, maghrib: 60, dhuhr: -30 }) };
    const exists = (f: PrayerTimesFiguresT, date: string) => !!timesOn(f, date)[3]!.at;
    for (const [year, month] of [
      [2026, 10],
      [2027, 0],
    ] as const)
      for (let d = 1; d <= 30; d++) {
        const date = new Date(Date.UTC(year, month, d)).toISOString().slice(0, 10);
        expect(exists(moved, date), date).toBe(exists(tromso, date));
      }
  });

  it('applies the Hanafi Asr and each offset', () => {
    const base = timesOn(manchester(), '2026-12-31');
    const hanafi = timesOn(manchester({ asr: 'hanafi' }), '2026-12-31');
    expect(hanafi[3]!.at!.getTime()).toBeGreaterThan(base[3]!.at!.getTime());
    expect(
      day(manchester(offsets({ fajr: 1, dhuhr: 2, asr: 3, maghrib: -4, isha: -60 })), '2026-12-31'),
    ).toBe('06:15 08:25 12:15 13:47 15:55 17:03');
  });
});

describe('prayerNow', () => {
  const at = (f: PrayerTimesFiguresT, iso: string) => prayerNow(f, new Date(iso))!;

  it('rule 3: names the next prayer, the one before and how far along', () => {
    const p = at(manchester(), '2026-12-31T12:38:30Z');
    expect(p.next!.label).toBe('Asr');
    expect(p.previous!.label).toBe('Dhuhr');
    expect(p.fraction).toBeCloseTo(25.5 / 91, 3);
    expect(p.tomorrow).toBe(false);
  });

  it('rule 3: at the very minute of a prayer the following one is next', () => {
    const p = at(manchester(), '2026-12-31T13:44:00Z');
    expect(p.next!.label).toBe('Maghrib');
    expect(p.previous!.label).toBe('Asr');
    expect(p.fraction).toBe(0);
  });

  it('rule 3: yesterday’s Isha is still ahead at half past midnight', () => {
    // Middle of the night: the 21 June Isha falls at 01:11 on the 22nd.
    const p = at(manchester({ shortNights: 'middle_of_the_night' }), '2026-06-21T23:30:00Z');
    expect(p.next!.label).toBe('Isha');
    expect(p.tomorrow).toBe(false);
    expect(timeIn('Europe/London', p.day[2]!.at!)).toBe('13:12');
    expect(p.day[0]!.at!.toISOString()).toContain('2026-06-2');
    expect(p.day[2]!.at!.toISOString()).toContain('2026-06-21');
  });

  it('rule 3: a Maghrib after midnight (Reykjavik)', () => {
    const p = at(reykjavik, '2026-06-22T00:00:00Z');
    expect(p.next!.label).toBe('Maghrib');
    expect(timeIn('Atlantic/Reykjavik', p.next!.at)).toBe('00:04');
  });

  it('rule 4: sunrise is listed but never next or previous', () => {
    const p = at(manchester(), '2026-12-31T07:00:00Z'); // after Fajr, before sunrise
    expect(p.next!.label).toBe('Dhuhr');
    expect(at(manchester(), '2026-12-31T09:00:00Z').previous!.label).toBe('Fajr');
  });

  it('rule 5: after Isha the list is tomorrow’s', () => {
    const p = at(manchester(), '2026-12-31T19:00:00Z');
    expect(p.next!.label).toBe('Fajr');
    expect(p.previous!.label).toBe('Isha');
    expect(p.tomorrow).toBe(true);
    expect(p.day[0]!.at).toEqual(p.next!.at);
  });

  it('offsets that move a prayer past its neighbour or over midnight', () => {
    // Asr 13:44 + 60 and Maghrib 15:59 - 60 swap over: 14:59 Maghrib, then 14:44 Asr first.
    const swapped = manchester(offsets({ asr: 60, maghrib: -90 }));
    const p = at(swapped, '2026-12-31T13:00:00Z');
    expect(p.next!.label).toBe('Maghrib');
    expect(at(swapped, '2026-12-31T14:35:00Z').next!.label).toBe('Asr');
    // Middle-of-the-night Isha 01:11 pulled back before midnight.
    const early = manchester({
      shortNights: 'middle_of_the_night',
      ...offsets({ isha: -60 }),
    });
    expect(timeIn('Europe/London', at(early, '2026-06-21T22:00:00Z').next!.at)).toBe('00:11');
  });

  it('rule 7: in a polar summer only the prayers that exist are next', () => {
    const p = at(tromso, '2026-06-21T17:00:00Z');
    expect(p.next!.label).toBe('Dhuhr');
    expect(p.tomorrow).toBe(true);
    expect(p.day[0]!.at).toBeNull();
  });

  it('rule 7: with nothing to work out there is no next, and the place’s today is listed', () => {
    const p = at(manchester({ lon: NaN }), '2026-12-31T12:00:00Z');
    expect(p.next).toBeNull();
    expect(p.previous).toBeNull();
    expect(p.fraction).toBe(0);
    expect(p.day.map((e) => e.at)).toEqual([null, null, null, null, null, null]);
  });

  it('answers null for a time zone it cannot read', () => {
    expect(prayerNow(figures(1, 1, 'Not/AZone'), new Date())).toBeNull();
  });
});

describe('prayerSummary', () => {
  const line = (over: Partial<PrayerTimesFiguresT>, iso: string) =>
    prayerSummary(manchester(over), new Date(iso));

  it('is the next prayer, its time and how long is left', () => {
    expect(line({}, '2026-12-31T12:38:30Z')).toBe('Asr 13:44 · in 1 h 6 min');
    expect(line({}, '2026-12-31T12:39:00Z')).toBe('Asr 13:44 · in 1 h 5 min');
  });

  it('says why when there is nothing to show', () => {
    expect(line({ lon: NaN }, '2026-12-31T12:00:00Z')).toBe(
      'Prayer times can’t be worked out here today.',
    );
    expect(line({ placeTimeZone: 'Not/AZone' }, '2026-12-31T12:00:00Z')).toBe(
      'Prayer times not available',
    );
  });
});

describe('property: any place up to 48 degrees, any instant', () => {
  // A seeded generator: the same 400 cases on every run.
  let seed = 20261231;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

  it('has a next prayer within 24 hours and Dhuhr on the asked date', () => {
    for (let i = 0; i < 400; i++) {
      const lat = random() * 96 - 48;
      const lon = random() * 360 - 180;
      const hours = Math.round(lon / 15); // the Etc zones invert the sign
      const zone = hours === 0 ? 'Etc/GMT' : `Etc/GMT${hours > 0 ? '-' : '+'}${Math.abs(hours)}`;
      const now = new Date(Date.UTC(2026, 0, 1) + random() * 3 * 365 * 86_400_000);
      const f = figures(lat, lon, zone);
      const where = `${lat} ${lon} ${zone} ${now.toISOString()}`;
      const ahead = prayerNow(f, now)!.next!.at.getTime() - now.getTime();
      expect(ahead, where).toBeGreaterThan(0);
      expect(ahead, where).toBeLessThan(86_400_000);
      const date = now.toLocaleDateString('sv-SE', { timeZone: zone });
      const dhuhr = timesOn(f, date)[2]!.at!;
      expect(dhuhr.toLocaleDateString('sv-SE', { timeZone: zone }), where).toBe(date);
    }
  });
});

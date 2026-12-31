import { createApp, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import type { PrayerTimesFiguresT } from '@desk/contracts';

const BASE: PrayerTimesFiguresT = {
  place: 'Manchester',
  lat: 53.48,
  lon: -2.24,
  placeTimeZone: 'Europe/London',
  showZone: false,
  method: 'muslim_world_league',
  asr: 'standard',
  shortNights: 'twilight_angle',
  offsets: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
};

async function mount(figures: PrayerTimesFiguresT, now = '2026-12-31T12:39:00Z') {
  const { default: W } = await import('./PrayerTimesWidget.vue');
  const el = document.createElement('div');
  createApp(W, { figures, now: new Date(now) }).mount(el);
  await nextTick();
  return el;
}

const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
const rows = (el: Element) => [...el.querySelectorAll('li')];
const note = (el: Element) => el.querySelector('.desk-prayer-note')?.textContent?.trim();

describe('PrayerTimesWidget', () => {
  it('leads with the next prayer and how long is left, and lists the day', async () => {
    const el = await mount(BASE);
    expect(text(el.querySelector('.desk-scale-dial')!)).toBe('13:44 Asr in 1 h 5 min');
    expect(rows(el).map(text)).toEqual([
      'Fajr 06:14',
      'Sunrise 08:25',
      'Dhuhr 12:13',
      'Asr 13:44',
      'Maghrib 15:59',
      'Isha 18:03',
    ]);
    expect(note(el)).toBeUndefined();
    expect(el.querySelector('[aria-live]')).toBeNull();
  });

  it('marks the next row for screen readers', async () => {
    const current = (await mount(BASE)).querySelectorAll('[aria-current="time"]');
    expect([...current].map(text)).toEqual(['Asr 13:44']);
  });

  it('says tomorrow, the zone, or both, only when needed', async () => {
    expect(note(await mount(BASE, '2026-12-31T19:00:00Z'))).toBe('Tomorrow');
    expect(note(await mount({ ...BASE, showZone: true }))).toBe('Europe/London');
    expect(note(await mount({ ...BASE, showZone: true }, '2026-12-31T19:00:00Z'))).toBe(
      'Tomorrow · Europe/London',
    );
  });

  it('draws a missing time as a dash read out as not available', async () => {
    const tromso = { ...BASE, lat: 69.65, lon: 18.96, placeTimeZone: 'Europe/Oslo' };
    const el = await mount(tromso, '2026-06-21T08:00:00Z');
    const fajr = rows(el)[0]!;
    expect(fajr.querySelector('[aria-hidden="true"]')!.className).toBe('desk-prayer-dash');
    expect(fajr.querySelector('.desk-sr-only')!.textContent).toBe('not available');
    expect(text(rows(el)[2]!)).toBe('Dhuhr 12:47');
    expect(text(el)).not.toMatch(/NaN|Invalid/);
  });

  it('says so instead of the dial when there is no next prayer, and keeps the list', async () => {
    const el = await mount({ ...BASE, lon: NaN });
    expect(el.querySelector('.desk-scale-dial')).toBeNull();
    expect(text(el)).toContain('Prayer times can’t be worked out here today.');
    expect(rows(el)).toHaveLength(6);
  });

  it('says not available for a time zone it cannot read, without throwing', async () => {
    const el = await mount({ ...BASE, placeTimeZone: 'Not/AZone' });
    expect(text(el)).toBe('Prayer times not available');
  });
});

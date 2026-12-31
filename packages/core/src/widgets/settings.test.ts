import { describe, expect, it } from 'vitest';
import {
  CURRENCY_CAP,
  PRAYER_ASRS,
  PRAYER_DEFAULTS,
  PRAYER_METHODS,
  PRAYER_OFFSET_KEYS,
  PRAYER_SHORT_NIGHTS,
  MONTH_WIDGET_LIMIT,
  WIDGET_CAP,
  WIDGET_KINDS,
  isListingId,
  normaliseSettings,
  prayerSettings,
  settingsDescriptor,
  validateSettings,
} from './settings.js';

const convertible = new Set(['USD', 'EUR', 'JPY', 'CAD', 'AUD', 'CHF', 'SEK', 'GBP']);
const ctx = { defaultCurrency: 'GBP', convertible, previous: [] as string[], placeId: 'p1' };
const cur = (currencies: unknown, c = ctx) => validateSettings('currency', { currencies }, c);

describe('constants', () => {
  it('has the limits and kinds', () => {
    expect(CURRENCY_CAP).toBe(6);
    expect(MONTH_WIDGET_LIMIT).toBe(8);
    expect(WIDGET_CAP).toBe(50);
    expect([...WIDGET_KINDS]).toEqual([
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
  });
});

describe('air_quality and headlines settings', () => {
  it('air quality needs a place, headlines need nothing', () => {
    expect(settingsDescriptor('air_quality')).toEqual({ fields: [], requiresPlace: true });
    expect(validateSettings('air_quality', {}, { ...ctx, placeId: null })).toEqual([
      { path: 'place_id', message: 'air_quality needs a place' },
    ]);
    expect(settingsDescriptor('headlines')).toEqual({ fields: [], requiresPlace: false });
    expect(validateSettings('headlines', {}, { ...ctx, placeId: null })).toEqual([]);
    expect(validateSettings('headlines', { count: 3 }, ctx).map((i) => i.path)).toEqual(['count']);
  });
});

describe('prayer_times settings', () => {
  const paths = (settings: unknown) =>
    validateSettings('prayer_times', settings, ctx).map((i) => i.path);

  it('needs a place, also when every setting is left out', () => {
    expect(settingsDescriptor('prayer_times').requiresPlace).toBe(true);
    expect(settingsDescriptor('prayer_times').fields.map((f) => f.name)).toEqual([
      'method',
      'asr',
      'shortNights',
      'offsets',
    ]);
    expect(validateSettings('prayer_times', {}, { ...ctx, placeId: null })).toEqual([
      { path: 'place_id', message: 'prayer_times needs a place' },
    ]);
    expect(paths({})).toEqual([]);
  });

  it('accepts every allowed value', () => {
    for (const method of PRAYER_METHODS) expect(paths({ method })).toEqual([]);
    for (const asr of PRAYER_ASRS) expect(paths({ asr })).toEqual([]);
    for (const shortNights of PRAYER_SHORT_NIGHTS) expect(paths({ shortNights })).toEqual([]);
    for (const k of PRAYER_OFFSET_KEYS) {
      expect(paths({ offsets: { [k]: -60 } })).toEqual([]);
      expect(paths({ offsets: { [k]: 60 } })).toEqual([]);
    }
    expect(paths({ offsets: {} })).toEqual([]);
  });

  it.each([
    [{ method: 'egyptian' }, 'method'],
    [{ method: null }, 'method'],
    [{ asr: 'shafi' }, 'asr'],
    [{ shortNights: 'none' }, 'shortNights'],
    [{ offsets: null }, 'offsets'],
    [{ offsets: [] }, 'offsets'],
    [{ offsets: 5 }, 'offsets'],
    [{ offsets: { fajr: 61 } }, 'offsets.fajr'],
    [{ offsets: { isha: -61 } }, 'offsets.isha'],
    [{ offsets: { asr: 1.5 } }, 'offsets.asr'],
    [{ offsets: { dhuhr: '1' } }, 'offsets.dhuhr'],
    [{ offsets: { sunrise: 1 } }, 'offsets.sunrise'],
    [{ volume: 1 }, 'volume'],
  ])('refuses %j at %s', (settings, path) => {
    expect(paths(settings)).toEqual([path]);
  });

  it('fills every key left out, partial offsets included, without sharing the defaults', () => {
    expect(PRAYER_DEFAULTS).toEqual({
      method: 'muslim_world_league',
      asr: 'standard',
      shortNights: 'twilight_angle',
      offsets: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
    });
    expect(prayerSettings({})).toEqual(PRAYER_DEFAULTS);
    expect(prayerSettings(null)).toEqual(PRAYER_DEFAULTS);
    expect(prayerSettings({ asr: 'hanafi', offsets: { isha: 5 } })).toEqual({
      ...PRAYER_DEFAULTS,
      asr: 'hanafi',
      offsets: { ...PRAYER_DEFAULTS.offsets, isha: 5 },
    });
    expect(prayerSettings({}).offsets).not.toBe(PRAYER_DEFAULTS.offsets);
  });
});

describe('stocks settings', () => {
  const stk = (s: unknown) => validateSettings('stocks', s, { ...ctx, placeId: null });
  it('accepts no settings', () => {
    expect(stk({})).toEqual([]);
  });
  it.each([
    ['listings', { listings: [] }],
    ['period', { period: '1M' }],
    ['place', { place: 'p1' }],
  ])('refuses the key %s as an unknown setting', (_n, s) => {
    expect(stk(s).map((i) => i.message)).toEqual([expect.stringContaining('unknown setting')]);
  });
  it('needs no place', () => {
    expect(settingsDescriptor('stocks').requiresPlace).toBe(false);
  });
});

describe('isListingId', () => {
  it('accepts a US or LSE listing id and nothing else', () => {
    expect(isListingId('AAPL.US')).toBe(true);
    expect(isListingId('VOD.LSE')).toBe(true);
    expect(isListingId('AAPL')).toBe(false);
    expect(isListingId('aapl.us')).toBe(false);
  });
});

describe('currency settings', () => {
  it('accepts 1 to 6 convertible codes', () => {
    expect(cur(['USD'])).toEqual([]);
    expect(cur(['USD', 'EUR', 'JPY', 'CAD', 'AUD', 'CHF'])).toEqual([]);
  });
  it('refuses zero and seven codes', () => {
    expect(cur([])).not.toEqual([]);
    expect(cur(['USD', 'EUR', 'JPY', 'CAD', 'AUD', 'CHF', 'SEK'])).not.toEqual([]);
  });
  it('refuses an unknown code, naming it', () => {
    const issues = cur(['USD', 'XYZ']);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toContain('XYZ');
  });
  it('refuses the default currency when being added, naming it', () => {
    const issues = cur(['GBP']);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toContain('GBP');
  });
  it('accepts a previous code that is now the default', () => {
    expect(cur(['GBP', 'USD'], { ...ctx, previous: ['GBP'] })).toEqual([]);
  });
  it('refuses duplicates, naming the code', () => {
    const issues = cur(['USD', 'USD']);
    expect(issues[0]!.message).toContain('USD');
  });
  it('refuses a non-array or unknown keys', () => {
    expect(cur('USD')).not.toEqual([]);
    expect(validateSettings('currency', { currencies: ['USD'], x: 1 }, ctx)).not.toEqual([]);
  });
});

describe('other kinds', () => {
  it.each(['weather', 'sunrise'] as const)('%s needs {} and a place id', (k) => {
    expect(validateSettings(k, {}, ctx)).toEqual([]);
    expect(validateSettings(k, {}, { ...ctx, placeId: null })).toEqual([
      { path: 'place_id', message: expect.any(String) },
    ]);
    expect(validateSettings(k, {}, { ...ctx, placeId: '' })).toHaveLength(1);
    expect(validateSettings(k, { a: 1 }, ctx)).not.toEqual([]);
  });
  it.each(['spend_pace', 'fixed_costs'] as const)('%s accepts {} only', (k) => {
    expect(validateSettings(k, {}, { ...ctx, placeId: null })).toEqual([]);
    expect(validateSettings(k, { a: 1 }, ctx)).not.toEqual([]);
  });
});

describe('settingsDescriptor', () => {
  it('describes currency fields and empty others', () => {
    expect(settingsDescriptor('currency').fields[0]).toMatchObject({ name: 'currencies', max: 6 });
    expect(settingsDescriptor('spend_pace').fields).toEqual([]);
  });
});

describe('rain_uv settings', () => {
  it('needs a place and takes no settings', () => {
    expect(settingsDescriptor('rain_uv')).toEqual({ fields: [], requiresPlace: true });
    expect(validateSettings('rain_uv', {}, ctx)).toEqual([]);
    expect(validateSettings('rain_uv', {}, { ...ctx, placeId: null })).toEqual([
      { path: 'place_id', message: 'rain_uv needs a place' },
    ]);
    expect(validateSettings('rain_uv', { days: 3 }, ctx).map((i) => i.path)).toEqual(['days']);
  });
});

const paths = (kind: 'countdown' | 'world_clock', s: unknown) =>
  validateSettings(kind, s, { ...ctx, placeId: null }).map((i) => i.path);

describe('countdown settings', () => {
  const item = { name: 'Lisbon trip', date: '2027-02-14' };
  const dates = (...items: unknown[]) => paths('countdown', { dates: items });

  it('accepts 1 to 6 dates, past ones included', () => {
    expect(dates(item)).toEqual([]);
    expect(dates({ name: 'x', date: '1900-01-01' }, { name: 'x', date: '2199-12-31' })).toEqual([]);
    expect(dates({ name: 'y'.repeat(40), date: '2028-02-29' })).toEqual([]);
    expect(dates({ name: 'Party \u{1F389}', date: '2028-02-29' })).toEqual([]);
    expect(settingsDescriptor('countdown')).toEqual({
      fields: [{ name: 'dates', type: 'countdown-dates', min: 1, max: 6 }],
      requiresPlace: false,
    });
  });

  it.each([
    ['nothing', {}],
    ['not a list', { dates: 'x' }],
    ['an empty list', { dates: [] }],
    ['seven', { dates: Array.from({ length: 7 }, (_, i) => ({ ...item, name: `n${i}` })) }],
  ])('refuses %s at dates', (_n, s) => {
    expect(paths('countdown', s)).toEqual(['dates']);
  });

  it.each([
    ['an empty name', { ...item, name: '   ' }, 'dates.0.name'],
    ['a long name', { ...item, name: 'y'.repeat(41) }, 'dates.0.name'],
    ['a control character', { ...item, name: 'a\u0007b' }, 'dates.0.name'],
    ['a lone surrogate', { ...item, name: 'a\uD800b' }, 'dates.0.name'],
    ['a numeric name', { ...item, name: 3 }, 'dates.0.name'],
    ['an impossible date', { ...item, date: '2027-02-29' }, 'dates.0.date'],
    ['a loose date', { ...item, date: '2027-2-1' }, 'dates.0.date'],
    ['too early', { ...item, date: '1899-12-31' }, 'dates.0.date'],
    ['too late', { ...item, date: '2200-01-01' }, 'dates.0.date'],
    ['no date', { name: 'x' }, 'dates.0.date'],
    ['an unknown key', { ...item, colour: 'red' }, 'dates.0.colour'],
    ['null', null, 'dates.0'],
    ['a list', [], 'dates.0'],
  ])('refuses %s', (_n, bad, path) => {
    expect(dates(bad)).toEqual([path]);
  });

  it('refuses the same name and date twice, ignoring surrounding spaces', () => {
    expect(dates(item, { ...item, name: ' Lisbon trip ' })).toEqual(['dates.1']);
    expect(dates(item, { ...item, date: '2027-02-15' })).toEqual([]);
  });
});

describe('world_clock settings', () => {
  const item = { name: 'Tokyo', timeZone: 'Asia/Tokyo' };
  const cities = (...items: unknown[]) => paths('world_clock', { cities: items });

  it('accepts 1 to 6 cities', () => {
    expect(cities(item)).toEqual([]);
    expect(cities({ name: 'y'.repeat(80), timeZone: 'Asia/Kolkata' })).toEqual([]);
    expect(settingsDescriptor('world_clock').fields).toEqual([
      { name: 'cities', type: 'cities', min: 1, max: 6 },
    ]);
  });

  it.each([
    ['a long name', { ...item, name: 'y'.repeat(81) }, 'cities.0.name'],
    ['a newline inside', { ...item, name: 'a\nb' }, 'cities.0.name'],
    ['an unknown zone', { ...item, timeZone: 'Mars/Olympus' }, 'cities.0.timeZone'],
    ['no zone', { name: 'Tokyo' }, 'cities.0.timeZone'],
    ['coordinates', { ...item, lat: 35.68 }, 'cities.0.lat'],
  ])('refuses %s', (_n, bad, path) => {
    expect(cities(bad)).toEqual([path]);
  });

  it('refuses the same name and zone twice, seven cities and unknown top keys', () => {
    expect(cities(item, item)).toEqual(['cities.1']);
    expect(cities(...Array.from({ length: 7 }, (_, i) => ({ ...item, name: `c${i}` })))).toEqual([
      'cities',
    ]);
    expect(paths('world_clock', { cities: [item], home: 'x' })).toEqual(['home']);
  });
});

describe('normaliseSettings', () => {
  it('trims the names it stores and leaves other kinds alone', () => {
    expect(
      normaliseSettings('countdown', { dates: [{ name: ' Trip ', date: '2027-01-01' }] }),
    ).toEqual({ dates: [{ name: 'Trip', date: '2027-01-01' }] });
    expect(
      normaliseSettings('world_clock', { cities: [{ name: 'Tokyo ', timeZone: 'Asia/Tokyo' }] }),
    ).toEqual({ cities: [{ name: 'Tokyo', timeZone: 'Asia/Tokyo' }] });
    expect(normaliseSettings('currency', { currencies: ['USD'] })).toEqual({
      currencies: ['USD'],
    });
  });
});

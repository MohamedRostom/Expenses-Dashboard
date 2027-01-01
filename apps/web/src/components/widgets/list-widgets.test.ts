import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick, reactive, type Component } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WidgetT } from '@desk/contracts';
import { summary, kindLabel, countdownRows, cityRows } from './widget-summary.js';
import RainUvWidget from './RainUvWidget.vue';
import CountdownWidget from './CountdownWidget.vue';
import WorldClockWidget from './WorldClockWidget.vue';
import SunriseWidget from './SunriseWidget.vue';
import PrayerTimesWidget from './PrayerTimesWidget.vue';
import CurrencyWidget from './CurrencyWidget.vue';
import WeatherWidget from './WeatherWidget.vue';
import SpendPaceWidget from './SpendPaceWidget.vue';
import FixedCostsWidget from './FixedCostsWidget.vue';
import StockTile from './StockTile.vue';
import AirQualityWidget from './AirQualityWidget.vue';
import { formatDate } from '../../utils/format.js';

type Figures<K extends WidgetT['kind']> = NonNullable<Extract<WidgetT, { kind: K }>['figures']>;

const RAIN: Figures<'rain_uv'> = {
  place: 'Leeds',
  days: [
    { date: '2026-12-30', rainChancePct: 70, uvIndex: 2.4 },
    { date: '2026-12-31', rainChancePct: 0, uvIndex: 5.5 },
    { date: '2027-01-01', rainChancePct: null, uvIndex: null },
    { date: '2027-01-02', rainChancePct: 10, uvIndex: 11 },
  ],
  observedAt: '2026-12-30T09:00:00Z',
  attribution: 'Weather data by Open-Meteo.com',
};
const DATES: Figures<'countdown'> = {
  timeZone: 'Europe/London',
  dates: [
    { name: 'Lisbon trip', date: '2027-01-11' },
    { name: 'Gone', date: '2026-12-29' },
    { name: 'Party', date: '2026-12-31' },
    { name: 'Broken', date: 'soon' },
  ],
};
const CITIES: Figures<'world_clock'> = {
  timeZone: 'Europe/London',
  cities: [
    { name: 'Tokyo', timeZone: 'Asia/Tokyo' },
    { name: 'Kolkata', timeZone: 'Asia/Kolkata' },
    { name: 'New York', timeZone: 'America/New_York' },
    { name: 'Lisbon', timeZone: 'Europe/Lisbon' },
    { name: 'Nowhere', timeZone: 'Not/AZone' },
  ],
};
const NOW = new Date('2026-12-30T22:24:00Z');

async function mount(component: Component, props: Record<string, unknown>) {
  const el = document.createElement('div');
  createApp(component, props).mount(el);
  await nextTick();
  return el;
}
/** Each row's hidden sentence where it has one, else its parts, spaced as they are drawn. */
const rows = (el: Element) =>
  [...el.querySelectorAll('li')].map((li) => {
    const hidden = li.querySelector('.desk-sr-only:not(.desk-countdown-date)');
    return (hidden ? [hidden] : [...li.children])
      .map((c) => c.textContent!.replace(/\s+/g, ' ').trim())
      .filter(Boolean) // a drawing has no words
      .join(' ');
  });
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
const lead = (el: Element) => text(el.querySelector('.desk-countdown-lead')!);

describe('RainUvWidget', () => {
  it('leads with today on the dial, its word and advice', async () => {
    const el = await mount(RainUvWidget, { figures: RAIN });
    expect(text(el)).toContain('2 Low UV');
    expect(text(el)).toContain('No sun protection needed.');
    expect(el.textContent).not.toContain('Leeds'); // the frame's subtitle
  });
  it('reads each day as a sentence, today first', async () => {
    const days = rows(await mount(RainUvWidget, { figures: RAIN }));
    expect(days).toHaveLength(4);
    expect(days[0]).toMatch(/^\w+, 70% chance of rain$/);
    expect(days[2]).toMatch(/^\w+, rain not available$/);
  });
  it('has no marker and no advice without an index', async () => {
    const days = [{ date: '2026-12-30', rainChancePct: 70, uvIndex: null }];
    const el = await mount(RainUvWidget, { figures: { ...RAIN, days } });
    expect(text(el)).toContain('UV not available');
    expect(el.querySelector('[data-testid="dial-marker"], .desk-rain-advice')).toBeNull();
  });
  it('draws each rain figure over a bar of that height, and a dash for a missing one', async () => {
    const el = await mount(RainUvWidget, { figures: RAIN });
    const columns = [...el.querySelectorAll('li')];
    const fill = (i: number) => columns[i]!.querySelector<HTMLElement>('.desk-rain-bar > span')!;
    expect(columns[0]!.querySelector('.desk-rain-num')!.textContent).toBe('70');
    expect(fill(0).style.height).toBe('70%');
    expect(columns[2]!.querySelector('.desk-rain-dash')).not.toBeNull();
    expect(columns[2]!.querySelector('.desk-rain-num')).toBeNull();
    expect(columns[2]!.querySelector('.desk-rain-bar > span')).toBeNull();
  });
  it('puts the marker at the raw index, not the rounded one', async () => {
    const el = await mount(RainUvWidget, { figures: RAIN });
    const marker = el.querySelector<SVGElement>('[data-testid="dial-marker"]')!;
    expect(marker.style.transform).toBe('rotate(36deg)'); // 2.4, read as "2"
  });
  it('keeps a column for each day it has, however few', async () => {
    const figures = { ...RAIN, days: RAIN.days.slice(2) };
    expect(rows(await mount(RainUvWidget, { figures }))).toHaveLength(2);
  });
  it('says so when there are no days', async () => {
    const el = await mount(RainUvWidget, { figures: { ...RAIN, days: [] } });
    expect(el.textContent).toContain('Forecast not available');
  });
});

describe('CountdownWidget', () => {
  it('lists upcoming dates soonest first, leaves past ones out and keeps unreadable ones', async () => {
    const el = await mount(CountdownWidget, { figures: DATES, now: NOW });
    for (const part of ['Tomorrow', 'Party', formatDate('2026-12-31')])
      expect(lead(el)).toContain(part);
    expect(rows(el).map((r) => r.split(' ')[0])).toEqual(['Lisbon', 'Broken']);
    expect(rows(el)[0]).toContain('12 days');
    expect(rows(el)[1]).toContain('not available');
    expect(el.textContent).not.toContain('Gone');
  });
  it('draws only name and days below the lead, keeping the date for screen readers', async () => {
    const el = await mount(CountdownWidget, { figures: DATES, now: NOW });
    const date = el.querySelector('li .desk-countdown-date')!;
    expect(date.classList.contains('desk-sr-only')).toBe(true);
    expect(date.textContent).toBe(formatDate(DATES.dates[0]!.date));
    expect(el.querySelector('.desk-countdown-lead .desk-sr-only')).toBeNull();
  });
  it('has no list for a single date, and leads with its count', async () => {
    const figures = { ...DATES, dates: [DATES.dates[0]!] };
    const el = await mount(CountdownWidget, { figures, now: NOW });
    expect(lead(el)).toContain('12 days Lisbon trip');
    expect(el.querySelector('ul')).toBeNull();
  });
  it('says not available for a lone unreadable date, with its name', async () => {
    const figures = { ...DATES, dates: [DATES.dates[3]!] };
    const el = await mount(CountdownWidget, { figures, now: NOW });
    expect(lead(el)).toBe('not available Broken');
  });
  it("counts from the person's own date, and moves on after their midnight", async () => {
    const tokyo = { ...DATES, timeZone: 'Asia/Tokyo' }; // already 31 December there
    const el = await mount(CountdownWidget, { figures: tokyo, now: NOW });
    expect(lead(el)).toContain('Today');
    const next = countdownRows(DATES, new Date('2027-01-01T00:00:00Z'));
    const passed = next.filter((r) => r.days !== null && r.days < 0).map((r) => r.name);
    expect(passed).toEqual(['Gone', 'Party']);
  });
  it('says when nothing is coming up and offers the settings', async () => {
    const onSettings = vi.fn();
    const figures = { ...DATES, dates: [{ name: 'Gone', date: '2026-12-29' }] };
    const el = await mount(CountdownWidget, { figures, now: NOW, onSettings });
    expect(el.textContent).toContain('No dates coming up');
    el.querySelector('button')!.click();
    expect(onSettings).toHaveBeenCalledOnce();
  });
});

describe('WorldClockWidget', () => {
  it('shows each city with its time and difference from your own zone', async () => {
    const el = await mount(WorldClockWidget, { figures: CITIES, now: NOW });
    const [tokyo, kolkata, york, lisbon, nowhere] = rows(el);
    expect(tokyo).toMatch(/^Tokyo \+9 h, tomorrow 0?7:24(\s[AP]M)?$/);
    expect(kolkata).toContain('+5 h 30 min');
    expect(york).toContain('−5 h');
    expect(york).not.toMatch(/tomorrow|yesterday/);
    expect(lisbon).toContain('Same time');
    expect(nowhere).toBe('Nowhere not available');
    expect(el.querySelector('[aria-live]')).toBeNull();
  });
  it('draws daylight and the time of day under each city whose zone it can read', async () => {
    const el = await mount(WorldClockWidget, { figures: CITIES, now: NOW });
    expect(el.querySelectorAll('.desk-range-bar')).toHaveLength(4); // five cities, one unreadable
    const [tokyo] = cityRows(CITIES, NOW);
    expect(tokyo!.dayFraction).toBeCloseTo(0.3083, 3); // 07:24
    expect(cityRows(CITIES, NOW)[4]!.dayFraction).toBeNull();
    const fill = el.querySelector<HTMLElement>('.desk-range-bar-fill')!;
    expect([fill.style.left, fill.style.right]).toEqual(['25%', '25%']);
  });
  it('says yesterday when the date there is behind yours', async () => {
    const figures = { timeZone: 'Asia/Tokyo', cities: [CITIES.cities[2]!] };
    expect(cityRows(figures, NOW)[0]!.day).toBe('yesterday');
  });
  it('keeps the city times when your own zone is unreadable', () => {
    const [tokyo] = cityRows({ ...CITIES, timeZone: 'Not/AZone' }, NOW);
    expect(tokyo!.time).not.toBeNull();
    expect(tokyo!.difference).toBeNull();
  });
});

describe('words and figures', () => {
  // DESIGN.md: figures in the mono face, words in the UI face.
  const mono = (el: Element, c: string) =>
    [...el.querySelectorAll(c)].map((n) => n.textContent!.replace(/\s+/g, ' ').trim());

  it('rain and UV', async () => {
    const el = await mount(RainUvWidget, { figures: RAIN });
    for (const text of mono(el, '.desk-rain-num')) expect(text).toMatch(/^\d+%?$/);
  });
  it('countdown', async () => {
    const el = await mount(CountdownWidget, { figures: DATES, now: NOW });
    expect(mono(el, '.desk-countdown-num')).toContain('12 days');
    expect(mono(el, '.desk-countdown-num').join()).not.toMatch(/Today|Tomorrow|available/);
  });
  it('world clock', async () => {
    const el = await mount(WorldClockWidget, { figures: CITIES, now: NOW });
    expect(mono(el, '.desk-clock-num')).toContain('+9 h');
    expect(mono(el, '.desk-clock-num').join()).not.toMatch(/Same|tomorrow|available/);
  });
  it('keeps two cities of one name as two rows', async () => {
    const cities = [
      { name: 'Manchester', timeZone: 'Europe/London' },
      { name: 'Manchester', timeZone: 'America/New_York' },
    ];
    const warn = vi.spyOn(console, 'warn');
    const el = await mount(WorldClockWidget, { figures: { ...CITIES, cities }, now: NOW });
    expect(rows(el)).toHaveLength(2);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('phone lines and names', () => {
  const line = (kind: WidgetT['kind'], figures: unknown) =>
    summary({ kind, figures: figures as WidgetT['figures'] }, 'C', '2026-12-30T22:24', NOW);

  it('rain and UV', () => {
    expect(line('rain_uv', RAIN)).toBe('Rain 70% · UV 2 Low');
    expect(line('rain_uv', { ...RAIN, days: [RAIN.days[2]] })).toBe(
      'Rain not available · UV not available',
    );
    expect(line('rain_uv', { ...RAIN, days: [] })).toBe('Forecast not available');
  });
  it('countdown', () => {
    expect(line('countdown', DATES)).toBe('Party · Tomorrow');
    expect(line('countdown', { ...DATES, dates: [DATES.dates[1]] })).toBe('No dates coming up');
  });
  it('world clock shows two cities and counts the rest', () => {
    expect(line('world_clock', CITIES)).toMatch(/^Tokyo 0?7:24.* · Kolkata .* · \+3 more$/);
    expect(line('world_clock', { ...CITIES, cities: [CITIES.cities[4]] })).toBe(
      'Nowhere not available',
    );
  });
  it('never breaks a clock time across lines', () => {
    const time = vi.spyOn(Date.prototype, 'toLocaleTimeString').mockReturnValue('10:24 PM');
    expect(line('world_clock', { ...CITIES, cities: [CITIES.cities[0]] })).toBe(
      'Tokyo 10:24\u00a0PM',
    );
    time.mockRestore();
  });
  it('has no line for a kind this build does not know', () => {
    expect(line('tide_times' as never, {})).toBeNull();
    expect(kindLabel('tide_times')).toBe('Tide times');
    expect(kindLabel('rain_uv')).toBe('Rain and UV');
    expect(kindLabel('spend_pace')).toBe('Spend pace');
  });
});

describe('which widget figures turn over (glass motion)', () => {
  let animated: Element[] = [];
  beforeEach(() => {
    setActivePinia(createPinia()); // money formats in the signed-in currency
    animated = [];
    for (const t of ['--motion-base', '--motion-slow'])
      document.documentElement.style.setProperty(t, '200ms');
    Element.prototype.animate = vi.fn(function (this: Element) {
      animated.push(this);
      return { finished: Promise.resolve() } as unknown as Animation;
    }) as never;
  });
  afterEach(() => {
    delete (Element.prototype as Partial<Element>).animate;
    document.documentElement.removeAttribute('style');
    document.body.innerHTML = '';
  });

  /** Mounted in the document (the tokens are inherited from it), with props a test can change. */
  async function live<P extends object>(component: Component, initial: P) {
    const props = reactive(initial) as P;
    const el = document.body.appendChild(document.createElement('div'));
    createApp({ render: () => h(component, props as Record<string, unknown>) }).mount(el);
    await nextTick();
    return { el, props };
  }
  const flipped = () => animated.map((e) => e.textContent!.replace(/\s+/g, ' ').trim());

  it('a minute tick plays nothing for clocks, countdowns, sunrise and prayer times', async () => {
    const sun = {
      place: 'Leeds',
      sunrise: '2026-12-31T08:20',
      sunset: '2026-12-31T15:50',
      daylightSeconds: 27000,
      placeTimeZone: 'Europe/London',
      showZone: false,
      attribution: '',
    };
    const prayer = {
      place: 'Leeds',
      lat: 53.8,
      lon: -1.55,
      placeTimeZone: 'Europe/London',
      showZone: false,
      method: 'muslim_world_league',
      asr: 'standard',
      shortNights: 'twilight_angle',
      offsets: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
    };
    const ticking = [
      await live(WorldClockWidget, { figures: CITIES, now: NOW }),
      await live(CountdownWidget, { figures: DATES, now: NOW }),
      await live(PrayerTimesWidget, { figures: prayer, now: NOW }),
    ];
    const sunrise = await live(SunriseWidget, { figures: sun, now: '2026-12-31T12:00' });
    const all = [...ticking, sunrise];
    const before = all.map((w) => w.el.textContent);
    // Two hours on, past midnight for the countdown: every one of them shows something new.
    for (const w of ticking) (w.props as { now: Date }).now = new Date('2026-12-31T00:25:00Z');
    sunrise.props.now = '2026-12-31T12:01';
    await nextTick();
    all.forEach((w, i) => expect(w.el.textContent).not.toBe(before[i]));
    expect(animated).toHaveLength(0);
  });

  it('a new euro rate turns over; typing an amount or a new default currency does not', async () => {
    const eur = {
      code: 'EUR',
      rate: 0.864,
      rateDate: '2026-12-30',
      prevChange: null,
      monthChange: null,
    };
    const { el, props } = await live(CurrencyWidget, { rows: [eur], defaultCode: 'GBP' });
    const input = el.querySelector('input')!;
    input.value = '10';
    input.dispatchEvent(new Event('input'));
    await nextTick();
    expect(el.textContent).toContain('8.64');
    props.defaultCode = 'USD';
    props.rows = [{ ...eur, rate: 1.1 }];
    await nextTick();
    expect(animated).toHaveLength(0);
    props.rows = [{ ...eur, rate: 1.2 }];
    await nextTick();
    expect(flipped()).toEqual(['12 USD']);
  });

  it('a new temperature turns over; a unit or a place change does not', async () => {
    const figures = {
      place: 'Leeds',
      temperatureC: 6,
      condition: 'Rain',
      icon: 'rain',
      todayMinC: 2,
      todayMaxC: 8,
      outlook: [],
    };
    const { props } = await live(WeatherWidget, { figures, unit: 'C' });
    props.unit = 'F';
    await nextTick();
    props.figures = { ...figures, place: 'York', temperatureC: 9 };
    await nextTick();
    expect(animated).toHaveLength(0);
    props.figures = { ...figures, place: 'York', temperatureC: 12 };
    await nextTick();
    expect(flipped()).toEqual(['54°F']);
  });

  it('spend pace, fixed costs, a close, the UV and the air index turn over when they change', async () => {
    const pace = {
      spentMinor: 100,
      budgetMinor: 1000,
      pct: 10,
      overBudget: false,
      daysLeft: 3,
      daysInMonth: 31,
      dailyToBudgetMinor: 300,
    };
    const costs = { allRecorded: false, totalExpectedMinor: 500, remaining: [] };
    const listing = {
      id: 'x',
      ticker: 'VOD',
      name: 'Vodafone',
      unit: 'GBP',
      status: 'ok',
      closes: [['2026-12-30', 10000]],
    };
    const air = { place: 'Leeds', index: 20, pm25: 1, pm10: 2, no2: 3, o3: 4 };
    const a = await live(SpendPaceWidget, { figures: pace });
    const b = await live(FixedCostsWidget, { figures: costs });
    const c = await live(StockTile, { listing });
    const d = await live(RainUvWidget, { figures: RAIN });
    const e = await live(AirQualityWidget, { figures: air });
    expect(animated).toHaveLength(0);
    a.props.figures = { ...pace, spentMinor: 200, pct: 20 };
    b.props.figures = { ...costs, totalExpectedMinor: 900 };
    c.props.listing = { ...listing, closes: [['2026-12-31', 11000]] };
    d.props.figures = { ...RAIN, days: [{ ...RAIN.days[0]!, uvIndex: 7 }] };
    e.props.figures = { ...air, index: 55 };
    await nextTick();
    const figures = [
      '.desk-spend-pace-num > span',
      '.desk-fixed-costs-total',
      '.desk-tile-close',
      '.desk-rain-index',
      '.desk-air-index',
    ];
    expect(animated).toHaveLength(6);
    for (const selector of figures) expect(animated.some((el) => el.matches(selector))).toBe(true);
  });
});

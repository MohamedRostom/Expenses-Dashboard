import { createApp, nextTick, type Component } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { WidgetT } from '@desk/contracts';
import { summary, kindLabel, countdownRows, cityRows } from './widget-summary.js';
import RainUvWidget from './RainUvWidget.vue';
import CountdownWidget from './CountdownWidget.vue';
import WorldClockWidget from './WorldClockWidget.vue';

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
/** Each row's parts, spaced as they are drawn. */
const rows = (el: Element) =>
  [...el.querySelectorAll('li')].map((li) =>
    [...li.children].map((c) => c.textContent!.replace(/\s+/g, ' ').trim()).join(' '),
  );

describe('RainUvWidget', () => {
  it('gives today in words, then the next three days with both values', async () => {
    const el = await mount(RainUvWidget, { figures: RAIN });
    expect(el.textContent).toContain('70% chance of rain');
    expect(el.textContent).toContain('UV 2 · Low');
    expect(rows(el)).toHaveLength(3);
    expect(rows(el)[0]).toContain('Rain 0%');
    expect(rows(el)[0]).toContain('UV 6 · High');
    expect(rows(el)[2]).toContain('UV 11 · Extreme');
    expect(el.textContent).not.toContain('Leeds'); // the frame's subtitle
  });
  it('shows a null as not available, never as 0', async () => {
    const el = await mount(RainUvWidget, { figures: RAIN });
    expect(rows(el)[1]).toContain('Rain not available');
    expect(rows(el)[1]).toContain('UV not available');
    expect(rows(el)[1]).not.toMatch(/Rain 0|UV 0/);
  });
  it('says so when there are no days', async () => {
    const el = await mount(RainUvWidget, { figures: { ...RAIN, days: [] } });
    expect(el.textContent).toContain('Forecast not available');
  });
});

describe('CountdownWidget', () => {
  it('lists upcoming dates soonest first, leaves past ones out and keeps unreadable ones', async () => {
    const el = await mount(CountdownWidget, { figures: DATES, now: NOW });
    expect(rows(el).map((r) => r.split(' ')[0])).toEqual(['Party', 'Lisbon', 'Broken']);
    expect(rows(el)[0]).toContain('Tomorrow');
    expect(rows(el)[1]).toContain('12 days');
    expect(rows(el)[2]).toContain('not available');
    expect(el.textContent).not.toContain('Gone');
  });
  it("counts from the person's own date, and moves on after their midnight", async () => {
    const tokyo = { ...DATES, timeZone: 'Asia/Tokyo' }; // already 31 December there
    const el = await mount(CountdownWidget, { figures: tokyo, now: NOW });
    expect(rows(el)[0]).toContain('Today');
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
    expect(tokyo).toMatch(/^Tokyo 0?7:24.*\+9 h.*tomorrow$/);
    expect(kolkata).toContain('+5 h 30 min');
    expect(york).toContain('−5 h');
    expect(york).not.toMatch(/tomorrow|yesterday/);
    expect(lisbon).toContain('Same time');
    expect(nowhere).toBe('Nowhere not available');
    expect(el.querySelector('[aria-live]')).toBeNull();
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

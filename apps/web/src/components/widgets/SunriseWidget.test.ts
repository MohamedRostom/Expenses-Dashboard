import { createApp, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import type { WidgetT } from '@desk/contracts';

type Figures = NonNullable<Extract<WidgetT, { kind: 'sunrise' }>['figures']>;
const BASE: Figures = {
  place: 'Manchester',
  sunrise: '2026-10-03T06:58',
  sunset: '2026-10-03T18:21',
  daylightSeconds: 41000,
  placeTimeZone: 'Europe/London',
  showZone: false,
  attribution: 'Weather data by Open-Meteo.com',
};

async function mount(figures: Figures, now = '2026-10-03T12:00') {
  const { default: W } = await import('./SunriseWidget.vue');
  const el = document.createElement('div');
  createApp(W, { figures, now }).mount(el);
  await nextTick();
  return el;
}

const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

describe('SunriseWidget', () => {
  it('says how long until the next sunrise or sunset in the place', async () => {
    expect((await mount(BASE, '2026-10-03T16:11')).textContent).toContain('Sunset in 2 h 10 min');
    expect((await mount(BASE, '2026-10-03T05:00')).textContent).toContain('Sunrise in 1 h 58 min');
    expect((await mount(BASE, '2026-10-03T20:00')).textContent).not.toContain(' in ');
  });
  it('draws the day as a dial with the sun at the time of day, hidden from screen readers', async () => {
    const el = await mount(BASE, '2026-10-03T12:39');
    const arc = el.querySelector('[data-testid="daylight-arc"]')!;
    expect(arc.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    const marker = arc.querySelector<SVGElement>('[data-testid="dial-marker"]')!;
    const degrees = Number(/rotate\(([\d.]+)deg\)/.exec(marker.style.transform)![1]);
    expect(Math.abs(degrees - 90)).toBeLessThan(1);
    expect(text(el)).toContain('18:21 Sunset');
    expect(text(el)).toContain('Rise 06:58');
    expect(text(el)).toContain('Set 18:21');
  });
  it('leads with sunrise before dawn, and keeps the sunset time after dark', async () => {
    expect(text(await mount(BASE, '2026-10-03T05:00'))).toContain('06:58 Sunrise');
    const night = text(await mount(BASE, '2026-10-03T20:00'));
    expect(night).toContain('18:21 Sunset');
    expect(night).not.toContain(' in ');
  });
  it('draws no dial under a polar sun', async () => {
    const el = await mount({ ...BASE, sunrise: null, sunset: null, polar: 'day' });
    expect(el.querySelector('svg')).toBeNull();
  });
  it('sets labels in the UI face and only the figures in mono', async () => {
    const el = await mount(BASE);
    const nums = [...el.querySelectorAll('.desk-sunrise-num')].map((n) => n.textContent?.trim());
    expect(nums).toEqual(['18:21', '06:58', '18:21', '6 h 21 min', '11 h 23 min']);
  });
  it('shows place-local sunrise, sunset and day length; the credit lives in the strip, no zone', async () => {
    const shown = (await mount(BASE)).textContent ?? '';
    expect(shown).toContain('06:58');
    expect(shown).toContain('18:21');
    expect(shown).toContain('11 h 23 min');
    expect(shown).not.toContain('Weather data by Open-Meteo.com');
    expect(shown).not.toContain('Manchester');
    expect(shown).not.toContain('Europe/London');
  });

  it('shows the zone only when showZone', async () => {
    const text = (await mount({ ...BASE, showZone: true })).textContent ?? '';
    expect(text).toContain('Europe/London');
  });

  it('polar day', async () => {
    const text =
      (await mount({ ...BASE, sunrise: null, sunset: null, daylightSeconds: 86400, polar: 'day' }))
        .textContent ?? '';
    expect(text).toContain('Sun up all day');
    expect(text).toContain('24 h');
    expect(text).not.toContain('Sunrise');
  });

  it('polar night', async () => {
    const text =
      (await mount({ ...BASE, sunrise: null, sunset: null, daylightSeconds: 0, polar: 'night' }))
        .textContent ?? '';
    expect(text).toContain('Sun down all day');
    expect(text).toContain('0 h');
  });
});

import { createApp, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import type { WidgetT } from '@desk/contracts';
import { summary } from './widget-summary.js';

type Figures = NonNullable<Extract<WidgetT, { kind: 'air_quality' }>['figures']>;
const BASE: Figures = {
  place: 'Manchester',
  index: 25,
  pm25: 3.3,
  pm10: 6.2,
  no2: 13.8,
  o3: 66,
  observedAt: '2026-12-30T17:00',
  attribution: 'Air quality by CAMS ENSEMBLE data provider, via Open-Meteo.com',
};

async function mount(figures: Figures) {
  const { default: W } = await import('./AirQualityWidget.vue');
  const el = document.createElement('div');
  createApp(W, { figures }).mount(el);
  await nextTick();
  return el;
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
const line = (figures: Figures) =>
  summary({ kind: 'air_quality', figures }, 'C', '2026-12-30T17:00');

describe('AirQualityWidget', () => {
  it('shows the index with its word, then the four pollutants in µg/m³', async () => {
    const el = await mount(BASE);
    expect(text(el)).toContain('European AQI 25 · Fair');
    const rows = [...el.querySelectorAll('li')].map(text);
    expect(rows).toEqual([
      'PM2.5 3.3 µg/m³',
      'PM10 6.2 µg/m³',
      'NO₂ 13.8 µg/m³',
      'Ozone 66.0 µg/m³',
    ]);
  });
  it('sets only the figures in the mono face', async () => {
    const el = await mount(BASE);
    const nums = [...el.querySelectorAll('.desk-air-num')].map(text);
    expect(nums).toEqual(['25', '3.3', '6.2', '13.8', '66.0']);
  });
  it('says "not available" for what is missing, never 0', async () => {
    const el = await mount({ ...BASE, index: null, pm10: null });
    expect(text(el)).toContain('European AQI not available');
    expect([...el.querySelectorAll('li')].map(text)[1]).toBe('PM10 not available');
    expect([...el.querySelectorAll('.desk-air-num')].map(text)).toEqual(['3.3', '13.8', '66.0']);
  });
  it('has a phone line with the index and its word', () => {
    expect(line(BASE)).toBe('AQI 25 Fair');
    expect(line({ ...BASE, index: null })).toBe('AQI not available');
  });
});

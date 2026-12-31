import { createApp, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import type { TemperatureUnitT, WidgetT } from '@desk/contracts';

type Figures = NonNullable<Extract<WidgetT, { kind: 'weather' }>['figures']>;

const FIGURES: Figures = {
  place: 'Manchester',
  temperatureC: 20,
  condition: 'Partly cloudy',
  icon: 'partly-cloudy',
  todayMaxC: 22,
  todayMinC: 10,
  outlook: [
    { date: '2026-10-04', maxC: 18, minC: 8, icon: 'rain', condition: 'Rain' },
    { date: '2026-10-05', maxC: 0, minC: -5, icon: 'snow', condition: 'Snow' },
    { date: '2026-10-06', maxC: 25, minC: 15, icon: 'sun', condition: 'Clear' },
  ],
  observedAt: '2026-10-03T11:40:00Z',
  attribution: 'Weather data by Open-Meteo.com',
};

async function mount(unit: TemperatureUnitT, figures: Partial<Figures> = {}) {
  const { default: WeatherWidget } = await import('./WeatherWidget.vue');
  const el = document.createElement('div');
  createApp(WeatherWidget, { figures: { ...FIGURES, ...figures }, unit }).mount(el);
  await nextTick();
  return el;
}
const rows = (el: Element) => [...el.querySelectorAll('.desk-weather-outlook > li')];
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
const labels = (el: Element) =>
  [...el.querySelectorAll('svg')].map((s) => [
    s.getAttribute('role'),
    s.getAttribute('aria-label'),
  ]);
const style = (el: Element, selector: string) => el.querySelector<HTMLElement>(selector)!.style;
const markAt = (el: Element) => parseFloat(style(el, '.desk-range-bar-knob').left);

describe('WeatherWidget', () => {
  it('today leads the days', async () => {
    const el = await mount('C');
    expect(rows(el)).toHaveLength(4);
    expect(text(rows(el)[0]!)).toBe('Today low 10° high 22°');
    expect(el.querySelectorAll('[data-testid="outlook-day"]')).toHaveLength(3);
    expect(rows(el)[0]!.hasAttribute('data-testid')).toBe(false);
    expect(el.querySelector('.desk-weather-outlook')?.getAttribute('data-layout')).toBe('row');
  });

  it('sets the words in the UI face and only the figures in mono', async () => {
    const el = await mount('C');
    const figures = [...rows(el)[0]!.querySelectorAll('.desk-weather-num')];
    expect(figures.map((n) => n.textContent)).toEqual(['10°', '22°']);
  });

  it('shows temperature, condition and icons; place, as-of and credit live in the frame and strip', async () => {
    const el = await mount('C');
    expect(text(el)).toContain('20°C');
    expect(text(el)).toContain('Partly cloudy');
    expect(text(el)).not.toContain('Manchester');
    expect(text(el)).not.toMatch(/as of/i);
    expect(text(el)).not.toContain('Weather data by Open-Meteo.com');
    expect(labels(el)).toEqual(
      ['Partly cloudy', 'Partly cloudy', 'Rain', 'Snow', 'Clear'].map((l) => ['img', l]),
    );
    expect(el.querySelector('[data-testid="outlook-day"] svg[data-icon="rain"]')).not.toBeNull();
  });

  it('draws every bar on one scale', async () => {
    const el = await mount('C'); // -5 to 25
    expect(parseFloat(style(rows(el)[0]!, '.desk-range-bar-fill').left)).toBeCloseTo(50, 2);
    expect(parseFloat(style(rows(el)[0]!, '.desk-range-bar-fill').right)).toBeCloseTo(10, 2);
    expect(parseFloat(style(rows(el)[2]!, '.desk-range-bar-fill').left)).toBeCloseTo(0, 2);
  });

  it('the marker stands at the temperature now, on the first bar only', async () => {
    const el = await mount('C');
    expect(markAt(el)).toBeCloseTo(83.33, 2);
    expect(el.querySelectorAll('.desk-range-bar-knob')).toHaveLength(1);
    expect(rows(el)[0]!.querySelector('.desk-range-bar-knob')).not.toBeNull();
  });

  it('the temperature now above the high stays on the bar', async () => {
    expect(markAt(await mount('C', { temperatureC: 27 }))).toBe(100);
  });

  it('a flat day at the lowest value still has a stretch', async () => {
    const outlook = [{ ...FIGURES.outlook[1]!, maxC: -5, minC: -5 }];
    const el = await mount('C', { outlook });
    expect(rows(el)[1]!.querySelector('.desk-range-bar-fill')).not.toBeNull();
  });

  it('one flat reading', async () => {
    const el = await mount('C', {
      temperatureC: 10,
      todayMaxC: 10,
      todayMinC: 10,
      outlook: [],
    });
    expect(el.querySelector('.desk-range-bar-fill')).not.toBeNull();
    expect(el.innerHTML).not.toContain('NaN');
    expect(markAt(el)).toBe(0);
  });

  it('converts to Fahrenheit client-side, rounding only for display', async () => {
    const el = await mount('F');
    expect(text(el)).toContain('68°F'); // 20 C
    expect(text(el)).toContain('72°'); // 22 C = 71.6
    expect(text(el)).toContain('50°');
    expect(text(el)).toContain('32°'); // 0 C
    expect(text(el)).toContain('23°'); // -5 C
    expect(text(el)).not.toContain('20°C');
    expect(markAt(el)).toBeCloseTo(83.33, 2); // positions stay in Celsius
  });

  it('draws an icon it does not know as a cloud', async () => {
    const drawn = async (icon: string) =>
      (await mount('C', { icon })).querySelector('svg')!.innerHTML.replace(/ data-v-\w+=""/g, '');
    expect(await drawn('tornado')).toBe(await drawn('cloud'));
    expect(await drawn('sun')).not.toBe(await drawn('cloud'));
  });
});

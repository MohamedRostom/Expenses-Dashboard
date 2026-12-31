import { createApp, h, nextTick, type Component } from 'vue';
import { describe, expect, it } from 'vitest';
import RangeBar from './RangeBar.vue';
import ScaleDial from './ScaleDial.vue';

async function mount(component: Component, props: Record<string, unknown>, slot?: string) {
  const el = document.createElement('div');
  createApp({ render: () => h(component, props, slot ? { default: () => slot } : {}) }).mount(el);
  await nextTick();
  return el;
}
const find = (el: Element, selector: string) => el.querySelector<HTMLElement>(selector);

const SEGMENTS = [
  { to: 0.5, color: 'var(--scale-1)' },
  { to: 1, color: 'var(--scale-2)' },
];
const dial = (at: number | null, segments = SEGMENTS) => mount(ScaleDial, { segments, at });
const bar = (props: Record<string, unknown>) =>
  mount(RangeBar, { color: 'var(--weather-sun)', ...props });

describe('ScaleDial', () => {
  it.each([
    [0, 'rotate(0deg)'],
    [0.5, 'rotate(90deg)'],
    [1, 'rotate(180deg)'],
  ])('turns the marker by the value %d', async (at, transform) => {
    const el = await dial(at);
    expect(find(el, '[data-testid="dial-marker"]')!.style.transform).toBe(transform);
  });

  it('draws no marker without a value', async () => {
    const el = await dial(null);
    expect(find(el, '[data-testid="dial-marker"]')).toBeNull();
    expect(el.querySelectorAll('path')).toHaveLength(2);
  });

  it('skips a segment with no length', async () => {
    const el = await dial(0.5, [
      { to: 0, color: 'var(--scale-1)' },
      { to: 1, color: 'var(--scale-2)' },
    ]);
    expect(el.querySelectorAll('path')).toHaveLength(1);
  });

  it('hides the drawing and keeps the words', async () => {
    const el = await mount(
      ScaleDial,
      { segments: SEGMENTS, at: 0.5, 'data-testid': 'uv-dial' },
      '6 High UV',
    );
    expect(find(el, 'svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(find(el, 'svg')!.textContent).not.toContain('High UV');
    expect(find(el, '[data-testid="uv-dial"]')!.textContent).toContain('6 High UV');
  });
});

describe('RangeBar', () => {
  it('places the stretch and the mark', async () => {
    const el = await bar({ from: 0.25, to: 0.75, at: 0.5 });
    const stretch = find(el, '.desk-range-bar-fill')!;
    expect(stretch.style.left).toBe('25%');
    expect(stretch.style.right).toBe('25%');
    expect(find(el, '.desk-range-bar-knob')!.style.left).toBe('50%');
    expect(el.firstElementChild!.getAttribute('aria-hidden')).toBe('true');
  });

  it('draws a tick when asked, and a mark at the very start', async () => {
    const el = await bar({ from: 0, to: 0.5, at: 0, mark: 'tick' });
    expect(find(el, '.desk-range-bar-tick')!.style.left).toBe('0%');
    expect(find(el, '.desk-range-bar-knob')).toBeNull();
  });

  it('draws nothing filled at zero', async () => {
    const el = await bar({ from: 0, to: 0 });
    expect(find(el, '.desk-range-bar-fill')).toBeNull();
    expect(find(el, '.desk-range-bar-knob, .desk-range-bar-tick')).toBeNull();
  });

  it('still draws a stretch of no length inside the track', async () => {
    const el = await bar({ from: 1, to: 1 });
    expect(find(el, '.desk-range-bar-fill')!.style.left).toBe('100%');
  });
});

describe('WeatherIcon', () => {
  it('draws the sun with eight rays', async () => {
    const { default: WeatherIcon } = await import('./WeatherIcon.vue');
    const el = document.createElement('div');
    createApp(WeatherIcon, { icon: 'sun', label: 'Clear', size: 24 }).mount(el);
    const ray = el.querySelector('.desk-weather-ray')!.getAttribute('d')!;
    expect(ray.match(/M/g)).toHaveLength(8);
  });
  it("keeps the partly cloudy sun's right ray and its round cap inside the box", async () => {
    const { default: WeatherIcon } = await import('./WeatherIcon.vue');
    const el = document.createElement('div');
    createApp(WeatherIcon, { icon: 'partly-cloudy', label: 'Partly cloudy', size: 24 }).mount(el);
    const d = el.querySelector('.desk-weather-ray')!.getAttribute('d')!;
    const [, x, length] = /M([\d.]+) 7\.5h([\d.]+)/.exec(d)!;
    expect(Number(x) + Number(length) + 1).toBeLessThanOrEqual(24); // the cap is half the stroke of 2
  });
});

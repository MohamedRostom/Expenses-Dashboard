import { describe, expect, it } from 'vitest';
import { uvBand } from './derive.js';
import {
  AQI_STOPS,
  UV_STOPS,
  aqiAdvice,
  aqiPosition,
  uvAdvice,
  uvPosition,
} from './health-scale.js';

describe('health scales', () => {
  it.each([
    [0, 'Low'],
    [2.4, 'Low'],
    [2.5, 'Moderate'],
    [5.4, 'Moderate'],
    [5.5, 'High'],
    [7.5, 'Very high'],
    [10.5, 'Extreme'],
    [14, 'Extreme'],
  ])('UV %d: the marker stands in the segment its word names', (index, band) => {
    const words = ['Low', 'Moderate', 'High', 'Very high', 'Extreme'];
    const at = uvPosition(index);
    const segment = Math.min(UV_STOPS.filter((s) => s <= at).length, 4);
    expect(uvBand(index)).toBe(band);
    expect(words[segment]).toBe(band);
  });

  it('clamps both scales', () => {
    expect([uvPosition(-1), uvPosition(13), aqiPosition(-3), aqiPosition(134)]).toEqual([
      0, 1, 0, 1,
    ]);
    expect(aqiPosition(60)).toBe(0.5);
    expect(AQI_STOPS).toEqual([20, 40, 60, 80, 100, 120].map((n) => n / 120));
  });

  it('gives the advice of each band', () => {
    expect(uvAdvice(2)).toBe('No sun protection needed.');
    expect(uvAdvice(3)).toBe('Seek shade at midday. Wear a hat, shirt and sun cream.');
    expect(uvAdvice(7)).toBe(uvAdvice(3));
    expect(uvAdvice(8)).toBe('Avoid the midday sun. Shade, shirt, hat and sun cream are a must.');
    expect(uvAdvice(11)).toBe(uvAdvice(8));
    expect([20, 40, 60, 80, 100, 101].map(aqiAdvice)).toEqual([
      'Enjoy your usual outdoor activities.',
      'Enjoy your usual outdoor activities.',
      "Fine for most. If you're sensitive and have symptoms, ease off.",
      'Ease off hard exercise outdoors if you have symptoms.',
      'Ease off if you have symptoms. Sensitive people: do less outdoors.',
      'Do less outdoors. Sensitive people: avoid activity outdoors.',
    ]);
  });
});

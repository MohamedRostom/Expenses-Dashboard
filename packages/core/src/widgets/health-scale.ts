// Where a UV or air quality figure sits on its dial, and what its band asks of the reader.
import { aqiBand, uvBand, type AqiBand, type UvBand } from './derive.js';

/** Where each band ends, as a share of the dial. uvBand and aqiBand round first: the UV stops are
 *  where its words change, but AQI words change at 20.5, 40.5 and so on, while the drawn stops stand
 *  at 20, 40 and so on. */
export const UV_STOPS: readonly number[] = [2.5, 5.5, 7.5, 10.5, 12].map((n) => n / 12);
export const AQI_STOPS: readonly number[] = [20, 40, 60, 80, 100, 120].map((n) => n / 120);

const clamp = (n: number) => Math.min(Math.max(n, 0), 1);

export const uvPosition = (index: number): number => clamp(index / 12);
export const aqiPosition = (index: number): number => clamp(index / 120);

const SHADE = 'Seek shade at midday. Wear a hat, shirt and sun cream.';
const AVOID = 'Avoid the midday sun. Shade, shirt, hat and sun cream are a must.';
const UV_ADVICE: Record<UvBand, string> = {
  Low: 'No sun protection needed.',
  Moderate: SHADE,
  High: SHADE,
  'Very high': AVOID,
  Extreme: AVOID,
};

const ENJOY = 'Enjoy your usual outdoor activities.';
const AQI_ADVICE: Record<AqiBand, string> = {
  Good: ENJOY,
  Fair: ENJOY,
  Moderate: "Fine for most. If you're sensitive and have symptoms, ease off.",
  Poor: 'Ease off hard exercise outdoors if you have symptoms.',
  'Very poor': 'Ease off if you have symptoms. Sensitive people: do less outdoors.',
  'Extremely poor': 'Do less outdoors. Sensitive people: avoid activity outdoors.',
};

export const uvAdvice = (index: number): string => UV_ADVICE[uvBand(index)];
export const aqiAdvice = (index: number): string => AQI_ADVICE[aqiBand(index)];

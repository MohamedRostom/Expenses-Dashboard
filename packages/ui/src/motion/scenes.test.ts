import { describe, expect, it } from 'vitest';
import {
  SCENE_IDS,
  SCENE_STOPS,
  contours,
  drizzle,
  dunes,
  lights,
  skyAt,
  waves,
} from './scenes.js';
import { MOTION_PRESET_IDS } from '../../../contracts/src/motion.js';

const colours = (h: number) => [...Object.values(skyAt(h).light), ...Object.values(skyAt(h).dark)];

describe('scenes', () => {
  it('names the six new background presets', () => {
    expect([...SCENE_IDS]).toEqual(MOTION_PRESET_IDS.slice(MOTION_PRESET_IDS.indexOf('daylight')));
    for (const id of SCENE_IDS)
      if (id !== 'daylight') expect(SCENE_STOPS[id].length).toBeGreaterThan(0);
  });

  it('draws the same picture twice', () => {
    for (const draw of [dunes, waves, contours, drizzle, lights]) expect(draw()).toEqual(draw());
  });

  it('keeps tide waves periodic over half the drawing, so the loop has no seam', () => {
    for (const w of waves()) {
      const ys = [...w.d.matchAll(/L(\d+) ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
      const at = new Map(ys.map(([x, y]) => [x, y]));
      for (let x = 0; x < 1200; x += 40) expect(at.get(x)).toBeCloseTo(at.get(x + 1200)!, 0);
    }
  });
});

describe('skyAt', () => {
  it('answers real colours at 0, 6, 12, 18 and 23.99', () => {
    for (const h of [0, 6, 12, 18, 23.99])
      for (const c of colours(h)) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    expect(skyAt(6).light.top).toBe('#a9b4d6');
    expect(skyAt(18).dark.mid).toBe('#5e2c33');
    expect(skyAt(12)).not.toEqual(skyAt(0));
  });

  it('is continuous across midnight and wraps', () => {
    expect(colours(23.99)).toEqual(colours(0));
    expect(skyAt(24)).toEqual(skyAt(0));
    expect(skyAt(-1)).toEqual(skyAt(23));
    expect(skyAt(23.99).x).toBeCloseTo(skyAt(0).x, 0);
  });

  it('puts the sun high at midday and low at dawn', () => {
    expect(skyAt(13).y).toBeLessThan(skyAt(6).y);
    expect(skyAt(7).x).toBeLessThan(skyAt(18).x);
  });
});

/** Drawings and skies for the six scene backgrounds (dashboard looks, spec 2027-01-01 "Backgrounds"),
 * ported from the approved example. Pure: the drawings are seeded, so a scene looks the same on each
 * visit, and `skyAt` answers the Daylight colours for any hour. */
import { GLASS, SHEEN, SOLID, backdropStops, mix } from '../glassyColours.js';

export const SCENE_IDS = [
  'daylight',
  'dunes',
  'tide',
  'city-lights',
  'contours',
  'drizzle',
] as const;
export type SceneId = (typeof SCENE_IDS)[number];

/** The ground stops (`--ground-s1`…`--ground-s5`, strength s1 > s2 > s3 > s5 > s4) each scene paints:
 * its shapes first, back to front, then its backdrop (BackgroundScene.vue; Dunes also fades to
 * --ground-base). Daylight has its own skies, and the hairlines of Contours and Drizzle their own
 * --scene-line. The contrast test reads this too. */
export const SCENE_STOPS = {
  daylight: [],
  dunes: [4, 3, 2, 1, 4],
  tide: [3, 2, 1, 4],
  'city-lights': [1, 4],
  contours: [4],
  drizzle: [3, 4],
} as const satisfies Record<SceneId, readonly number[]>;

const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** Four hill lines of Dunes, in a 1200 x 800 box, overhanging both sides so the sway shows no edge. */
export function dunes() {
  return (
    [
      [330, 46, 1],
      [440, 54, 3],
      [560, 50, 5],
      [680, 40, 2],
    ] as const
  ).map(([y, a, p], i) => {
    let d = 'M-60 800';
    for (let x = -60; x <= 1400; x += 20)
      d += `L${x} ${(y + a * Math.sin(x / 230 + p) + a * 0.5 * Math.sin(x / 97 + p * 2)).toFixed(1)}`;
    return { d: `${d}L1400 800Z`, stop: SCENE_STOPS.dunes[i]! };
  });
}

/** Three water bands of Tide, in a 2400 x 400 box drawn twice as wide as the screen. Each has an even
 * number of waves, so moving it half its width loops without a seam. */
export function waves() {
  return (
    [
      [120, 46, 2],
      [90, 40, 4],
      [80, 34, 6],
    ] as const
  ).map(([y, a, n], i) => {
    let d = 'M0 400';
    for (let x = 0; x <= 2400; x += 40)
      d += `L${x} ${(y + a * Math.sin((x / 2400) * Math.PI * 2 * n + i * 2)).toFixed(1)}`;
    return { d: `${d}L2400 400Z`, stop: SCENE_STOPS.tide[i]! };
  });
}

/** Closed contour lines round three peaks, in a 1200 x 800 box; every fourth line is the heavy one. */
export function contours() {
  const out: { d: string; width: number }[] = [];
  for (const [cx, cy, p, n] of [
    [260, 250, 1, 9],
    [900, 560, 3, 11],
    [1040, 90, 5, 6],
  ] as const)
    for (let i = 1; i <= n; i++) {
      const phase = p + i * 0.09;
      let d = '';
      for (let k = 0; k <= 60; k++) {
        const t = (k / 60) * 6.2832;
        const q =
          i * 38 * (1 + 0.16 * Math.sin(3 * t + phase) + 0.09 * Math.sin(5 * t - phase * 2));
        d += `${k ? 'L' : 'M'}${(cx + q * 1.25 * Math.cos(t)).toFixed(1)} ${(cy + q * Math.sin(t)).toFixed(1)}`;
      }
      out.push({ d: `${d}Z`, width: i % 4 === 0 ? 2.6 : 1.4 });
    }
  return out;
}

/** Two sheets of rain in a 1200 x 800 box; each drop is repeated 400 lower so the fall loops. */
export function drizzle() {
  const rnd = seeded(5);
  return (
    [
      [46, 1.6],
      [26, 2.6],
    ] as const
  ).map(([count, width]) => {
    let d = '';
    for (let i = 0; i < count; i++) {
      const x = Math.round(rnd() * 1200);
      const y = rnd() * 340;
      const length = Math.round(20 + rnd() * 34);
      for (const k of [0, 400]) d += `M${x} ${Math.round(y + k)}v${length}`;
    }
    return { d, width };
  });
}

/** The 24 out-of-focus lights of City lights. Sizes are in `cqmax`, places in percent. */
export function lights() {
  const rnd = seeded(11);
  return Array.from({ length: 24 }, (_, i) => {
    const size = 5 + rnd() * 13;
    return {
      colour: [
        `var(--ground-s${SCENE_STOPS['city-lights'][0]})`,
        'var(--motion-bokeh-blue)',
        'var(--motion-bokeh-amber)',
      ][i % 3]!,
      left: (rnd() * 104 - 6).toFixed(1),
      top: (rnd() * 104 - 8).toFixed(1),
      size: size.toFixed(1),
      opacity: (0.45 + rnd() * 0.5).toFixed(2),
      duration: Math.round(20 + rnd() * 22),
      delay: Math.round(rnd() * 20),
    };
  });
}

/** Sky keyframes by local hour: light top, middle, low and sun, then the same four for dark. The dark
 * suns are dimmer than in the example, so text drawn over one still reaches 4.5:1. */
const SKIES = [
  [0, '#8b93b8', '#b3b5cf', '#d8d3de', '#ffffff', '#05070f', '#0c1226', '#1a1f3a', '#5c6072'],
  [6, '#a9b4d6', '#f0c6b4', '#ffe2c4', '#fff0d6', '#121a33', '#4a2c38', '#6e4228', '#6b583e'],
  [9, '#a8d1f2', '#d6eaf7', '#fff4e0', '#fffbe8', '#12324d', '#24506b', '#3d5a62', '#636047'],
  [14, '#8fc6f2', '#c8e5f9', '#eef7fb', '#fffdf0', '#0f3a5c', '#1f5578', '#37667a', '#626248'],
  [18, '#9fa7d4', '#f5b99a', '#ffd9a3', '#fff0cf', '#1a1a3a', '#5e2c33', '#7a4a20', '#6b512d'],
  [21, '#8a90b8', '#b5aecb', '#dcc9d4', '#ffffff', '#080b18', '#151a35', '#2b2440', '#5c6072'],
  [24, '#8b93b8', '#b3b5cf', '#d8d3de', '#ffffff', '#05070f', '#0c1226', '#1a1f3a', '#5c6072'],
] as const;

/** The Daylight sky at a local time in hours: colours for both themes and where the sun (or, from 20:00
 * to 06:00, the moon) sits, in percent across and down. */
export function skyAt(hours: number) {
  const h = ((hours % 24) + 24) % 24;
  const i = SKIES.findIndex((k) => k[0] > h);
  const [a, b] = [SKIES[i - 1]!, SKIES[i]!];
  const f = (h - a[0]) / (b[0] - a[0]);
  const at = (n: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8) => mix(a[n], b[n], f);
  const day = h >= 6 && h <= 20;
  const u = day ? (h - 6) / 14 : ((h + 4) % 24) / 10;
  return {
    light: { top: at(1), mid: at(2), low: at(3), sun: at(4) },
    dark: { top: at(5), mid: at(6), low: at(7), sun: at(8) },
    x: 8 + 84 * u,
    y: 74 - 62 * Math.sin(Math.PI * u),
  };
}

/** City lights' two fixed companions of the tint, equal to --motion-bokeh-blue/-amber in tokens.css. */
const BOKEH = { light: ['#b9cdf5', '#f7d39b'], dark: ['#22386e', '#6b4a18'] } as const;

/** The surfaces an accent bar can sit on under a scene with fixed colours, for `safeAccent`'s `surfaces`:
 * each paint under normal glass, with and without the sheen, and the opaque panel. Undefined for the
 * tinted scenes, whose ground stops safeAccent already knows. City lights also paints stops, so those
 * are included for the worst tints (black in light, white in dark). */
export function scenePaints(id: SceneId, dark: boolean): string[] | undefined {
  if (id !== 'daylight' && id !== 'city-lights') return undefined;
  const theme = dark ? 'dark' : 'light';
  const stops = backdropStops(dark ? '#ffffff' : '#000000', dark);
  const paints =
    id === 'daylight'
      ? // The keyframes are the extremes of every colour between them.
        SKIES.flatMap((k) => (dark ? k.slice(5) : k.slice(1, 5)) as string[])
      : [...BOKEH[theme], ...SCENE_STOPS[id].map((n) => stops[n - 1]!)];
  const surfaces = [...new Set(paints)].flatMap((p) => {
    const glass = mix(p, GLASS[theme].rgb, GLASS[theme].alpha);
    return [glass, mix(glass, '#ffffff', SHEEN[theme])];
  });
  return [...surfaces, SOLID[theme]];
}

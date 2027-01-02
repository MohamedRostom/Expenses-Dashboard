import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compositeOver, contrastRatio } from './contrast.js';
import {
  GLASS,
  GROUND_CAP,
  GROUND_READS,
  GROUND_TEXT,
  GROUND_TINT,
  SHEEN,
  SOLID,
  backdropStops,
  glassOver,
  groundMutedMix,
  mix,
  safeAccent,
} from './glassyColours.js';
import { SCENE_IDS, SCENE_STOPS, scenePaints, skyAt } from './motion/scenes.js';

const css = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf-8');

function num(blockStart: string, name: string): number {
  const open = css.indexOf('{', css.indexOf(blockStart));
  const m = css.slice(open, css.indexOf('}', open)).match(new RegExp(`${name}:\\s*([0-9.]+);`));
  if (!m) throw new Error(`token ${name} not found in ${blockStart}`);
  return Number(m[1]);
}

function token(blockStart: string, name: string): string {
  const open = css.indexOf('{', css.indexOf(blockStart));
  const block = css.slice(open, css.indexOf('}', open));
  const m = block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!m) throw new Error(`token ${name} not found in ${blockStart}`);
  return m[1]!;
}

// Glass comes from DESIGN.md; the motion alphas are read from tokens.css so the test gates the shipped values.
// Event horizon firms its panels up (the motion is never dimmed): glass colour and alpha, normal and strong.
const horizonGlass = (block: string, name: string): [string, number] => {
  const open = css.indexOf('{', css.indexOf(block));
  const m = css
    .slice(open, css.indexOf('}', open))
    .match(new RegExp(String.raw`${name}:\s*rgb\((\d+) (\d+) (\d+) / ([0-9.]+)\)`));
  if (!m) throw new Error(`token ${name} not found in ${block}`);
  return [
    '#' + [1, 2, 3].map((i) => Number(m[i]).toString(16).padStart(2, '0')).join(''),
    Number(m[4]),
  ];
};
const alphas = (block: string) => ({
  tintA: num(block, '--motion-alpha-aurora'),
  blue: num(block, '--motion-alpha-aurora-blue'),
  amber: num(block, '--motion-alpha-aurora-amber'),
  grid: num(block, '--motion-alpha-grid'),
  particles: num(block, '--motion-alpha-particles'),
  grain: num(block, '--motion-alpha-grain'),
});
const LIGHT = "[data-theme='light'],";
const DARK = ":root[data-theme='dark'],";
const THEMES = {
  light: {
    block: LIGHT,
    glass: [GLASS.light.rgb, GLASS.light.alpha],
    blueC: '#8fb3ff',
    amberC: '#f5c27a',
    ...alphas(LIGHT),
  },
  dark: {
    block: DARK,
    glass: [GLASS.dark.rgb, GLASS.dark.alpha],
    blueC: '#344eaa',
    amberC: '#8c601e',
    ...alphas(DARK),
  },
} as const;
const SWATCHES = [
  '#7fd1a8',
  '#8fb3ff',
  '#f5c27a',
  '#c9a7ff',
  '#ff9fb2',
  '#e9edf2',
  '#ffffff',
  '#000000',
];
// Particles are 1-2px dots: under the panel's blur(20px) the panel sees their area average, not the dot
// colour (and without backdrop-filter the panel is opaque). Coverage = sum of pi*r^2/tile^2 using the
// outer gradient radii in BackgroundMotion.vue: tile A 1.8px and 1.5px on 190px, tile B 1.6px on 120px at 0.6x.
const DOT_COVERAGE =
  (Math.PI * (1.8 ** 2 + 1.5 ** 2)) / 190 ** 2 + (0.6 * Math.PI * 1.6 ** 2) / 120 ** 2;
const TEXT = ['--color-fg', '--color-fg-muted', '--color-warn', '--color-critical'];
/** A surface with the sheen at its brightest on it; the sheen stops at 45%, so both ends count. */
const sheened = (surface: string, theme: keyof typeof SHEEN) =>
  compositeOver('#ffffff', SHEEN[theme], surface);
/** Normal glass past the sheen. */
const bareGlass = (stop: string, dark: boolean) => {
  const g = dark ? GLASS.dark : GLASS.light;
  return mix(stop, g.rgb, g.alpha);
};

describe('compositeOver', () => {
  it('blends and clamps', () => {
    expect(compositeOver('#ffffff', 0.5, '#000000')).toBe('#808080');
    expect(compositeOver('#123456', 1, '#ffffff')).toBe('#123456');
    expect(compositeOver('#123456', 0, '#ffffff')).toBe('#ffffff');
  });
});

describe('Event horizon panel override', () => {
  it('always draws dark: canvas alpha 0.6 and its glass live in the dark blocks only', () => {
    expect(num(DARK, '--motion-alpha-event-horizon')).toBe(0.6);
    const open = css.indexOf('{', css.indexOf(LIGHT));
    expect(css.slice(open, css.indexOf('}', open))).not.toMatch(/--[\w-]*event-horizon/);
  });
  it('overrides the glass only under :root[data-motion=event-horizon], and never the solid mode', () => {
    const rules = [
      ...css.matchAll(
        /([^{}]+)\{[^{}]*--color-surface-glass(?:-strong)?:\s*var\(--color-surface-glass(?:-strong)?-event-horizon\)[^{}]*\}/g,
      ),
    ];
    expect(rules).toHaveLength(1);
    expect(rules[0]![1]!.trim().endsWith(":root[data-motion='event-horizon']")).toBe(true);
    expect(css).not.toMatch(/data-panels[^{]*event-horizon/);
  });
});

describe('SC-004 background layer contrast matrix', () => {
  for (const [theme, t] of Object.entries(THEMES)) {
    const dark = theme === 'dark';
    // Presets draw above the warm ground now (ADR-0008): test them over the plain background and over
    // the worst warm stop (black tint in light, white in dark).
    const worstWarm = backdropStops(dark ? '#ffffff' : '#000000', dark)[0]!;
    const plain = token(t.block, '--color-bg');
    const raised = token(t.block, '--color-surface-raised');
    const ink = token(t.block, '--color-fg');
    // Worst-case backdrop per preset: the tint (and companions) at max alpha over the ground.
    const backdrops = (tint: string, ground: string): Record<string, string> => {
      const aurora = compositeOver(
        t.amberC,
        t.amber,
        compositeOver(t.blueC, t.blue, compositeOver(tint, t.tintA, ground)),
      );
      return {
        none: ground,
        aurora,
        grid: compositeOver(theme === 'light' ? ink : tint, t.grid, ground),
        particles: compositeOver(tint, t.particles * DOT_COVERAGE, ground),
        grain: compositeOver(tint, t.grain, ground),
      };
    };
    for (const [groundName, ground] of [
      ['plain', plain],
      ['warm', worstWarm],
    ] as const) {
      for (const tint of SWATCHES) {
        for (const [preset, backdrop] of Object.entries(backdrops(tint, ground))) {
          for (const panel of ['glass', 'glass-sheen', 'opaque'] as const) {
            const glass = compositeOver(t.glass[0], t.glass[1], backdrop);
            const surface =
              panel === 'opaque'
                ? raised
                : panel === 'glass'
                  ? glass
                  : sheened(glass, theme as keyof typeof SHEEN);
            it.each(TEXT)(
              `${theme} ${groundName} ${preset} ${tint} ${panel}: %s >= 4.5:1`,
              (name) => {
                expect(contrastRatio(token(t.block, name), surface)).toBeGreaterThanOrEqual(4.5);
              },
            );
          }
        }
      }
    }
  }
});

// Event horizon (spec 007, FR-007) always draws dark over a black ground. The shader's brightest pixel is
// white (it whitens the core up to 1, 1, 1), its darkest the black shadow, each scaled by the canvas alpha.
describe('Event horizon contrast: dark palette over black', () => {
  const alpha = num(DARK, '--motion-alpha-event-horizon');
  const backdrops = { disc: compositeOver('#ffffff', alpha, '#000000'), shadow: '#000000' };
  for (const [where, backdrop] of Object.entries(backdrops))
    for (const glass of ['-', '-strong-']) {
      const [rgb, a] = horizonGlass(DARK, `--color-surface-glass${glass}event-horizon`);
      // Strong glass (sidebar and bars) has no sheen.
      const surfaces = [compositeOver(rgb, a, backdrop)];
      if (glass === '-') surfaces.push(sheened(surfaces[0]!, 'dark'));
      it.each(TEXT)(`${where} glass${glass.slice(0, -1)}: %s >= 4.5:1`, (name) => {
        for (const surface of surfaces)
          expect(contrastRatio(token(DARK, name), surface)).toBeGreaterThanOrEqual(4.5);
      });
    }
});

// ADR-0008: the warm ground is always drawn, so it is the backdrop under every panel. The real stops
// (backdropStops), the worst-case tints (black and white) and the default sienna, both themes, glass
// and solid panels, normal and strong glass.
describe('ADR-0008 warm ground contrast matrix', () => {
  for (const [theme, t] of Object.entries(THEMES)) {
    const dark = theme === 'dark';
    const raised = token(t.block, '--color-surface-raised');
    for (const tint of ['#000000', '#ffffff', GROUND_TINT]) {
      const stops = backdropStops(tint, dark);
      for (const [i, stop] of stops.entries()) {
        const panels: [string, string][] = [
          ['glass', bareGlass(stop, dark)],
          ['glass-sheen', glassOver(stop, dark)],
          ['glass-strong', glassOver(stop, dark, true)],
          ['solid', raised],
        ];
        for (const [kind, surface] of panels) {
          it.each(TEXT)(`${theme} ${tint} stop ${i} ${kind}: %s >= 4.5:1`, (name) => {
            expect(contrastRatio(token(t.block, name), surface)).toBeGreaterThanOrEqual(4.5);
          });
          it(`${theme} ${tint} stop ${i} ${kind}: an accent bar via safeAccent >= 3:1`, () => {
            for (const picked of ['#0e3d2a', '#2c7452', '#ffff00', '#ff0000', '#808080']) {
              expect(contrastRatio(safeAccent(picked, dark, tint), surface)).toBeGreaterThanOrEqual(
                3,
              );
            }
          });
        }
        it(`${theme} ${tint} stop ${i}: body text on the bare ground >= 4.5:1`, () => {
          expect(contrastRatio(token(t.block, '--color-fg'), stop)).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
  it('keeps the tint caps, glass numbers and solid fallback in step with tokens.css', () => {
    expect(num(LIGHT, '--ground-cap')).toBe(GROUND_CAP.light * 100);
    expect(num(DARK, '--ground-cap')).toBe(GROUND_CAP.dark * 100);
    const glass = (block: string, name: string) =>
      css
        .slice(css.indexOf('{', css.indexOf(block)))
        .match(new RegExp(String.raw`${name}:\s*rgb\((\d+) (\d+) (\d+) / ([0-9.]+)\)`))!;
    for (const [block, g] of [
      [LIGHT, GLASS.light],
      [DARK, GLASS.dark],
    ] as const) {
      const hex = (m: RegExpMatchArray) =>
        '#' + [1, 2, 3].map((i) => Number(m[i]).toString(16).padStart(2, '0')).join('');
      expect(hex(glass(block, '--color-surface-glass'))).toBe(g.rgb);
      expect(Number(glass(block, '--color-surface-glass')[4])).toBe(g.alpha);
      expect(Number(glass(block, '--color-surface-glass-strong')[4])).toBe(g.strong);
    }
    expect(token(LIGHT, '--color-surface-raised')).toBe(SOLID.light);
    expect(token(DARK, '--color-surface-raised')).toBe(SOLID.dark);
  });
});

// Converted-currency rows (spec 005): --color-row-converted is one fixed steel-blue hue at a low alpha over
// the glass. It does not follow the user's accent or ground, so only the ground stops vary here; fg and
// muted text must hold on the tint in both themes.
describe('converted row tint contrast', () => {
  const HUE = '#6f8fb3';
  const pct = (block: string) => {
    const open = css.indexOf('{', css.indexOf(block));
    const m = css
      .slice(open, css.indexOf('}', open))
      .match(
        /--color-row-converted:\s*color-mix\(in srgb, var\(--color-converted-hue\) (\d+)%, transparent\)/,
      );
    if (!m) throw new Error(`--color-row-converted not found in ${block}`);
    return Number(m[1]) / 100;
  };
  it('is defined in the bare, system-dark and explicit-dark blocks', () => {
    expect(css.match(/--color-row-converted:/g)).toHaveLength(3);
  });
  it('uses one fixed hue, defined once, never the accent', () => {
    expect(css.match(/--color-converted-hue:/g)).toHaveLength(1);
    expect(css).toContain(`--color-converted-hue: ${HUE};`);
    expect(css).not.toMatch(/--color-row-converted:[^;]*--color-accent/);
  });
  for (const [theme, t] of Object.entries(THEMES)) {
    const dark = theme === 'dark';
    for (const tint of ['#000000', '#ffffff', GROUND_TINT]) {
      for (const [i, stop] of backdropStops(tint, dark).entries()) {
        it(`${theme} ground ${tint} stop ${i}: fg and muted >= 4.5:1 on the tint`, () => {
          for (const glass of [bareGlass(stop, dark), glassOver(stop, dark)]) {
            const surface = compositeOver(HUE, pct(t.block), glass);
            for (const name of ['--color-fg', '--color-fg-muted'])
              expect(contrastRatio(token(t.block, name), surface)).toBeGreaterThanOrEqual(4.5);
          }
        });
      }
    }
  }
});

// Glass motion: the sheen's alpha is the token's.
describe('still light contrast', () => {
  it('SHEEN equals the alpha of --color-glass-sheen in both themes', () => {
    for (const [block, theme] of [
      [LIGHT, 'light'],
      [DARK, 'dark'],
    ] as const) {
      const open = css.indexOf('{', css.indexOf(block));
      const m = css
        .slice(open, css.indexOf('}', open))
        .match(/--color-glass-sheen:\s*rgb\(255 255 255 \/ ([0-9.]+)\)/);
      expect(Number(m?.[1])).toBe(SHEEN[theme]);
    }
  });
});

// The six scene backgrounds (dashboard looks): text on glass and on the bare ground over every colour a
// scene paints. Tinted scenes paint capped ground stops; City lights adds two fixed companions; Daylight
// paints its own sky and sun, sampled through the whole day.
describe('scene background contrast matrix', () => {
  const sky = (theme: 'light' | 'dark') =>
    Array.from({ length: 96 }, (_, i) => Object.values(skyAt(i / 4)[theme])).flat();
  for (const [theme, t] of Object.entries(THEMES)) {
    const dark = theme === 'dark';
    for (const id of SCENE_IDS) {
      for (const tint of ['#000000', '#ffffff', GROUND_TINT]) {
        const stops = backdropStops(tint, dark);
        const paints = new Set(
          id === 'daylight'
            ? sky(dark ? 'dark' : 'light')
            : SCENE_STOPS[id].map((n) => stops[n - 1]!),
        );
        if (id === 'city-lights')
          for (const c of ['blue', 'amber']) paints.add(token(t.block, `--motion-bokeh-${c}`));
        it(`${theme} ${id} ${tint}: text on glass >= 4.5:1, bars in the nudged accent >= 3:1`, () => {
          for (const paint of paints) {
            const surfaces = [
              bareGlass(paint, dark),
              glassOver(paint, dark),
              glassOver(paint, dark, true),
            ];
            for (const surface of surfaces) {
              for (const name of TEXT)
                expect(
                  contrastRatio(token(t.block, name), surface),
                  `${name} over ${paint}`,
                ).toBeGreaterThanOrEqual(4.5);
              // A picked green as safeAccent draws it. Other picks can fall short: it knows only the ground stops.
              expect(
                contrastRatio(safeAccent('#2c7452', dark, tint), surface),
                `accent over ${paint}`,
              ).toBeGreaterThanOrEqual(3);
            }
          }
        });
        it(`${theme} ${id} ${tint}: body text on the bare ground >= 4.5:1`, () => {
          for (const paint of paints)
            expect(
              contrastRatio(token(t.block, '--color-fg'), paint),
              `fg over ${paint}`,
            ).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
});

// Contours and Drizzle are hairlines, so they have their own line colour past the ground cap in dark. The
// greeting may sit straight on a line; a panel's blur averages the lines into the backdrop. The share of a
// 48px square (the blur each side) that the lines cover was measured on screenshots of the drawings, white
// on black, at 360 to 2560 wide: at most 0.32 for Contours and 0.21 for Drizzle.
describe('hairline scene contrast', () => {
  const LINE_COVERAGE = 0.33;
  for (const [theme, t] of Object.entries(THEMES)) {
    const dark = theme === 'dark';
    for (const tint of ['#000000', '#ffffff', GROUND_TINT]) {
      const line = mix(dark ? '#000000' : '#ffffff', tint, num(t.block, '--scene-line-cap') / 100);
      it(`${theme} ${tint}: body text straight on a line >= 4.5:1`, () => {
        expect(contrastRatio(token(t.block, '--color-fg'), line)).toBeGreaterThanOrEqual(4.5);
      });
      it.each(['contours', 'drizzle'] as const)(
        `${theme} ${tint} %s: text on glass over the lines >= 4.5:1`,
        (id) => {
          for (const n of SCENE_STOPS[id]) {
            const paint = mix(backdropStops(tint, dark)[n - 1]!, line, LINE_COVERAGE);
            for (const surface of [
              bareGlass(paint, dark),
              glassOver(paint, dark),
              glassOver(paint, dark, true),
            ])
              for (const name of TEXT)
                expect(contrastRatio(token(t.block, name), surface)).toBeGreaterThanOrEqual(4.5);
          }
        },
      );
    }
  }
  it('draws the dark lines stronger than the ground goes', () => {
    expect(num(DARK, '--scene-line-cap')).toBeGreaterThan(GROUND_CAP.dark * 100);
  });
});

// Daylight and City lights paint fixed colours that safeAccent's ground stops don't cover, so the app
// passes it scenePaints() instead. Checked against the paints themselves, not only against that list.
describe('accent bars over the fixed-colour scenes', () => {
  const presets = (theme: 'light' | 'dark') =>
    ['signal-green', 'concourse-blue', 'platform-teal', 'violet', 'slate', 'plum'].map((id) => {
      const m = css.match(
        new RegExp(
          String.raw`\[data-accent='${id}'\]\[data-theme='${theme}'\] \{\s*--color-accent: (#[0-9a-f]{6})`,
        ),
      );
      if (!m) throw new Error(`accent ${id} not found for ${theme}`);
      return m[1]!;
    });
  for (const theme of ['light', 'dark'] as const) {
    const dark = theme === 'dark';
    const t = THEMES[theme];
    const accents = [
      token(t.block, '--color-accent'),
      ...presets(theme),
      ...['#ffff00', '#0e3d2a', '#ffffff', '#000000'],
    ];
    for (const id of ['daylight', 'city-lights'] as const) {
      const paints =
        id === 'daylight'
          ? Array.from({ length: 1440 }, (_, i) => Object.values(skyAt(i / 60)[theme])).flat()
          : [
              token(t.block, '--motion-bokeh-blue'),
              token(t.block, '--motion-bokeh-amber'),
              ...['#000000', '#ffffff', GROUND_TINT].flatMap((tint) => {
                const stops = backdropStops(tint, dark);
                return SCENE_STOPS[id].map((n) => stops[n - 1]!);
              }),
            ];
      it(`${theme} ${id}: safeAccent with scenePaints reaches 3:1`, () => {
        const surfaces = [...new Set(paints)].flatMap((p) => [
          bareGlass(p, dark),
          glassOver(p, dark),
        ]);
        surfaces.push(token(t.block, '--color-surface-raised'));
        for (const picked of accents) {
          const drawn = safeAccent(picked, dark, GROUND_TINT, scenePaints(id, dark));
          for (const surface of surfaces)
            expect(contrastRatio(drawn, surface), `${picked} on ${surface}`).toBeGreaterThanOrEqual(
              3,
            );
        }
      });
    }
    it(`${theme}: the tinted scenes need no surfaces of their own`, () => {
      for (const id of ['dunes', 'tide', 'contours', 'drizzle'] as const)
        expect(scenePaints(id, dark)).toBeUndefined();
    });
  }
});

// Muted text can sit straight on the background (tab rail, notes, empty states). Daylight's skies and City
// lights' companions need a stronger muted; the tinted scenes paint within the warm ground's stops.
describe('muted text on the bare scene', () => {
  const override = {
    daylight: '--color-fg-muted-daylight',
    'city-lights': '--color-fg-muted-city-lights',
  };
  for (const [theme, t] of Object.entries(THEMES)) {
    const dark = theme === 'dark';
    const muted = token(t.block, '--color-fg-muted');
    const fg = token(t.block, '--color-fg');
    const sky = [
      ...new Set(
        Array.from({ length: 1440 }, (_, i) =>
          Object.values(skyAt(i / 60)[dark ? 'dark' : 'light']),
        ).flat(),
      ),
    ];
    // What each scene draws with the default tint. City lights draws ground stops beside its two bokeh
    // colours; muted text has to read on those too.
    const fixed = {
      daylight: sky,
      'city-lights': [
        token(t.block, '--motion-bokeh-blue'),
        token(t.block, '--motion-bokeh-amber'),
        ...SCENE_STOPS['city-lights'].map((n) => backdropStops(GROUND_TINT, dark)[n - 1]!),
      ],
    };
    for (const id of ['daylight', 'city-lights'] as const) {
      const value = token(t.block, override[id]);
      it(`${theme} ${id}: muted >= 4.5:1 on all it draws with the default tint, and on glass over it`, () => {
        for (const paint of fixed[id])
          for (const surface of [paint, bareGlass(paint, dark), glassOver(paint, dark)])
            expect(contrastRatio(value, surface), `on ${surface}`).toBeGreaterThanOrEqual(4.5);
      });
      it(`${theme} ${id}: the override is the smallest mix towards fg that passes`, () => {
        const passes = (c: string) => fixed[id].every((p) => contrastRatio(c, p) >= 4.5);
        let i = 0;
        while (!passes(mix(muted, fg, i / 100))) i++;
        expect(value).toBe(mix(muted, fg, i / 100));
      });
    }
    // A tint the user picks can be as extreme as black or white, where muted text already falls short on
    // today's warm ground: there the assertion is only that a scene is no worse than today.
    it.each(SCENE_IDS.filter((id) => id !== 'daylight'))(
      `${theme} %s: muted on the tinted stops is no worse than on today's warm ground`,
      (id) => {
        for (const tint of ['#000000', '#ffffff', GROUND_TINT]) {
          const stops = backdropStops(tint, dark);
          const floor = Math.min(...stops.map((s) => contrastRatio(muted, s)));
          const drawn = id === 'city-lights' ? token(t.block, override[id]) : muted;
          for (const n of SCENE_STOPS[id])
            expect(contrastRatio(drawn, stops[n - 1]!)).toBeGreaterThanOrEqual(floor);
        }
      },
    );
  }
  it('overrides muted only under those scenes, after the theme blocks so it wins', () => {
    for (const id of ['daylight', 'city-lights'] as const) {
      const rule = `:root[data-motion='${id}'] {\n  --color-fg-muted: var(${override[id]});\n}`;
      expect(css.replace(/\r/g, '')).toContain(rule);
      expect(css.indexOf(`:root[data-motion='${id}']`)).toBeGreaterThan(
        css.lastIndexOf('--color-fg-muted: #'),
      );
    }
  });
});

// Muted text straight on the ground: --color-fg-muted-ground (tokens.css by default, theme.ts for a
// picked tint).
describe('muted ground text', () => {
  const options = readFileSync(
    fileURLToPath(new URL('./designs/options.css', import.meta.url)),
    'utf-8',
  );
  const blocks = { light: [LIGHT], dark: [DARK, ":root:not([data-theme='light'])"] };
  const pct = (block: string) => {
    const open = css.indexOf('{', css.indexOf(block));
    const m = css
      .slice(open, css.indexOf('}', open))
      .match(
        /--color-fg-muted-ground:\s*color-mix\(\s*in srgb,\s*var\(--color-fg-muted\),\s*var\(--color-fg\) ([0-9.]+)%\s*\)/,
      );
    if (!m) throw new Error(`--color-fg-muted-ground not found in ${block}`);
    return Number(m[1]);
  };

  for (const theme of ['light', 'dark'] as const) {
    const dark = theme === 'dark';
    const muted = token(THEMES[theme].block, '--color-fg-muted');
    const fg = token(THEMES[theme].block, '--color-fg');
    const ratio = (percent: number, tint: string) =>
      contrastRatio(mix(muted, fg, percent / 100), backdropStops(tint, dark)[0]!);

    it(`${theme}: the numbers theme.ts mixes are tokens.css's`, () => {
      expect(GROUND_TEXT[theme]).toEqual({ muted, fg });
    });
    it(`${theme}: the static mix reads on the default tint's strongest stop`, () => {
      for (const block of blocks[theme])
        expect(ratio(pct(block), GROUND_TINT)).toBeGreaterThanOrEqual(GROUND_READS);
    });
    it.each(['#000000', '#ffffff', GROUND_TINT])(
      `${theme}: the computed mix for %s is the smallest that reads`,
      (tint) => {
        const p = groundMutedMix(tint, dark);
        expect(ratio(p, tint)).toBeGreaterThanOrEqual(GROUND_READS);
        if (p > 0) expect(ratio(p - 1, tint)).toBeLessThan(GROUND_READS);
      },
    );
  }

  it('leaves the other designs their muted text', () => {
    expect(options).toMatch(
      /:root:root\[data-design\] \{\s*--color-fg-muted-ground: var\(--color-fg-muted\);/,
    );
  });
});

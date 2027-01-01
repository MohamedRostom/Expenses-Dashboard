/** Every preset accent is CSS, so it is not nudged: each must show against a design's own panels. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ACCENT_IDS, DESIGN_IDS } from '@desk/contracts';
import { describe, expect, it } from 'vitest';
import { DESIGNS } from './registry.js';

const tokens = readFileSync(createRequire(import.meta.url).resolve('@desk/ui/tokens.css'), 'utf-8');

/** The preset's accent per theme, read from tokens.css. */
function accent(id: string, dark: boolean): string {
  const selector =
    id === 'signal-green'
      ? dark
        ? ":root:not([data-theme='light']) {"
        : ':root {'
      : dark
        ? `:root[data-theme='dark'][data-accent='${id}'],`
        : `:root[data-accent='${id}'],`;
  const block = tokens.slice(tokens.indexOf(selector));
  expect(tokens).toContain(selector);
  return /--color-accent: (#[0-9a-f]{6})/.exec(block)![1]!;
}

const light = (hex: string) =>
  [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
const ratio = (a: string, b: string) => {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

const cases = DESIGN_IDS.flatMap((design) => {
  const { surfaces, dark } = DESIGNS[design];
  if (!surfaces) return [];
  return ACCENT_IDS.flatMap((id) =>
    (dark ? (['dark'] as const) : (['light', 'dark'] as const)).flatMap((theme) =>
      surfaces[theme].map((surface) => [design, id, theme, surface] as const),
    ),
  );
});

describe('preset accents on a design’s own surfaces', () => {
  const opaque = DESIGN_IDS.filter((id) => DESIGNS[id].load && !DESIGNS[id].glass);
  it.each(opaque)('%s is built and opaque, so it names its surfaces', (design) => {
    const { surfaces, dark } = DESIGNS[design];
    expect(surfaces?.dark.length).toBeGreaterThan(0);
    if (!dark) expect(surfaces?.light.length).toBeGreaterThan(0);
  });
  it.each(cases)('%s: %s in %s shows on %s at 3:1', (_design, id, theme, surface) => {
    expect(ratio(accent(id, theme === 'dark'), surface)).toBeGreaterThanOrEqual(3);
  });
});

import { describe, expect, it } from 'vitest';
import { contrastRatio } from './contrast.js';
import {
  GLASS,
  SHEEN,
  backdropStops,
  glassOver,
  mix,
  onColour,
  safeAccent,
} from './glassyColours.js';

// Any colour a person can pick, including the awkward ones.
const ANY = [
  '#ffffff',
  '#000000',
  '#ffff00',
  '#ff0000',
  '#808080',
  '#767676',
  '#0e3d2a',
  '#7fd1a8',
];

describe('free colours stay readable (ADR-0008 mock-up)', () => {
  it.each(ANY)('text on %s is black or white at AA', (c) => {
    expect(contrastRatio(onColour(c), c)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(ANY)('accent %s is nudged until bars show at 3:1 on any panel', (c) => {
    expect(contrastRatio(safeAccent(c, false), '#ffffff')).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(safeAccent(c, true), '#000000')).toBeGreaterThanOrEqual(3);
  });

  it('leaves an accent that already shows untouched', () => {
    expect(safeAccent('#0e3d2a', false)).toBe('#0e3d2a');
  });

  it.each([
    ['light', false],
    ['dark', true],
  ] as const)('%s: normal glass carries the sheen, strong glass does not', (theme, dark) => {
    const g = GLASS[theme];
    expect(glassOver('#4d4d4d', dark)).toBe(
      mix(mix('#4d4d4d', g.rgb, g.alpha), '#ffffff', SHEEN[theme]),
    );
    expect(glassOver('#4d4d4d', dark, true)).toBe(mix('#4d4d4d', g.rgb, g.strong));
  });

  // The sheen stops at 45%, so a bar also sits on bare glass, which is the darker one in light.
  it('an accent also shows at 3:1 on bare glass, past the sheen', () => {
    const bare = mix(backdropStops('#000000', false)[0]!, GLASS.light.rgb, GLASS.light.alpha);
    for (const c of ANY)
      expect(contrastRatio(safeAccent(c, false), bare)).toBeGreaterThanOrEqual(3);
  });

  // The worst backdrop tint is black in light and white in dark: the cap bounds how far it goes.
  it('light: any backdrop tint keeps text AA on the ground and under glass', () => {
    const stop = backdropStops('#000000', false)[0]!;
    const panel = glassOver(stop, false);
    expect(contrastRatio('#14171b', stop)).toBeGreaterThanOrEqual(4.5); // greeting, on the ground
    expect(contrastRatio('#4b535b', panel)).toBeGreaterThanOrEqual(4.5); // muted
    expect(contrastRatio('#b00020', panel)).toBeGreaterThanOrEqual(4.5); // Cancel Red
  });

  it('dark: any backdrop tint keeps text AA on the ground and under glass', () => {
    const stop = backdropStops('#ffffff', true)[0]!;
    const panel = glassOver(stop, true);
    expect(contrastRatio('#f2f2ee', stop)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#a7adb3', panel)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ff6b6b', panel)).toBeGreaterThanOrEqual(4.5);
  });
});

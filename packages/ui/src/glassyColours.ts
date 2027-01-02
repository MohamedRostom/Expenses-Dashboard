/** ADR-0008 mock-up: the rules that let a person pick any colour without losing legibility.
 * Colours are `#rrggbb`, which is what `<input type="color">` gives. Contrast is held by
 * structure, as in ADR-0007: a colour is never rejected, it is bounded. */
import { contrastRatio } from './contrast.js';

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** `t` of the way from `a` to `b`. */
export const mix = (a: string, b: string, t: number) => {
  const to = rgb(b);
  return `#${rgb(a)
    .map((c, i) =>
      Math.round(c + (to[i]! - c) * t)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
};

/** Black or white, whichever reads better on `hex`; one of them always reaches 4.5:1. */
export const onColour = (hex: string) =>
  contrastRatio('#ffffff', hex) >= contrastRatio('#000000', hex) ? '#ffffff' : '#000000';

/** ADR-0008 numbers, kept in one place. tokens.css (--ground-cap, --glass tokens) and the composite
 * contrast test are asserted against these, so a change here without the CSS fails a test. */
/** How much of the picked tint the strongest ground stop may carry, per theme. */
export const GROUND_CAP = { light: 0.4, dark: 0.3 } as const;
/** Each ground stop as a fraction of the cap: strongest first, then the base ground. */
export const STOP_FACTORS = [1, 0.8, 0.55, 0.4, 0.5] as const;
/** The default tint, a burnt sienna. */
export const GROUND_TINT = '#a8501f';
/** Panel glass: colour and opacity, normal and strong (sidebar and top bar). */
export const GLASS = {
  light: { rgb: '#ffffff', alpha: 0.76, strong: 0.82 },
  dark: { rgb: '#1a1512', alpha: 0.7, strong: 0.84 },
} as const;

/** --color-fg-muted and --color-fg per theme, as tokens.css has them (contrast.test.ts). */
export const GROUND_TEXT = {
  light: { muted: '#4b535b', fg: '#14171b' },
  dark: { muted: '#a7adb3', fg: '#f2f2ee' },
} as const;

/** Over 4.5:1, because a panel's shadow darkens the ground under it: 12px below a widget, a line of
 * muted text measured about 7% less contrast than on the bare ground. */
export const GROUND_READS = 4.9;
/** The least --color-fg, in whole percent, that muted text straight on the ground needs to read on
 * the tint's strongest stop. */
export function groundMutedMix(tint: string, dark: boolean) {
  const { muted, fg } = GROUND_TEXT[dark ? 'dark' : 'light'];
  const stop = backdropStops(tint, dark)[0]!;
  let percent = 0;
  while (percent < 100 && contrastRatio(mix(muted, fg, percent / 100), stop) < GROUND_READS)
    percent++;
  return percent;
}

/** Four ground stops, strongest first, then the base ground. */
export function backdropStops(tint: string, dark: boolean) {
  const base = dark ? '#000000' : '#ffffff';
  const cap = dark ? GROUND_CAP.dark : GROUND_CAP.light;
  return STOP_FACTORS.map((f) => mix(base, tint, cap * f));
}
/** White sheen over normal glass, at its brightest (`--color-glass-sheen`). Strong glass has none. Dark
 * is 0: at 0.0025 Cancel Red over the white-tinted Aurora already drops below 4.5:1. */
export const SHEEN = { light: 0.7, dark: 0 } as const;
/** Normal or strong glass over a backdrop colour, without the sheen. */
const glassAlone = (stop: string, dark: boolean, strong = false) => {
  const g = dark ? GLASS.dark : GLASS.light;
  return mix(stop, g.rgb, strong ? g.strong : g.alpha);
};
/** What a glass panel looks like over a backdrop colour, sheen at its brightest included. */
export const glassOver = (stop: string, dark: boolean, strong = false) =>
  strong
    ? glassAlone(stop, dark, true)
    : mix(glassAlone(stop, dark), '#ffffff', dark ? SHEEN.dark : SHEEN.light);
/** The opaque panel fallback (`--color-surface-raised`), per theme. */
export const SOLID = { light: '#ffffff', dark: '#1f242a' } as const;

/** The accent as drawn: moved toward black (light) or white (dark) until a bar in it shows at 3:1 on
 * every panel there can be over the ground: each ground stop under normal glass, with and without
 * the sheen, and the solid fallback. `tint` defaults to the worst case (black in light, white in dark).
 * A design that paints its own panels passes them as `surfaces`, which replace all of those. */
export function safeAccent(
  hex: string,
  dark: boolean,
  tint = dark ? '#ffffff' : '#000000',
  surfaces?: readonly string[],
) {
  const panels = surfaces ?? [
    ...backdropStops(tint, dark).flatMap((s) => [glassAlone(s, dark), glassOver(s, dark)]),
    SOLID[dark ? 'dark' : 'light'],
  ];
  const toward = dark ? '#ffffff' : '#000000';
  const ok = (c: string) => panels.every((p) => contrastRatio(c, p) >= 3);
  let out = hex;
  for (let t = 0.1; !ok(out) && t <= 1; t += 0.1) out = mix(hex, toward, t);
  return out;
}

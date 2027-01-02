import { ACCENT_IDS, FONT_IDS, MOTION_DARK_TINT, MOTION_PRESET_IDS } from '@desk/contracts';
import {
  GROUND_TINT,
  groundMutedMix,
  onColour,
  safeAccent,
  SCENE_IDS,
  scenePaints,
} from '@desk/ui';
import { ref } from 'vue';
import { DESIGNS, effectiveDesign } from '../looks/registry.js';

/** Maps a user theme preference to the DOM attribute value per CLAUDE.md's
 * three-state convention. 'system' removes data-theme so prefers-color-scheme
 * takes over; 'light'/'dark' set it explicitly. An always-dark design overrides the preference. */
export function applyTheme(theme: string): void {
  if (typeof document === 'undefined') return;
  if (DESIGNS[effectiveDesign.value].dark) {
    document.documentElement.setAttribute('data-theme', 'dark');
  } else if (theme === 'system') {
    document.documentElement.removeAttribute('data-theme');
  } else {
    document.documentElement.setAttribute('data-theme', theme);
  }
}

/** Sets the user's accent preset on <html> (spec 004 US5, FR-019). Signal Green is the default and
 * has no CSS block, and with `appearance.accent` off no preset may show, so both remove the
 * attribute; an id outside ACCENT_IDS does too. */
export function applyAccent(accent: string | null | undefined, enabled: boolean): void {
  if (typeof document === 'undefined') return;
  const preset = (ACCENT_IDS as readonly string[]).includes(accent ?? '') ? accent : undefined;
  if (enabled && preset && preset !== 'signal-green') {
    document.documentElement.setAttribute('data-accent', preset);
  } else {
    document.documentElement.removeAttribute('data-accent');
  }
}

export interface FreeColours {
  accentCustom?: string | null | undefined;
  groundTint?: string | null | undefined;
  navColour?: string | null | undefined;
}

const HEX = /^#[0-9a-f]{6}$/i;
const hexOrNull = (v: string | null | undefined) => (v && HEX.test(v) ? v.toLowerCase() : null);

/** `motion` (by default the one on screen) if it is a sky with colours of its own that shows
 * through: glass panels only, and translucent ones (applyMotion marks the others solid). */
function fixedSky(motion = document.documentElement.getAttribute('data-motion')) {
  const solid = document.documentElement.getAttribute('data-panels') === 'solid';
  if (solid || !DESIGNS[effectiveDesign.value].glass) return undefined;
  return motion === 'daylight' || motion === 'city-lights' ? motion : undefined;
}

/** What an accent bar sits on, when safeAccent's own ground is not it: a design's panels, else a
 * fixed-colour sky. */
export function accentSurfaces(dark: boolean, motion?: string): readonly string[] | undefined {
  const own = DESIGNS[effectiveDesign.value].surfaces?.[dark ? 'dark' : 'light'];
  const sky = fixedSky(motion);
  return own ?? (sky && scenePaints(sky, dark));
}

/** The default or preset accent is being drawn nudged for the sky (the Settings note reads it). */
export const accentNudged = ref(false);

/** Free colours (ADR-0008): the accent, the ground's tint and the selected nav item, as inline
 * variables on <html>. A colour is never rejected: text on it is black or white (`onColour`) and
 * the accent is drawn nudged until a bar in it shows (`safeAccent`). A null colour removes its
 * variables, so the preset accent / default tint / default nav highlight come back. `prefs` null
 * (signed out) or the flag off removes all of them. The default and preset accents are nudged too
 * under a fixed-colour sky (flag or not) or over a picked tint, and muted text on the ground is mixed
 * for that tint (`groundMutedMix`); neither touches a design with surfaces of its own, and Event
 * horizon keeps its accent. Call again when the theme, accent, background or design changes. */
export function applyFreeColours(prefs: FreeColours | null, enabled: boolean): void {
  if (typeof document === 'undefined') return;
  const style = document.documentElement.style;
  const set = (names: string[], values: string[] | null) =>
    names.forEach((n, i) => (values ? style.setProperty(n, values[i]!) : style.removeProperty(n)));
  const on = enabled && prefs !== null;
  const tint = on ? hexOrNull(prefs.groundTint) : null;
  const accent = on ? hexOrNull(prefs.accentCustom) : null;
  const nav = on ? hexOrNull(prefs.navColour) : null;
  // Event horizon (spec 007) draws over pure black: the tint is not mixed into the ground.
  const ground = horizon() ? '#000000' : (tint ?? GROUND_TINT);
  const dark = isDark();
  const surfaces = accentSurfaces(dark);
  let drawn = accent ? safeAccent(accent, dark, ground, surfaces) : null;
  accentNudged.value = false;
  const ownSurfaces = DESIGNS[effectiveDesign.value].surfaces;
  if (!accent && !ownSurfaces && (fixedSky() || (tint && !horizon()))) {
    // The CSS colour, not one drawn here last time.
    style.removeProperty('--color-accent');
    const own = getComputedStyle(document.documentElement).getPropertyValue('--color-accent');
    const css = hexOrNull(own.trim());
    const safe = css && safeAccent(css, dark, ground, surfaces);
    if (safe !== css) {
      drawn = safe;
      accentNudged.value = true;
    }
  }
  set(['--ground-tint'], tint ? [tint] : null);
  // A mix of the tokens, not a hex, so it follows a sky that replaces --color-fg-muted.
  set(
    ['--color-fg-muted-ground'],
    tint && !ownSurfaces
      ? [
          `color-mix(in srgb, var(--color-fg-muted), var(--color-fg) ${groundMutedMix(ground, dark)}%)`,
        ]
      : null,
  );
  set(['--color-accent', '--color-accent-fg'], drawn ? [drawn, onColour(drawn)] : null);
  set(['--nav-colour', '--nav-colour-fg'], nav ? [nav, onColour(nav)] : null);
}

export interface MotionPrefs {
  motionPreset?: string;
  motionColour?: string;
  panelsTranslucent?: boolean;
  motionPaused?: boolean;
  panelOpacity?: number;
}

const DEFAULT_TINT = '#7fd1a8';

const horizon = () => document.documentElement.getAttribute('data-motion') === 'event-horizon';

/** Effective theme: Event horizon always draws dark (tokens.css), then an explicit data-theme wins,
 * otherwise the system preference (same split as applyTheme). */
function isDark(): boolean {
  if (horizon()) return true;
  const explicit = document.documentElement.getAttribute('data-theme');
  if (explicit) return explicit === 'dark';
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Backgrounds that came with the dashboard looks (spec 2027-01-01), behind `appearance.looks`. */
const LOOK_PRESETS: readonly string[] = SCENE_IDS;

/** Writes the effective background-motion state on <html> (spec 006, data-model Resolution rules).
 * `prefs` null means signed out (defaults). Flag off means still ground and translucent panels
 * whatever is saved. `hidden` is document.hidden, supplied by the caller's visibility listener. */
export function applyMotion(
  prefs: MotionPrefs | null,
  opts: { enabled: boolean; hidden: boolean; eventHorizon?: boolean; looks?: boolean },
): void {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;
  const on = opts.enabled;
  let preset = (MOTION_PRESET_IDS as readonly string[]).includes(prefs?.motionPreset ?? '')
    ? prefs!.motionPreset!
    : 'particles';
  // Spec 007: a saved event-horizon shows as still ground while its flag is off (the saved value stays).
  if (preset === 'event-horizon' && opts.eventHorizon !== true) preset = 'none';
  if (LOOK_PRESETS.includes(preset) && opts.looks !== true) preset = 'none';
  const saved = /^#[0-9a-f]{6}$/i.test(prefs?.motionColour ?? '')
    ? prefs!.motionColour!
    : DEFAULT_TINT;
  const saveData =
    (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;

  el.setAttribute('data-motion', on ? preset : 'none');
  el.style.setProperty('--motion-tint', isDark() ? MOTION_DARK_TINT : saved);
  // A design that isn't glass is solid whatever the translucency setting and its flag say.
  const solid = !DESIGNS[effectiveDesign.value].glass || (on && prefs?.panelsTranslucent === false);
  if (solid) el.setAttribute('data-panels', 'solid');
  else el.removeAttribute('data-panels');
  // Glass panel opacity (surface.css): only below 100 and only while the panels are glass.
  const opacity = prefs?.panelOpacity ?? 100;
  if (on && !solid && opacity >= 0 && opacity < 100)
    el.style.setProperty('--panel-opacity', String(opacity / 100));
  else el.style.removeProperty('--panel-opacity');
  if (on && (prefs?.motionPaused === true || opts.hidden || saveData)) {
    el.setAttribute('data-motion-paused', '');
  } else {
    el.removeAttribute('data-motion-paused');
  }
}

/** Page font on <html> (Settings › Appearance): tokens.css maps each `data-font` to one stack for
 * words and figures. System, an unknown id, signed out (null) or `appearance.accent` off removes
 * it, so the default stacks come back. */
export function applyFont(font: string | null | undefined, enabled: boolean): void {
  if (typeof document === 'undefined') return;
  const known = (FONT_IDS as readonly string[]).includes(font ?? '');
  if (enabled && known && font !== 'system') {
    document.documentElement.setAttribute('data-font', font!);
  } else {
    document.documentElement.removeAttribute('data-font');
  }
}

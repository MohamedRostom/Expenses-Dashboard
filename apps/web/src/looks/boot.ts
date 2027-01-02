/** Applies a person's look to <html>, and keeps the last one so the next start shows it at once. */
import { CORNER_IDS, DESIGN_IDS, SPACING_IDS, type DesignId } from '@desk/contracts';
import { applyTheme } from '../views/theme.js';
import { DESIGNS, showDesign } from './registry.js';

export const LOOK_KEY = 'desk-look';

export interface LookPrefs {
  design?: string | undefined;
  corners?: string | undefined;
  spacing?: string | undefined;
  theme?: string | undefined;
}

/** `value` if it is a known id other than the default (first) one. */
const chosen = <T extends string>(ids: readonly T[], value: unknown): T | undefined =>
  ids.slice(1).find((id) => id === value);

function store(value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(LOOK_KEY);
    else localStorage.setItem(LOOK_KEY, value);
  } catch {
    // private browsing / storage blocked
  }
}

function attribute(name: string, value: string | undefined): void {
  if (value) document.documentElement.setAttribute(name, value);
  else document.documentElement.removeAttribute(name);
}

function shape(look: LookPrefs | null): void {
  attribute('data-corners', chosen(CORNER_IDS, look?.corners));
  attribute('data-spacing', chosen(SPACING_IDS, look?.spacing));
}

let latest = 0;

export const LOOK_FAILED = 'Could not load this design. Check your connection and try again.';

/** `prefs` null (signed out, or a signed-out page) shows the default look; `enabled` false
 * (`appearance.looks` off, or signing out) also forgets the kept one. The last call wins, and a
 * stylesheet that fails to load leaves the design and the kept look as they were, still applies
 * corners and spacing, and answers false (unless a later call has taken over). Nothing is awaited
 * on the way to the default look, so signing out clears it at once. */
export async function applyLook(prefs: LookPrefs | null, enabled: boolean): Promise<boolean> {
  if (typeof document === 'undefined') return true;
  const call = ++latest;
  const look = enabled ? prefs : null;
  if (!enabled) store(null);
  const picked: DesignId = chosen(DESIGN_IDS, look?.design) ?? 'glassy';
  const load = DESIGNS[picked].load;
  if (load) {
    try {
      await load();
    } catch {
      if (call !== latest) return true;
      shape(look);
      return false;
    }
    if (call !== latest) return true;
  }
  showDesign(picked);
  shape(look);
  if (look) {
    const { design, corners, spacing, theme } = look;
    store(JSON.stringify({ design, corners, spacing, theme }));
  }
  return true;
}

/** Before mount (main.ts): the kept look, waiting at most a second for its stylesheet. */
export async function bootLook(): Promise<void> {
  let kept: LookPrefs | null;
  try {
    kept = JSON.parse(localStorage.getItem(LOOK_KEY) ?? 'null') as LookPrefs | null;
  } catch {
    return;
  }
  if (!kept || typeof kept !== 'object') return;
  await Promise.race([applyLook(kept, true), new Promise((done) => setTimeout(done, 1000))]);
  applyTheme(typeof kept.theme === 'string' ? kept.theme : 'system');
}

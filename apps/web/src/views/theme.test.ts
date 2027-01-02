import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MOTION_DARK_TINT } from '@desk/contracts';
import {
  contrastRatio,
  GROUND_TINT,
  groundMutedMix,
  onColour,
  safeAccent,
  scenePaints,
} from '@desk/ui';
import {
  accentNudged,
  applyAccent,
  applyFont,
  applyFreeColours,
  applyMotion,
  applyTheme,
} from './theme.js';
import { applyLook } from '../looks/boot.js';
import { DESIGNS } from '../looks/registry.js';

describe('applyTheme', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
  });

  it('removes data-theme for system', () => {
    document.documentElement.setAttribute('data-theme', 'dark');
    applyTheme('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('sets data-theme="light" for light', () => {
    applyTheme('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('sets data-theme="dark" for dark', () => {
    applyTheme('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});

describe('applyAccent', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-accent');
  });

  it('sets data-accent for a preset', () => {
    applyAccent('violet', true);
    expect(document.documentElement.getAttribute('data-accent')).toBe('violet');
  });

  it('removes data-accent for signal-green, an unknown value or undefined', () => {
    for (const accent of ['signal-green', undefined, null]) {
      document.documentElement.setAttribute('data-accent', 'plum');
      applyAccent(accent, true);
      expect(document.documentElement.hasAttribute('data-accent')).toBe(false);
    }
  });

  it('removes data-accent when the flag is off', () => {
    document.documentElement.setAttribute('data-accent', 'plum');
    applyAccent('plum', false);
    expect(document.documentElement.hasAttribute('data-accent')).toBe(false);
  });
});

describe('applyMotion', () => {
  const el = document.documentElement;
  const on = { enabled: true, hidden: false };
  const prefs = {
    motionPreset: 'aurora',
    motionColour: '#c9a7ff',
    panelsTranslucent: false,
    motionPaused: true,
  } as const;
  const tint = () => el.style.getPropertyValue('--motion-tint');

  afterEach(() => {
    el.removeAttribute('data-theme');
    el.removeAttribute('data-motion');
    el.removeAttribute('data-motion-paused');
    el.removeAttribute('data-panels');
    el.style.removeProperty('--motion-tint');
    el.style.removeProperty('--panel-opacity');
    vi.unstubAllGlobals();
  });

  it('flag off: none, translucent, not paused, whatever is saved', () => {
    applyMotion(prefs, { enabled: false, hidden: false });
    expect(el.getAttribute('data-motion')).toBe('none');
    expect(el.hasAttribute('data-panels')).toBe(false);
    expect(el.hasAttribute('data-motion-paused')).toBe(false);
  });

  it('signed out: particles, mint, translucent, not paused', () => {
    applyMotion(null, on);
    expect(el.getAttribute('data-motion')).toBe('particles');
    expect(tint()).toBe('#7fd1a8');
    expect(el.hasAttribute('data-panels')).toBe(false);
    expect(el.hasAttribute('data-motion-paused')).toBe(false);
  });

  it('signed in: uses the saved preset, colour, solid panels and pause', () => {
    applyMotion(prefs, on);
    expect(el.getAttribute('data-motion')).toBe('aurora');
    expect(tint()).toBe('#c9a7ff');
    expect(el.getAttribute('data-panels')).toBe('solid');
    expect(el.hasAttribute('data-motion-paused')).toBe(true);
  });

  it('dark theme uses the dark tint whatever the saved colour', () => {
    el.setAttribute('data-theme', 'dark');
    applyMotion(prefs, on);
    expect(tint()).toBe(MOTION_DARK_TINT);
  });

  it('event horizon draws dark: the dark tint even in the light theme (spec 007)', () => {
    el.setAttribute('data-theme', 'light');
    applyMotion({ ...prefs, motionPreset: 'event-horizon' }, { ...on, eventHorizon: true });
    expect(tint()).toBe(MOTION_DARK_TINT);
  });

  it('explicit light beats a dark system preference', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    el.setAttribute('data-theme', 'light');
    applyMotion(prefs, on);
    expect(tint()).toBe('#c9a7ff');
  });

  it('system theme follows prefers-color-scheme', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    applyMotion(prefs, on);
    expect(tint()).toBe(MOTION_DARK_TINT);
  });

  it('falls back for an unknown preset and an invalid colour', () => {
    applyMotion({ motionPreset: 'bogus', motionColour: 'red' } as never, on);
    expect(el.getAttribute('data-motion')).toBe('particles');
    expect(tint()).toBe('#7fd1a8');
  });

  it('event-horizon saved: none while its flag is off, kept when on, others unaffected', () => {
    const eh = { motionPreset: 'event-horizon' };
    applyMotion(eh, { enabled: true, hidden: false, eventHorizon: false });
    expect(el.getAttribute('data-motion')).toBe('none');
    applyMotion(eh, on);
    expect(el.getAttribute('data-motion')).toBe('none');
    applyMotion(eh, { enabled: true, hidden: false, eventHorizon: true });
    expect(el.getAttribute('data-motion')).toBe('event-horizon');
    applyMotion(prefs, { enabled: true, hidden: false, eventHorizon: false });
    expect(el.getAttribute('data-motion')).toBe('aurora');
  });

  it('panel opacity: sets --panel-opacity from 0 to 99, removes it at 100, solid, flag off or signed out', () => {
    const op = () => el.style.getPropertyValue('--panel-opacity');
    applyMotion({ panelOpacity: 40 }, on);
    expect(op()).toBe('0.4');
    applyMotion({ panelOpacity: 0 }, on);
    expect(op()).toBe('0');
    applyMotion({ panelOpacity: 100 }, on);
    expect(op()).toBe('');
    applyMotion({ panelOpacity: 40, panelsTranslucent: false }, on);
    expect(op()).toBe('');
    applyMotion({ panelOpacity: 40 }, { enabled: false, hidden: false });
    expect(op()).toBe('');
    applyMotion({ panelOpacity: 40 }, on);
    applyMotion(null, on);
    expect(op()).toBe('');
  });

  it('pauses when the page is hidden', () => {
    applyMotion({ motionPreset: 'grid' }, { enabled: true, hidden: true });
    expect(el.hasAttribute('data-motion-paused')).toBe(true);
  });

  it('pauses on saveData', () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    applyMotion({ motionPreset: 'grid' }, on);
    expect(el.hasAttribute('data-motion-paused')).toBe(true);
  });
});

describe('applyFreeColours (ADR-0008)', () => {
  const el = document.documentElement;
  const v = (k: string) => el.style.getPropertyValue(k);
  const VARS = [
    '--color-accent',
    '--color-accent-fg',
    '--ground-tint',
    '--nav-colour',
    '--nav-colour-fg',
  ];
  const picked = { accentCustom: '#e8c11a', groundTint: '#2244aa', navColour: '#ff3366' };

  afterEach(() => {
    el.removeAttribute('data-theme');
    el.removeAttribute('data-motion');
    for (const k of VARS) el.style.removeProperty(k);
    vi.unstubAllGlobals();
  });

  it('sets every variable from the picked colours', () => {
    applyFreeColours(picked, true);
    expect(v('--ground-tint')).toBe('#2244aa');
    expect(v('--nav-colour')).toBe('#ff3366');
    expect(v('--nav-colour-fg')).toBe(onColour('#ff3366'));
    const drawn = safeAccent('#e8c11a', false, '#2244aa');
    expect(v('--color-accent')).toBe(drawn);
    expect(v('--color-accent-fg')).toBe(onColour(drawn));
  });

  it('the accent text is black or white and reaches 4.5:1 on the drawn accent, for any pick', () => {
    for (const hex of ['#000000', '#ffffff', '#e8c11a', '#808080', '#0e3d2a', '#ff0000']) {
      for (const theme of ['light', 'dark']) {
        el.setAttribute('data-theme', theme);
        applyFreeColours({ accentCustom: hex, groundTint: null, navColour: null }, true);
        expect(['#000000', '#ffffff']).toContain(v('--color-accent-fg'));
        expect(contrastRatio(v('--color-accent-fg'), v('--color-accent'))).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    }
  });

  it('draws the accent against the default tint when only the accent is picked', () => {
    applyFreeColours({ accentCustom: '#ffee00', groundTint: null, navColour: null }, true);
    expect(v('--color-accent')).toBe(safeAccent('#ffee00', false, GROUND_TINT));
  });

  it('dark follows the explicit theme, then the system preference', () => {
    el.setAttribute('data-theme', 'dark');
    applyFreeColours({ ...picked, groundTint: null }, true);
    expect(v('--color-accent')).toBe(safeAccent('#e8c11a', true, GROUND_TINT));
    el.removeAttribute('data-theme');
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    applyFreeColours({ ...picked, groundTint: null }, true);
    expect(v('--color-accent')).toBe(safeAccent('#e8c11a', true, GROUND_TINT));
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    applyFreeColours({ ...picked, groundTint: null }, true);
    expect(v('--color-accent')).toBe(safeAccent('#e8c11a', false, GROUND_TINT));
  });

  it('event horizon draws the accent for dark over a black ground, even in the light theme', () => {
    el.setAttribute('data-theme', 'light');
    el.setAttribute('data-motion', 'event-horizon');
    applyFreeColours(picked, true);
    expect(v('--color-accent')).toBe(safeAccent('#e8c11a', true, '#000000'));
    expect(v('--color-accent')).not.toBe(safeAccent('#e8c11a', false, '#2244aa'));
  });

  it('removes a variable when its colour is null, independently of the others', () => {
    applyFreeColours(picked, true);
    applyFreeColours({ ...picked, accentCustom: null }, true);
    expect(v('--color-accent')).toBe('');
    expect(v('--color-accent-fg')).toBe('');
    expect(v('--ground-tint')).toBe('#2244aa');
    expect(v('--nav-colour')).toBe('#ff3366');
    applyFreeColours({ accentCustom: null, groundTint: null, navColour: null }, true);
    for (const k of VARS) expect(v(k)).toBe('');
  });

  it('removes everything when signed out (null) or the flag is off', () => {
    applyFreeColours(picked, true);
    applyFreeColours(null, true);
    for (const k of VARS) expect(v(k)).toBe('');
    applyFreeColours(picked, true);
    applyFreeColours(picked, false);
    for (const k of VARS) expect(v(k)).toBe('');
  });

  it('ignores a value that is not #rrggbb', () => {
    applyFreeColours({ accentCustom: 'red', groundTint: '#fff', navColour: undefined }, true);
    for (const k of VARS) expect(v(k)).toBe('');
  });
});

describe('applyFont (page font setting)', () => {
  afterEach(() => document.documentElement.removeAttribute('data-font'));

  it('sets data-font for a chosen font, which tokens.css maps for words and figures', () => {
    applyFont('serif', true);
    expect(document.documentElement.getAttribute('data-font')).toBe('serif');
  });
  it('removes it for system, an unknown id, signed out (null) or the flag off', () => {
    for (const [font, on] of [
      ['system', true],
      ['comic', true],
      [null, true],
      ['serif', false],
    ] as const) {
      document.documentElement.setAttribute('data-font', 'rounded');
      applyFont(font, on);
      expect(document.documentElement.hasAttribute('data-font')).toBe(false);
    }
  });
});

describe('selectable looks (spec 2027-01-01)', () => {
  const html = document.documentElement;
  const real = { ledger: DESIGNS.ledger.load, departures: DESIGNS.departures.load };
  const pick = async (design: string) => {
    DESIGNS.ledger.load = DESIGNS.departures.load = () => Promise.resolve();
    await applyLook({ design }, true);
  };
  afterEach(async () => {
    await applyLook(null, false);
    DESIGNS.ledger.load = real.ledger;
    DESIGNS.departures.load = real.departures;
    delete DESIGNS.departures.surfaces;
    for (const name of [...html.attributes].map((a) => a.name)) html.removeAttribute(name);
  });

  it('forces dark for an always-dark design, whatever the saved theme', async () => {
    await pick('departures');
    for (const theme of ['light', 'system', 'dark']) {
      applyTheme(theme);
      expect(html.getAttribute('data-theme')).toBe('dark');
    }
    await pick('glassy');
    applyTheme('system');
    expect(html.getAttribute('data-theme')).toBeNull();
  });

  it('draws an opaque design with solid panels and no opacity, motion flag on or off', async () => {
    await pick('ledger');
    for (const enabled of [true, false]) {
      applyMotion({ panelOpacity: 40 }, { enabled, hidden: false, looks: true });
      expect(html.getAttribute('data-panels')).toBe('solid');
      expect(html.style.getPropertyValue('--panel-opacity')).toBe('');
    }
    await pick('glassy');
    applyMotion({ panelOpacity: 40 }, { enabled: true, hidden: false, looks: true });
    expect(html.getAttribute('data-panels')).toBeNull();
    expect(html.style.getPropertyValue('--panel-opacity')).toBe('0.4');
  });

  it("nudges a custom accent against the design's own surfaces", async () => {
    DESIGNS.departures.surfaces = { light: ['#ffffff'], dark: ['#000000'] };
    await pick('departures');
    applyTheme('light');
    applyFreeColours({ accentCustom: '#101010' }, true);
    const drawn = html.style.getPropertyValue('--color-accent');
    expect(drawn).toBe(safeAccent('#101010', true, undefined, ['#000000']));
    expect(contrastRatio(drawn, '#000000')).toBeGreaterThanOrEqual(3);
  });

  it('shows a new background as none while the looks flag is off', () => {
    const scenes = ['daylight', 'dunes', 'tide', 'city-lights', 'contours', 'drizzle'];
    for (const motionPreset of scenes) {
      applyMotion({ motionPreset }, { enabled: true, hidden: false, looks: false });
      expect(html.getAttribute('data-motion')).toBe('none');
      applyMotion({ motionPreset }, { enabled: true, hidden: false, looks: true });
      expect(html.getAttribute('data-motion')).toBe(motionPreset);
    }
    applyMotion({ motionPreset: 'aurora' }, { enabled: true, hidden: false, looks: false });
    expect(html.getAttribute('data-motion')).toBe('aurora');
  });
});

describe('accent over a sky with its own colours (Daylight, City lights)', () => {
  const html = document.documentElement;
  const inline = () => html.style.getPropertyValue('--color-accent');
  // Too pale for a light sky, so it has to be drawn darker.
  const css = document.createElement('style');
  css.textContent = ':root { --color-accent: #7fd1a8; }';
  beforeAll(() => document.head.append(css));
  afterAll(() => css.remove());

  const scene = (motionPreset: string) =>
    applyMotion({ motionPreset }, { enabled: true, hidden: false, looks: true });

  afterEach(() => {
    applyFreeColours(null, false);
    html.removeAttribute('data-theme');
    html.removeAttribute('data-motion');
    html.removeAttribute('style');
  });

  it('draws the CSS accent darker, and gives it back when the scene goes', () => {
    applyTheme('light');
    for (const id of ['daylight', 'city-lights'] as const) {
      scene(id);
      applyFreeColours({}, false);
      const want = safeAccent('#7fd1a8', false, GROUND_TINT, scenePaints(id, false));
      expect(want).not.toBe('#7fd1a8');
      expect(inline()).toBe(want);
      // Again, from the CSS colour and not from the one just drawn.
      applyFreeColours({}, false);
      expect(inline()).toBe(want);
      expect(accentNudged.value).toBe(true);
    }
    scene('aurora');
    applyFreeColours({}, false);
    expect(inline()).toBe('');
    expect(accentNudged.value).toBe(false);
  });

  it('checks a custom accent against the sky too', () => {
    applyTheme('light');
    scene('daylight');
    applyFreeColours({ accentCustom: '#e8c11a' }, true);
    expect(inline()).toBe(
      safeAccent('#e8c11a', false, GROUND_TINT, scenePaints('daylight', false)),
    );
  });

  it("leaves the accent to a design's own surfaces", async () => {
    const real = { ...DESIGNS.ledger };
    DESIGNS.ledger.load = () => Promise.resolve();
    await applyLook({ design: 'ledger' }, true);
    scene('daylight');
    applyFreeColours({}, true);
    expect(inline()).toBe('');
    await applyLook(null, false);
    DESIGNS.ledger.load = real.load;
  });
});

describe('accent over a sky with solid panels', () => {
  const html = document.documentElement;
  afterEach(() => {
    applyFreeColours(null, false);
    for (const name of ['data-theme', 'data-motion', 'data-panels', 'style'])
      html.removeAttribute(name);
  });

  it('is not nudged for a sky the panels hide', () => {
    applyTheme('light');
    applyMotion(
      { motionPreset: 'daylight', panelsTranslucent: false },
      { enabled: true, hidden: false, looks: true },
    );
    applyFreeColours({ accentCustom: '#0084f0' }, true);
    expect(html.style.getPropertyValue('--color-accent')).toBe('#0084f0');
  });
});

describe('a picked ground tint (Glassy)', () => {
  const html = document.documentElement;
  const prop = (name: string) => html.style.getPropertyValue(name);
  const css = document.createElement('style');
  css.textContent = ':root { --color-accent: #7fd1a8; }';
  const mixOf = (n: number) => `color-mix(in srgb, var(--color-fg-muted), var(--color-fg) ${n}%)`;

  beforeAll(() => document.head.append(css));
  afterAll(() => css.remove());
  afterEach(() => {
    applyFreeColours(null, false);
    for (const name of ['data-theme', 'data-motion', 'data-panels', 'style'])
      html.removeAttribute(name);
  });

  it('nudges the CSS accent against the tint, and gives it back without one', () => {
    applyTheme('light');
    applyFreeColours({ groundTint: '#000000' }, true);
    const want = safeAccent('#7fd1a8', false, '#000000');
    expect(want).not.toBe('#7fd1a8');
    expect(prop('--color-accent')).toBe(want);
    expect(prop('--color-accent-fg')).toBe(onColour(want));
    expect(accentNudged.value).toBe(true);
    applyFreeColours({}, true);
    expect(prop('--color-accent')).toBe('');
    expect(accentNudged.value).toBe(false);
  });

  it.each(['light', 'dark'])('mixes the ground text for the tint, %s', (theme) => {
    applyTheme(theme);
    for (const tint of ['#000000', '#ffffff', GROUND_TINT]) {
      applyFreeColours({ groundTint: tint }, true);
      expect(prop('--color-fg-muted-ground')).toBe(mixOf(groundMutedMix(tint, theme === 'dark')));
    }
    applyFreeColours({}, true);
    expect(prop('--color-fg-muted-ground')).toBe('');
  });

  it('leaves the accent alone over Event horizon', () => {
    html.setAttribute('data-motion', 'event-horizon');
    applyFreeColours({ groundTint: '#ffffff' }, true);
    expect(prop('--color-accent')).toBe('');
  });

  it('sets neither under a design with its own surfaces', async () => {
    const real = { ...DESIGNS.ledger };
    DESIGNS.ledger.load = () => Promise.resolve();
    DESIGNS.ledger.surfaces = { light: ['#ffffff'], dark: ['#000000'] };
    await applyLook({ design: 'ledger' }, true);
    applyTheme('light');
    applyFreeColours({ groundTint: '#000000' }, true);
    expect(prop('--color-accent')).toBe('');
    expect(prop('--color-fg-muted-ground')).toBe('');
    await applyLook(null, false);
    Object.assign(DESIGNS.ledger, real);
    if (!('surfaces' in real)) delete DESIGNS.ledger.surfaces;
  });
});

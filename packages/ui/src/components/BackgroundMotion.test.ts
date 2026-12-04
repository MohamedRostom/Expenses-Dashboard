// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BackgroundMotion from './BackgroundMotion.vue';
import { GROUND_CAP, STOP_FACTORS } from '../glassyColours.js';

const source = readFileSync(join(process.cwd(), 'src/components/BackgroundMotion.vue'), 'utf-8');
const css = source.split('<style')[1] ?? '';
const presets = ['aurora', 'grid', 'particles', 'grain', 'event-horizon'];

describe('BackgroundMotion', () => {
  it('is an inert, hidden-from-AT layer with a test id', async () => {
    const el = document.createElement('div');
    createApp(BackgroundMotion).mount(el);
    await nextTick();
    const root = el.firstElementChild!;
    expect(root.getAttribute('aria-hidden')).toBe('true');
    expect(root.getAttribute('data-testid')).toBe('background-motion');
  });

  it('always renders a still warm ground (ADR-0008), whatever data-motion says', () => {
    const ground = css.match(/\.desk-motion__ground\s*\{[^}]*\}/)![0];
    expect(source).toContain('desk-motion__ground');
    expect(ground).not.toContain('display: none');
    expect(ground).not.toContain('animation');
    expect(css).not.toMatch(/data-motion=[^\]]*\][^{]*desk-motion__ground/);
    expect(css).toContain('@media print');
  });

  it('derives every ground stop from --ground-tint, capped by --ground-cap, with the glassyColours factors', () => {
    expect(css).toContain('var(--ground-tint)');
    expect(css).toContain('var(--ground-base)');
    const factors = [...css.matchAll(/var\(--ground-cap\) \* ([0-9.]+) \* 1%/g)].map((m) =>
      Number(m[1]),
    );
    expect(factors.sort()).toEqual([...STOP_FACTORS].sort());
    // The caps themselves live in tokens.css and are checked against glassyColours there.
    expect(GROUND_CAP.light).toBeLessThanOrEqual(0.4);
    expect(GROUND_CAP.dark).toBeLessThanOrEqual(0.3);
  });

  it('has a rule per preset keyed on the html data-motion attribute', () => {
    for (const p of presets) expect(css).toContain(`[data-motion='${p}']`);
    expect(css).not.toContain(`[data-motion='none']`);
  });

  it('draws with the alpha tokens and --motion-tint, never colour literals', () => {
    for (const t of [
      'aurora',
      'aurora-blue',
      'aurora-amber',
      'grid',
      'particles',
      'grain',
      'event-horizon',
    ])
      expect(css).toContain(`var(--motion-alpha-${t})`);
    expect(css).toContain('var(--motion-tint');
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
  });

  it('animates transform and opacity only', () => {
    const frames = [...css.matchAll(/@keyframes[^{]+\{([\s\S]*?\n {2}\})/g)].map((m) => m[1]!);
    expect(frames.length).toBeGreaterThanOrEqual(5);
    for (const f of frames)
      for (const prop of f.matchAll(/([a-z-]+)\s*:/g))
        expect(['transform', 'opacity']).toContain(prop[1]);
  });

  it('is fixed, inert, behind content and hidden in print and forced colours', () => {
    expect(css).toMatch(/position:\s*fixed/);
    expect(css).toMatch(/pointer-events:\s*none/);
    expect(css).toMatch(/z-index:\s*-1/);
    expect(css).toMatch(/@media print\s*\{[^}]*\{[^}]*display:\s*none/);
    expect(css).toMatch(/@media \(forced-colors: active\)\s*\{[^}]*\{[^}]*display:\s*none/);
  });

  it('holds still when paused, reduced-motion or reduced-data', () => {
    expect(css).toContain(':root[data-motion-paused]');
    expect(css).toMatch(/animation-play-state:\s*paused/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*animation:\s*none/);
    expect(css).toMatch(/@media \(prefers-reduced-data: reduce\)[\s\S]*animation:\s*none/);
  });

  it('exposes the still thumbnail rules for the settings radios', () => {
    for (const p of presets) expect(css).toContain(`.motion-thumb[data-preset='${p}']`);
  });

  it('ports the board geometry', () => {
    expect(css).toMatch(/inline-size:\s*58%[\s\S]*block-size:\s*72%/);
    expect(css).toContain('translate3d(18%, 12%, 0) scale(1.25)');
    expect(css).toContain('ellipse at 50% 25%, black 25%, transparent 78%');
    expect(css).toMatch(/circle at 30% 40%,[^;]*1\.2px, transparent 1\.8px/);
    expect(css).toMatch(/circle at 80% 75%,[^;]*0\.9px, transparent 1\.5px/);
    expect(css).toMatch(/circle at 60% 20%,[^;]*?1px,\s*transparent 1\.6px/);
    expect(css).toContain('calc(var(--motion-alpha-particles) * 0.6)');
  });

  it('draws grain with the board turbulence', () => {
    expect(source).toContain('baseFrequency="0.85"');
    expect(source).toContain('numOctaves="3"');
  });

  describe('event-horizon preset', () => {
    // Declaration bodies of every rule whose selector list contains `sel` exactly, joined.
    const rule = (sel: string) =>
      css
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('}')
        .filter((b) =>
          b
            .slice(0, b.indexOf('{'))
            .split(',')
            .some((x) => x.trim() === sel),
        )
        .map((b) => b.slice(b.indexOf('{')))
        .join(' ');

    afterEach(() => document.documentElement.removeAttribute('data-motion'));

    it('has a thumbnail rule with no url() and no animation', () => {
      const thumb = rule(".motion-thumb[data-preset='event-horizon']");
      expect(thumb).not.toBe('');
      expect(thumb).not.toMatch(/url\(|animation/);
    });

    it('puts the canvas and the still drawing in the inert layer, shown only for this preset', () => {
      expect(css).toMatch(/:root\[data-motion='event-horizon'\][^{]*desk-motion__horizon/);
      expect(rule('.desk-motion__horizon')).toContain('var(--motion-alpha-event-horizon)');
      expect(rule('.desk-motion__horizon-still')).toContain('var(--motion-alpha-event-horizon)');
      expect(css).toMatch(/@media \(forced-colors: active\)\s*\{[^}]*\{[^}]*display:\s*none/);
    });

    it('shows the CSS still drawing when WebGL is missing, and removes it when the preset changes', async () => {
      const html = document.documentElement;
      html.setAttribute('data-motion', 'event-horizon');
      const el = document.createElement('div');
      const app = createApp(BackgroundMotion);
      app.mount(el);
      await vi.waitFor(() =>
        expect(el.querySelector('[data-testid="event-horizon-still"]')).not.toBeNull(),
      );
      expect(el.querySelector('[data-testid="event-horizon-canvas"]')).toBeNull();
      html.setAttribute('data-motion', 'aurora');
      await vi.waitFor(() =>
        expect(el.querySelector('[data-testid="event-horizon-still"]')).toBeNull(),
      );
      expect(el.querySelector('[data-testid="event-horizon-canvas"]')).toBeNull();
      expect(el.querySelector('.desk-motion')!.getAttribute('aria-hidden')).toBe('true');
      app.unmount();
    });

    it('shows the still drawing when the renderer chunk fails to load', async () => {
      vi.doMock('../motion/eventHorizon', () => {
        throw new Error('Failed to fetch dynamically imported module');
      });
      const html = document.documentElement;
      html.setAttribute('data-motion', 'event-horizon');
      const el = document.createElement('div');
      const app = createApp(BackgroundMotion);
      app.mount(el);
      try {
        await vi.waitFor(() =>
          expect(el.querySelector('[data-testid="event-horizon-still"]')).not.toBeNull(),
        );
        expect(el.querySelector('[data-testid="event-horizon-canvas"]')).toBeNull();
      } finally {
        app.unmount();
        vi.doUnmock('../motion/eventHorizon');
      }
    });
  });
});

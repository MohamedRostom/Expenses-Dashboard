// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, h, nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BackgroundMotion from './BackgroundMotion.vue';
import BackgroundScene from './BackgroundScene.vue';
import { SCENE_IDS, skyAt } from '../motion/scenes.js';

const source = readFileSync(join(process.cwd(), 'src/components/BackgroundScene.vue'), 'utf-8');
const css = (source.split('<style')[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
const html = document.documentElement;
const apps: { unmount(): void }[] = [];

function mount(component: unknown, props: Record<string, unknown> = {}) {
  const el = document.createElement('div');
  const app = createApp({ render: () => h(component as never, props) });
  app.mount(el);
  apps.push(app);
  return el;
}
const scenes = (el: Element) =>
  [...el.querySelectorAll('[data-scene]')].map((n) => n.getAttribute('data-scene'));

afterEach(() => {
  apps.splice(0).forEach((a) => a.unmount());
  html.removeAttribute('data-motion');
  vi.useRealTimers();
});

describe('BackgroundMotion scenes', () => {
  it('has only the chosen scene in the DOM, and follows a switch between scenes', async () => {
    html.setAttribute('data-motion', 'dunes');
    const el = mount(BackgroundMotion);
    await nextTick();
    expect(scenes(el)).toEqual(['dunes']);
    for (const id of ['tide', 'contours']) {
      html.setAttribute('data-motion', id);
      await vi.waitFor(() => expect(scenes(el)).toEqual([id]));
    }
    html.setAttribute('data-motion', 'aurora');
    await vi.waitFor(() => expect(scenes(el)).toEqual([]));
  });

  it('shows the scene inside the hidden-by-default layer, with the ground stops in reach', () => {
    const motion = readFileSync(
      join(process.cwd(), 'src/components/BackgroundMotion.vue'),
      'utf-8',
    );
    expect(motion).toMatch(/\.desk-motion > \.desk-scene\s*\{[^}]*display:\s*block/);
    expect(motion).toMatch(/\.desk-motion,\s*\.desk-scene\s*\{\s*--ground-s1:/);
  });
});

describe('BackgroundScene', () => {
  it.each(SCENE_IDS)('%s draws the same picture twice', (id) => {
    const a = mount(BackgroundScene, { id, thumb: true }).innerHTML;
    expect(mount(BackgroundScene, { id, thumb: true }).innerHTML).toBe(a);
    expect(a).toContain(`data-scene="${id}"`);
  });

  it('updates the daylight sky on each minute, stops while hidden and on unmount', async () => {
    vi.useFakeTimers({ now: new Date(2027, 0, 1, 17, 59, 30) });
    const el = mount(BackgroundScene, { id: 'daylight' });
    const style = () => el.innerHTML;
    const before = style();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(style()).not.toBe(before);
    expect(style()).toContain(skyAt(18).dark.mid);

    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(vi.getTimerCount()).toBe(0);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(vi.getTimerCount()).toBe(1);
    visibility.mockRestore();
    apps.splice(0).forEach((a) => a.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });

  it('runs no timer for a thumbnail or another scene', () => {
    vi.useFakeTimers();
    mount(BackgroundScene, { id: 'daylight', thumb: true });
    mount(BackgroundScene, { id: 'tide' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('draws the hairline scenes in their own line colour from the ground tint', () => {
    const el = mount(BackgroundScene, { id: 'contours', thumb: true });
    expect(el.querySelector('path')!.getAttribute('style')).toContain('var(--scene-line)');
    expect(css).toMatch(
      /--scene-line:\s*color-mix\([^;]*var\(--ground-tint\)[^;]*--scene-line-cap/,
    );
    expect(css).toMatch(/\.desk-scene__rain\s*\{[^}]*stroke:\s*var\(--scene-line\)/);
  });

  // Event horizon zeroes the ground cap on :root, which would leave every tinted thumbnail solid black.
  it('gives a thumbnail its ground colours back while Event horizon is selected', () => {
    const tokens = readFileSync(join(process.cwd(), 'src/tokens.css'), 'utf-8');
    const dark = tokens.slice(tokens.indexOf(":root[data-theme='dark'],"));
    const block = dark.slice(0, dark.indexOf('}'));
    const cap = block.match(/--ground-cap: (\d+);/)![1];
    expect(css).toMatch(
      new RegExp(
        String.raw`:root\[data-motion='event-horizon'\] \.desk-scene--thumb\s*\{\s*--ground-cap: ${cap};\s*\}`,
      ),
    );
    // The base and the line cap are already the dark palette's: Event horizon shares that block.
    expect(block).toMatch(/--ground-base: #000000;[\s\S]*--scene-line-cap:/);
  });

  it('animates transform and opacity only', () => {
    const frames = [...css.matchAll(/@keyframes[^{]+\{([\s\S]*?\n\})/g)].map((m) => m[1]!);
    expect(frames).toHaveLength(5);
    for (const f of frames)
      for (const prop of f.matchAll(/([a-z-]+)\s*:/g))
        expect(['transform', 'opacity']).toContain(prop[1]);
  });

  it('animates only the live drawing, below the specificity of the pause rule', () => {
    const animated = [...css.matchAll(/([^{}]+)\{[^{}]*\banimation(?:-[a-z]+)?\s*:[^{}]*\}/g)].map(
      (m) => m[1]!.trim(),
    );
    expect(animated.length).toBeGreaterThanOrEqual(5);
    for (const selector of animated) {
      expect(selector).toContain(':where(.desk-scene--live)');
      // `:root[data-motion-paused] .desk-motion *` is (0,3,0) and must keep winning.
      const counted = selector.replace(/:where\([^)]*\)/g, '').match(/\.[\w-]+|:nth-[\w-]+/g)!;
      expect(counted.length).toBeLessThan(3);
    }
  });
});

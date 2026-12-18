// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import PriceLine from './PriceLine.vue';
import story from './PriceLine.story.js';

async function mount(props: { points: number[]; label?: string; height?: string }) {
  const el = document.createElement('div');
  createApp({ render: () => h(PriceLine, { label: 'Price', ...props }) }).mount(el);
  await nextTick();
  return el;
}
const d = (el: HTMLElement) => el.querySelector('path')?.getAttribute('d') ?? '';

describe('PriceLine', () => {
  it('scales min to max: largest at y=0, smallest at the bottom', async () => {
    const el = await mount({ points: [10, 30, 20] });
    expect(d(el)).toBe('M0.00,24.00 L50.00,0.00 L100.00,12.00');
  });

  it('draws a flat series at the vertical middle', async () => {
    expect(d(await mount({ points: [5, 5, 5] }))).toBe('M0.00,12.00 L50.00,12.00 L100.00,12.00');
  });

  it('draws no line for one close or none', async () => {
    expect(d(await mount({ points: [5] }))).toBe('');
    expect(d(await mount({ points: [] }))).toBe('');
  });

  it('is an image labelled from the prop', async () => {
    const svg = (await mount({ points: [1, 2], label: 'VOD last month' })).querySelector('svg')!;
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('VOD last month');
  });

  it('story: every variant is drawn as a line in some catalogue cell', () => {
    // The catalogue renders variant × state with the state's props last, so a state that sets
    // `points` hides every variant's line (the first baselines were all blank).
    for (const v of story.variants) {
      const drawn = story.states.some(
        (s) => (({ ...v.props, ...s.props }) as { points: number[] }).points.length > 1,
      );
      expect(drawn, v.name).toBe(true);
    }
  });

  it('uses the accent token only, no colour literals', () => {
    const src = readFileSync('src/charts/PriceLine.vue', 'utf8');
    expect(src).toContain('stroke: var(--color-accent)');
    expect(src).not.toMatch(/--color-(critical|warning)/);
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  });
});

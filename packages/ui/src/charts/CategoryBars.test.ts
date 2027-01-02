// @vitest-environment jsdom
import { createApp, h, nextTick, reactive } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CategoryBars, { type CategoryBarData } from './CategoryBars.vue';

type Call = { bar: string; category: string; frames: Keyframe[] };
let calls: Call[] = [];

beforeEach(() => {
  calls = [];
  document.documentElement.style.setProperty('--motion-slow', '280ms');
  Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) {
    calls.push({
      bar: this.getAttribute('class')!.replace('desk-category-bars-', ''),
      category: this.closest('.desk-category-bars-row')!.querySelector('[title]')!.textContent!,
      frames,
    });
    return {} as Animation;
  }) as never;
});
afterEach(() => {
  delete (Element.prototype as Partial<Element>).animate;
  document.documentElement.removeAttribute('style');
  document.body.innerHTML = '';
});

// A fixed 1000 budget keeps the shared scale at 1000, so a share reads as spent / 1000.
const cat = (id: string, spent: number, budget: number | null = null): CategoryBarData => ({
  id,
  name: id,
  spent,
  budget,
});
const scale = { id: 'scale', name: 'scale', spent: 0, budget: 1000 };
const frames = (from: number, to: number) => [
  { transform: `scaleX(${from})` },
  { transform: `scaleX(${to})` },
];

async function mount(categories: CategoryBarData[]) {
  const state = reactive({ scope: '2026-10', categories });
  const el = document.body.appendChild(document.createElement('div'));
  createApp({ render: () => h(CategoryBars, { ...state, currency: 'GBP' }) }).mount(el);
  await nextTick();
  const set = async (next: CategoryBarData[], scope = state.scope) => {
    Object.assign(state, { categories: next, scope });
    await nextTick();
  };
  const rects = (id: string) => [
    ...[...el.querySelectorAll('.desk-category-bars-row')]
      .find((r) => r.querySelector('[title]')!.textContent === id)!
      .querySelectorAll<SVGRectElement>('rect:not(.desk-category-bars-track)'),
  ];
  const shares = (id: string) =>
    rects(id).map((r) => [
      r.getAttribute('class')!.replace('desk-category-bars-', ''),
      r.style.transform,
    ]);
  return { set, shares, rects };
}

describe('CategoryBars motion', () => {
  it('first render plays nothing', async () => {
    const { shares } = await mount([cat('a', 200), scale]);
    expect(shares('a')).toEqual([['fill', 'scaleX(0.2)']]);
    expect(calls).toHaveLength(0);
  });

  it('new data with the same scope plays nothing, and the next month starts from it', async () => {
    const { set } = await mount([cat('a', 200), scale]);
    await set([cat('a', 400), scale]);
    expect(calls).toHaveLength(0);
    await set([cat('a', 600), scale], '2026-11');
    expect(calls).toEqual([{ bar: 'fill', category: 'a', frames: frames(0.4, 0.6) }]);
  });

  it('a new scope plays from the old share to the new one, also for a category that changes place', async () => {
    const { set } = await mount([cat('a', 200), cat('b', 100), scale]);
    await set([cat('b', 100), cat('a', 600), scale], '2026-11');
    // b keeps its length, so only a plays.
    expect(calls).toEqual([{ bar: 'fill', category: 'a', frames: frames(0.2, 0.6) }]);
  });

  it('a category that was not there before plays nothing', async () => {
    const { set } = await mount([scale]);
    await set([cat('a', 600), scale], '2026-11');
    expect(calls).toHaveLength(0);
  });

  it('over budget: the red bar runs 0 to spent under an accent bar that runs 0 to budget', async () => {
    const { set, shares } = await mount([cat('a', 300, 500), scale]);
    await set([cat('a', 800, 500), scale], '2026-11');
    // Red first in the DOM, so the accent is painted over it.
    expect(shares('a')).toEqual([
      ['fill-critical', 'scaleX(0.8)'],
      ['fill', 'scaleX(0.5)'],
    ]);
    expect(calls).toEqual([
      { bar: 'fill', category: 'a', frames: frames(0.3, 0.5) },
      { bar: 'fill-critical', category: 'a', frames: frames(0.3, 0.8) },
    ]);
  });

  it('over budget: the start of the red is cut away so it cannot fringe the rounded end', async () => {
    const { rects } = await mount([cat('a', 800, 500), cat('b', 800, 40), scale]);
    // Cut in the red rect's own percent: x 0.8 = 5% of the bar (capped), 2% (half of a 4% accent).
    expect(rects('a')[0]!.style.clipPath).toBe('inset(-50% -50% -50% 6.25%)');
    expect(rects('b')[0]!.style.clipPath).toBe('inset(-50% -50% -50% 2.5%)');
  });

  it('over to under budget: the accent starts from the old total length, not the old budget', async () => {
    const { set, shares } = await mount([cat('a', 800, 500), scale]);
    await set([cat('a', 300, 500), scale], '2026-11');
    expect(shares('a')).toEqual([['fill', 'scaleX(0.3)']]);
    expect(calls).toEqual([{ bar: 'fill', category: 'a', frames: frames(0.8, 0.3) }]);
  });

  it('a zero budget stays all red', async () => {
    const { shares, rects } = await mount([cat('a', 300, 0), scale]);
    expect(rects('a')[0]!.style.clipPath).toBe('inset(-50% -50% -50% 0%)');
    expect(shares('a')).toEqual([
      ['fill-critical', 'scaleX(0.3)'],
      ['fill', 'scaleX(0)'],
    ]);
  });
});

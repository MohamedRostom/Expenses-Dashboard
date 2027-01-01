// @vitest-environment jsdom
import { createApp, h, nextTick, reactive, withDirectives } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { vArrive } from './arrive.js';

type Call = { el: Element; text: string | null; frames: Keyframe[]; done: () => void };
let calls: Call[] = [];
const flips = () => calls.filter((c) => c.el.tagName === 'SPAN');
const sweeps = () => calls.filter((c) => c.el.tagName === 'I');

function tokens(ms: string) {
  for (const t of ['--motion-base', '--motion-slow'])
    document.documentElement.style.setProperty(t, ms);
}
beforeEach(() => {
  calls = [];
  tokens('200ms');
  Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) {
    let done = () => {};
    const finished = new Promise<void>((r) => (done = r));
    calls.push({ el: this, text: this.textContent, frames, done });
    return { finished } as unknown as Animation;
  }) as never;
});
afterEach(() => {
  delete (Element.prototype as Partial<Element>).animate;
  document.documentElement.removeAttribute('style');
  document.body.innerHTML = '';
});

type State = { a: string | undefined; b: string; scope: string; inert?: boolean };
async function mount(initial: Partial<State> = {}) {
  const state = reactive<State>({ a: '£1', b: '£2', scope: 'oct', ...initial });
  const figure = (value: string | undefined) =>
    withDirectives(h('span', value ?? '—'), [
      [vArrive, value === undefined ? undefined : { value, scope: state.scope }],
    ]);
  const el = document.body.appendChild(document.createElement('div'));
  createApp({
    render: () =>
      h('div', { 'data-sweep': '', inert: state.inert || undefined }, [
        figure(state.a),
        figure(state.b),
        h('span', { class: 'surface-sweep', 'aria-hidden': 'true' }, [h('i')]),
      ]),
  }).mount(el);
  await nextTick();
  return state;
}

describe('vArrive', () => {
  it('first render: no animation', async () => {
    await mount();
    expect(calls).toHaveLength(0);
  });
  it('equal value: no animation', async () => {
    const state = await mount();
    state.a = '£9';
    state.a = '£1';
    state.scope = 'oct';
    await nextTick();
    expect(calls).toHaveLength(0);
  });
  it('changed value: one flip, one sweep; the new text is already in the DOM when it starts', async () => {
    const state = await mount();
    state.a = '£3';
    await nextTick();
    expect(flips()).toHaveLength(1);
    expect(sweeps()).toHaveLength(1);
    expect(flips()[0]!.text).toBe('£3');
    expect(flips()[0]!.frames).toEqual([
      { transform: 'perspective(600px) rotateX(90deg)' },
      { transform: 'perspective(600px) rotateX(0deg)' },
    ]);
  });
  it('changed value and changed scope: nothing', async () => {
    const state = await mount();
    state.a = '£3';
    state.scope = 'nov';
    await nextTick();
    expect(calls).toHaveLength(0);
  });
  it('undefined to a value: nothing', async () => {
    const state = await mount({ a: undefined });
    state.a = '£3';
    await nextTick();
    expect(calls).toHaveLength(0);
  });
  it('two figures in one host in the same tick: two flips, one sweep', async () => {
    const state = await mount();
    state.a = '£3';
    state.b = '£4';
    await nextTick();
    expect(flips()).toHaveLength(2);
    expect(sweeps()).toHaveLength(1);
    // The host is free again once its sweep has finished.
    sweeps()[0]!.done();
    await Promise.resolve();
    await Promise.resolve();
    state.a = '£5';
    await nextTick();
    expect(sweeps()).toHaveLength(2);
  });
  it('reduced motion (tokens 0ms): the text swaps, nothing plays', async () => {
    tokens('0ms');
    const state = await mount();
    state.a = '£3';
    await nextTick();
    expect(document.body.textContent).toContain('£3');
    expect(calls).toHaveLength(0);
  });
  it('inside an inert region (stale figures): nothing', async () => {
    const state = await mount({ inert: true });
    state.a = '£3';
    await nextTick();
    expect(calls).toHaveLength(0);
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const animate = vi.fn<(frames: unknown, opts: unknown) => Animation>(() => ({}) as Animation);
const el = () => document.body.appendChild(document.createElement('div'));
const options = () => animate.mock.calls.map((c) => c[1] as KeyframeAnimationOptions);
/** A fresh module each time: the step counter and the 1s timer last as long as the page does. */
const load = async () => (await import('./settle.js')).settle;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  Element.prototype.animate = animate as never;
  const root = document.documentElement.style;
  root.setProperty('--motion-base', '200ms');
  root.setProperty('--motion-stagger', '.04s'); // as a minifier writes 40ms
});
afterEach(() => {
  vi.useRealTimers();
  animate.mockClear();
  delete (Element.prototype as Partial<Element>).animate;
  document.documentElement.removeAttribute('style');
  document.body.innerHTML = '';
});

describe('settle', () => {
  it('steps the delay 0, 40, 80, 120, 160, 200 and stays at 200', async () => {
    const settle = await load();
    for (let i = 0; i < 8; i++) settle(el());
    expect(options().map((o) => o.delay)).toEqual([0, 40, 80, 120, 160, 200, 200, 200]);
  });
  it('rises 8px and fades in over --motion-base, with fill "backwards"', async () => {
    (await load())(el());
    expect(animate.mock.calls[0]![0]).toEqual([
      { opacity: 0, transform: 'translateY(8px)' },
      { opacity: 1, transform: 'none' },
    ]);
    // `both` would hold the transform after the end and block the list glide.
    expect(options()[0]).toMatchObject({ duration: 200, fill: 'backwards' });
  });
  it('plays nothing for a panel mounted more than 1s after the first one', async () => {
    const settle = await load();
    settle(el());
    vi.advanceTimersByTime(999);
    settle(el());
    expect(animate).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(2);
    settle(el());
    expect(animate).toHaveBeenCalledTimes(2);
  });
});

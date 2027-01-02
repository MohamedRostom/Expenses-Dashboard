// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { motionMs, play } from './play.js';

const frames = [{ opacity: 0 }, { opacity: 1 }];
const animate = vi.fn(() => ({}) as Animation);
function target(motion: string) {
  document.documentElement.style.setProperty('--motion-base', motion);
  document.documentElement.style.setProperty('--ease-standard', 'ease-out');
  Element.prototype.animate = animate as never;
  return document.body.appendChild(document.createElement('div'));
}
afterEach(() => {
  animate.mockClear();
  delete (Element.prototype as Partial<Element>).animate;
  document.documentElement.removeAttribute('style');
  document.body.innerHTML = '';
});

describe('motionMs', () => {
  it('reads a token as milliseconds, and 0 when unset or off', () => {
    for (const [motion, ms] of [
      ['280ms', 280],
      ['.28s', 280],
      ['0ms', 0],
      ['', 0],
    ] as const)
      expect(motionMs(target(motion), '--motion-base')).toBe(ms);
  });
});

describe('play', () => {
  it('runs for the token: 280ms and .28s both give 280', () => {
    for (const motion of ['280ms', '.28s']) {
      animate.mockClear();
      expect(play(target(motion), frames, '--motion-base')).toBeDefined();
      expect(animate).toHaveBeenCalledWith(
        frames,
        expect.objectContaining({ duration: 280, easing: 'ease-out' }),
      );
    }
  });
  it('does nothing at 0ms, and nothing when animate is missing', () => {
    expect(play(target('0ms'), frames, '--motion-base')).toBeUndefined();
    expect(play(target(''), frames, '--motion-base')).toBeUndefined();
    expect(animate).not.toHaveBeenCalled();
    const el = target('200ms');
    delete (Element.prototype as Partial<Element>).animate;
    expect(play(el, frames, '--motion-base')).toBeUndefined();
  });
});

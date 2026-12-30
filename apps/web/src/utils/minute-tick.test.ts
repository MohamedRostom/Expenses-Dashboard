import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onEachMinute } from './minute-tick.js';

const hide = (state: 'hidden' | 'visible') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('onEachMinute', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-30T22:23:40Z'));
  });
  afterEach(() => {
    hide('visible');
    vi.useRealTimers();
  });

  it('ticks on the minute, not a minute after it started', () => {
    const tick = vi.fn(() => new Date().toISOString());
    const stop = onEachMinute(tick);
    vi.advanceTimersByTime(19_999);
    expect(tick).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(tick).toHaveLastReturnedWith('2026-12-30T22:24:00.000Z');
    vi.advanceTimersByTime(60_000);
    expect(tick).toHaveLastReturnedWith('2026-12-30T22:25:00.000Z');
    stop();
  });

  it('stops while hidden and corrects at once when visible again', () => {
    const tick = vi.fn();
    const stop = onEachMinute(tick);
    hide('hidden');
    vi.advanceTimersByTime(600_000);
    expect(tick).not.toHaveBeenCalled();
    hide('visible');
    expect(tick).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(20_000);
    expect(tick).toHaveBeenCalledTimes(2);
    stop();
  });

  it('leaves no timer or listener behind', () => {
    const tick = vi.fn();
    onEachMinute(tick)();
    hide('visible');
    vi.advanceTimersByTime(600_000);
    expect(tick).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

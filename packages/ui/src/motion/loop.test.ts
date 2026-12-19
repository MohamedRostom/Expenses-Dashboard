// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLoop, type Loop } from './loop';

const FRAME = 1000 / 60;
const flush = () => Promise.resolve();

let clock = 0;
let pending: FrameRequestCallback | null = null;
let hidden = false;
type Mq = { matches: boolean; fns: Set<() => void> };
const mq: Record<string, Mq> = {};
const q = (k: string) => mq[k] as Mq;
const RM = '(prefers-reduced-motion: reduce)';
const RD = '(prefers-reduced-data: reduce)';
const FC = '(forced-colors: active)';

function setMq(k: string, matches: boolean) {
  q(k).matches = matches;
  q(k).fns.forEach((f) => f());
}

let draws: number[];
let scales: number[];
let loop: Loop | undefined;

function start() {
  loop = createLoop({
    draw: (t) => draws.push(t),
    setScale: (s) => scales.push(s),
    now: () => clock,
    raf: (cb) => ((pending = cb), 1),
    caf: () => (pending = null),
  });
}

/** Advance the simulated clock, running one rAF callback per display frame. */
async function run(ms: number, step = FRAME) {
  const end = clock + ms;
  while (clock < end) {
    clock += step;
    const cb = pending;
    pending = null;
    cb?.(clock);
  }
  await flush();
}

beforeEach(() => {
  clock = 1000;
  pending = null;
  hidden = false;
  draws = [];
  scales = [];
  for (const k of [RM, RD, FC]) mq[k] = { matches: false, fns: new Set() };
  vi.stubGlobal('matchMedia', (k: string) => ({
    get matches() {
      return q(k).matches;
    },
    addEventListener: (_: string, f: () => void) => q(k).fns.add(f),
    removeEventListener: (_: string, f: () => void) => q(k).fns.delete(f),
  }));
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() =>
    hidden ? 'hidden' : 'visible',
  );
  document.documentElement.removeAttribute('data-motion-paused');
});

afterEach(() => {
  loop?.release();
  loop = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const conditions: [string, () => Promise<void>, () => Promise<void>, boolean][] = [
  [
    'data-motion-paused',
    async () => {
      document.documentElement.setAttribute('data-motion-paused', '');
      await flush();
    },
    async () => {
      document.documentElement.removeAttribute('data-motion-paused');
      await flush();
    },
    false,
  ],
  ['reduced motion', async () => setMq(RM, true), async () => setMq(RM, false), true],
  ['reduced data', async () => setMq(RD, true), async () => setMq(RD, false), true],
  ['forced colours', async () => setMq(FC, true), async () => setMq(FC, false), false],
  [
    'hidden tab',
    async () => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    },
    async () => {
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    },
    false,
  ],
];

describe('createLoop', () => {
  it('starts at scale 0.5 and draws at most 30 frames a second, t in seconds', async () => {
    start();
    expect(scales).toEqual([0.5]);
    await run(1000);
    expect(draws.length).toBeLessThanOrEqual(30);
    expect(draws.length).toBeGreaterThanOrEqual(28);
    expect(draws[0]).toBeLessThan(0.05);
    expect(draws.at(-1)!).toBeGreaterThan(0.9);
    expect(draws.at(-1)!).toBeLessThanOrEqual(1);
  });

  describe.each(conditions)('%s', (_name, set, clear, zero) => {
    it('stops drawing, holds the right still t, and resumes where it left off', async () => {
      start();
      await run(1000);
      const tBefore = draws.at(-1)!;
      const n = draws.length;
      await set();
      await run(5000);
      expect(draws.length - n).toBeLessThanOrEqual(1);
      expect(pending).toBeNull();
      if (zero) expect(draws.at(-1)).toBe(0);
      else expect(draws.at(-1)).toBeLessThanOrEqual(tBefore + 0.05);
      const m = draws.length;
      await clear();
      await run(1000);
      expect(draws.length).toBeGreaterThan(m + 20);
      const first = draws[m];
      if (zero) expect(first).toBeGreaterThanOrEqual(0);
      else expect(first).toBeLessThan(tBefore + 0.1);
      expect(draws.at(-1)!).toBeGreaterThan(tBefore + 0.8);
      expect(draws.at(-1)!).toBeLessThan(tBefore + 1.2);
    });

    it('redraw() while still draws the still frame once; nothing extra while moving', async () => {
      start();
      await run(500);
      const n = draws.length;
      loop!.redraw();
      expect(draws.length).toBe(n);
      await set();
      await run(100);
      const m = draws.length;
      loop!.redraw();
      expect(draws.length).toBe(m + 1);
    });
  });

  it('redraws the same frame right after stepping down: resizing the buffer clears it', async () => {
    const events: string[] = [];
    loop = createLoop({
      draw: (t) => events.push(`draw ${t}`),
      setScale: (s) => events.push(`scale ${s}`),
      now: () => clock,
      raf: (cb) => ((pending = cb), 1),
      caf: () => (pending = null),
    });
    await run(2200, 100); // every draw late: steps down once
    const i = events.indexOf('scale 0.35');
    expect(i).toBeGreaterThan(0);
    expect(events[i + 1]).toBe(events[i - 1]);
  });

  it('steps down to 0.35 when over 10 % of draws are late, then holds still for good', async () => {
    start();
    await run(2200, 100); // every draw is 100 ms after the last
    expect(scales).toEqual([0.5, 0.35]);
    await run(2200, 100);
    const n = draws.length;
    await run(5000, 100);
    expect(draws.length).toBe(n);
    expect(pending).toBeNull();
    expect(scales).toEqual([0.5, 0.35]);
  });

  it('after giving up, reduced motion still settles it on frame 0, and nothing restarts it', async () => {
    start();
    await run(4400, 100); // steps down to 0.35, then gives up
    expect(pending).toBeNull();
    const last = draws.at(-1);
    setMq(RM, true);
    expect(draws.at(-1)).toBe(0);
    setMq(RM, false); // back to the frame it stopped on, like a pause, but never moving again
    expect(draws.at(-1)).toBe(last);
    const n = draws.length;
    await run(2000);
    expect(draws.length).toBe(n);
    expect(pending).toBeNull();
  });

  it('frames over 1 s apart from the start are late, not resumes: steps down, then holds still (FR-010)', async () => {
    start();
    await run(4000, 1300);
    expect(scales).toEqual([0.5, 0.35]);
    await run(4000, 1300);
    const n = draws.length;
    await run(5000, 1300);
    expect(draws.length).toBe(n);
    expect(pending).toBeNull();
  });

  it('does not step down on a steady 60 Hz run', async () => {
    start();
    await run(6000);
    expect(scales).toEqual([0.5]);
  });

  it('a pause is not counted as late', async () => {
    start();
    await run(1000);
    document.documentElement.setAttribute('data-motion-paused', '');
    await flush();
    await run(10000);
    document.documentElement.removeAttribute('data-motion-paused');
    await flush();
    await run(5000);
    expect(scales).toEqual([0.5]);
  });

  it('a gap over 1 s between draws (system sleep) is a resume, not lateness, and t still advances', async () => {
    start();
    await run(100);
    const before = draws.at(-1)!;
    clock += 5000;
    pending?.(clock);
    expect(draws.at(-1)! - before).toBeGreaterThan(4.9);
    await run(3000);
    expect(scales).toEqual([0.5]);
  });

  it('release() removes every listener, the observer and the scheduled frame', async () => {
    const docAdd = vi.spyOn(document, 'addEventListener');
    const docRemove = vi.spyOn(document, 'removeEventListener');
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    start();
    await run(100);
    loop!.release();
    expect(pending).toBeNull();
    expect(disconnect).toHaveBeenCalled();
    expect(docRemove.mock.calls.map((c) => c[0]).sort()).toEqual(
      docAdd.mock.calls.map((c) => c[0]).sort(),
    );
    expect(q(RM).fns.size).toBe(0);
    expect(q(RD).fns.size).toBe(0);
    expect(q(FC).fns.size).toBe(0);
    const n = draws.length;
    setMq(RM, true);
    await run(500);
    expect(draws.length).toBe(n);
  });
});

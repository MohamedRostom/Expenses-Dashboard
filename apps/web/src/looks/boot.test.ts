import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLook, bootLook, LOOK_KEY } from './boot.js';
import { DESIGNS, effectiveDesign } from './registry.js';

const html = document.documentElement;
const attr = (n: string) => html.getAttribute(`data-${n}`);
const cached = () => JSON.parse(localStorage.getItem(LOOK_KEY) ?? 'null');
const real = { ledger: DESIGNS.ledger.load, departures: DESIGNS.departures.load };

/** A stylesheet load the test finishes by hand. */
function held() {
  let resolve!: () => void;
  let reject!: () => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = () => rej(new Error('no stylesheet'));
  });
  return { load: () => promise, resolve, reject };
}

beforeEach(() => {
  DESIGNS.ledger.load = () => Promise.resolve();
  DESIGNS.departures.load = () => Promise.resolve();
});
afterEach(async () => {
  await applyLook(null, false);
  DESIGNS.ledger.load = real.ledger;
  DESIGNS.departures.load = real.departures;
  localStorage.clear();
  html.removeAttribute('data-theme');
  vi.useRealTimers();
});

describe('applyLook', () => {
  it('sets the attribute only after the stylesheet has loaded', async () => {
    const sheet = held();
    DESIGNS.ledger.load = sheet.load;
    const done = applyLook({ design: 'ledger' }, true);
    await Promise.resolve();
    expect(attr('design')).toBeNull();
    expect(effectiveDesign.value).toBe('glassy');
    sheet.resolve();
    await done;
    expect(attr('design')).toBe('ledger');
    expect(effectiveDesign.value).toBe('ledger');
  });

  it('keeps the last pick when an earlier stylesheet arrives late', async () => {
    const slow = held();
    DESIGNS.ledger.load = slow.load;
    const first = applyLook({ design: 'ledger' }, true);
    await applyLook({ design: 'departures' }, true);
    slow.resolve();
    await first;
    expect(attr('design')).toBe('departures');
    expect(cached().design).toBe('departures');
  });

  it('keeps the design but applies corners and spacing when the stylesheet fails', async () => {
    await applyLook({ design: 'departures', corners: 'round' }, true);
    const broken = held();
    DESIGNS.ledger.load = broken.load;
    const kept = cached();
    const done = applyLook({ design: 'ledger', corners: 'square', spacing: 'compact' }, true);
    broken.reject();
    expect(await done).toBe(false);
    expect(attr('design')).toBe('departures');
    expect([attr('corners'), attr('spacing')]).toEqual(['square', 'compact']);
    expect(cached()).toEqual(kept);
  });

  it('sets corners and spacing only when they differ from the defaults', async () => {
    await applyLook({ design: 'glassy', corners: 'own', spacing: 'comfortable' }, true);
    expect([attr('design'), attr('corners'), attr('spacing')]).toEqual([null, null, null]);
    await applyLook({ corners: 'square', spacing: 'compact' }, true);
    expect([attr('corners'), attr('spacing')]).toEqual(['square', 'compact']);
    await applyLook({ corners: 'round' }, true);
    expect([attr('corners'), attr('spacing')]).toEqual(['round', null]);
  });

  it('shows Glassy for a design this build does not know', async () => {
    await applyLook({ design: 'ledger' }, true);
    // An older app against a newer server.
    expect(await applyLook({ design: 'hologram', corners: 'wavy' }, true)).toBe(true);
    expect([attr('design'), attr('corners'), effectiveDesign.value]).toEqual([
      null,
      null,
      'glassy',
    ]);
  });

  it('shows and keeps nothing while the flag is off, at once', async () => {
    await applyLook({ design: 'ledger', corners: 'square', spacing: 'compact' }, true);
    void applyLook({ design: 'ledger', corners: 'square', spacing: 'compact' }, false);
    expect([attr('design'), attr('corners'), attr('spacing')]).toEqual([null, null, null]);
    expect(effectiveDesign.value).toBe('glassy');
    expect(cached()).toBeNull();
  });

  it('shows nothing for nobody, and keeps what is cached while the flag is on', async () => {
    await applyLook({ design: 'ledger', theme: 'dark' }, true);
    expect(cached()).toEqual({ design: 'ledger', theme: 'dark' });
    await applyLook(null, true);
    expect(attr('design')).toBeNull();
    expect(cached()).toEqual({ design: 'ledger', theme: 'dark' });
  });

  it('drops a load that was still running when the person signed out', async () => {
    const slow = held();
    DESIGNS.ledger.load = slow.load;
    const pending = applyLook({ design: 'ledger' }, true);
    await applyLook(null, false);
    slow.resolve();
    await pending;
    expect(attr('design')).toBeNull();
    expect(cached()).toBeNull();
  });
});

describe('bootLook', () => {
  it('applies the cached look and its theme', async () => {
    localStorage.setItem(
      LOOK_KEY,
      JSON.stringify({ design: 'ledger', corners: 'square', theme: 'dark' }),
    );
    await bootLook();
    expect(attr('design')).toBe('ledger');
    expect(attr('corners')).toBe('square');
    expect(attr('theme')).toBe('dark');
  });

  it('forces dark for an always-dark design whatever theme is cached', async () => {
    localStorage.setItem(LOOK_KEY, JSON.stringify({ design: 'departures', theme: 'light' }));
    await bootLook();
    expect(attr('theme')).toBe('dark');
  });

  it('waits at most a second, then the stylesheet applies when it comes', async () => {
    vi.useFakeTimers();
    const slow = held();
    DESIGNS.ledger.load = slow.load;
    localStorage.setItem(LOOK_KEY, JSON.stringify({ design: 'ledger' }));
    let booted = false;
    void bootLook().then(() => (booted = true));
    await vi.advanceTimersByTimeAsync(999);
    expect(booted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(booted).toBe(true);
    expect(attr('design')).toBeNull();
    slow.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(attr('design')).toBe('ledger');
  });

  it('does nothing without a cache, and never rejects on a broken one', async () => {
    await expect(bootLook()).resolves.toBeUndefined();
    for (const bad of ['{nope', 'null', '7', '"x"']) {
      localStorage.setItem(LOOK_KEY, bad);
      await expect(bootLook()).resolves.toBeUndefined();
    }
    expect([attr('design'), attr('theme')]).toEqual([null, null]);
  });
});

describe('applyLook result', () => {
  it('is false when the design on screen could not be loaded, and true once superseded', async () => {
    DESIGNS.ledger.load = () => Promise.reject(new Error('offline'));
    expect(await applyLook({ design: 'ledger' }, true)).toBe(false);
    const slow = held();
    DESIGNS.ledger.load = slow.load;
    const first = applyLook({ design: 'ledger', corners: 'square', spacing: 'compact' }, true);
    expect(await applyLook({ design: 'glassy', corners: 'round' }, true)).toBe(true);
    slow.reject();
    expect(await first).toBe(true);
    expect([attr('corners'), attr('spacing')]).toEqual(['round', null]);
  });
});

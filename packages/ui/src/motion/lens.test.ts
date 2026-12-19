import { describe, expect, it, vi } from 'vitest';
import {
  B_CRIT,
  CLUMPS,
  EPOCH_S,
  LENS,
  TURN_S,
  buildLensTable,
  buildLensTableAsync,
  clumpAngles,
  epochs,
} from './lens.js';

const { nB, nPsi, bMax, psiMax } = LENS;
const table = buildLensTable();
const colOf = (b: number) => Math.min(nB - 1, Math.max(0, Math.round((b / bMax) * nB - 0.5)));
const bOf = (col: number) => ((col + 0.5) / nB) * bMax;
const column = (col: number) => Array.from({ length: nPsi }, (_, row) => table[row * nB + col]!);

describe('buildLensTable', () => {
  it('has the documented size and stays within [0, 1]', () => {
    expect(table.length).toBe(nB * nPsi);
    expect(table.every((v) => v >= 0 && v <= 1)).toBe(true);
  });

  it('captures exactly the rays inside the critical impact parameter', () => {
    for (let col = 0; col < nB; col++) {
      const b = bOf(col);
      const captured = column(col).some((v) => v === 1);
      if (b <= B_CRIT - 0.1) expect(captured, `b=${b}`).toBe(true);
      if (b >= B_CRIT + 0.1) expect(captured, `b=${b}`).toBe(false);
    }
  });

  it('puts periapsis where b^2 = r^3 / (r - 1)', () => {
    for (const target of [3, 4, 6, 10]) {
      const col = colOf(target);
      const b = bOf(col);
      const r = 1 / Math.max(...column(col));
      expect(Math.abs(r ** 3 / (r - 1) / b ** 2 - 1), `b=${b}`).toBeLessThan(0.005);
    }
  });

  it('bends a far ray by 2/b + 15pi/(16 b^2)', () => {
    const col = nB - 1;
    const b = bOf(col);
    const u = column(col);
    let peak = 0;
    for (let i = 1; i < nPsi; i++) if (u[i]! > u[peak]!) peak = i;
    let esc = -1;
    for (let i = peak; i < nPsi - 1; i++) {
      if (u[i + 1]! <= 0) {
        const psi0 = ((i + 0.5) / nPsi) * psiMax;
        const dpsi = psiMax / nPsi;
        // The row after the crossing is clamped to 0, so extrapolate from the last two positive rows.
        esc = psi0 + (u[i]! / (u[i - 1]! - u[i]!)) * dpsi;
        break;
      }
    }
    expect(esc).toBeGreaterThan(0);
    const expected = 2 / b + (15 * Math.PI) / (16 * b * b);
    expect(Math.abs((esc - Math.PI) / expected - 1)).toBeLessThan(0.02);
  });
});

describe('epochs', () => {
  const times: number[] = [];
  for (let t = 0; t <= 604800; t += 997.3) times.push(t);
  for (let k = 0; k <= 60480; k += 7)
    for (const base of [k * 10, k * 20]) times.push(base - 1e-6, base, base + 1e-6);
  const ok = times.filter((t) => t >= 0);

  // ~52k times: plain comparisons and one expect, since ~470k expect calls ran past 5 s under CI load.
  it('keeps phases in range, weights summing to 1, offsets in range', () => {
    const bad = ok.filter((t) => {
      const e = epochs(t);
      const inRange = ([0, 1] as const).every(
        (i) => e.phase[i] >= 0 && e.phase[i] < 1 && e.offset[i] >= 0 && e.offset[i] < 2 * Math.PI,
      );
      return !inRange || !(Math.abs(e.weight[0] + e.weight[1] - 1) < 1e-12);
    });
    expect(bad).toEqual([]);
  });

  it('starts at phase [0, 0.5] and weight [0, 1]', () => {
    const e = epochs(0);
    expect(e.phase).toEqual([0, 0.5]);
    expect(e.weight).toEqual([0, 1]);
  });

  it('is continuous across restarts and wraps only while invisible', () => {
    for (let n = 1; n <= 30000; n += 13) {
      for (const [t, i] of [
        [n * EPOCH_S, 0],
        [(n - 0.5) * EPOCH_S, 1],
      ] as const) {
        const before = epochs(t - 0.05).weight[i];
        const after = epochs(t + 0.05).weight[i];
        expect(Math.abs(after - before)).toBeLessThan(0.01);
        expect(Math.abs(epochs(t).weight[i] - before)).toBeLessThan(0.01);
        expect(epochs(t - 1e-6).weight[i]).toBeLessThan(0.01);
        expect(epochs(t - 0.05).phase[i]).toBeGreaterThan(0.9);
        expect(epochs(t + 0.05).phase[i]).toBeLessThan(0.1);
      }
    }
    for (const t of ok) {
      const a = epochs(t);
      const b = epochs(t + 0.01);
      for (const i of [0, 1] as const) {
        if (b.phase[i] < a.phase[i]) expect(a.weight[i]).toBeLessThan(0.01);
      }
    }
  });

  it('changes A offset at its restart and is deterministic', () => {
    for (let n = 1; n < 500; n++) {
      const t = n * EPOCH_S;
      expect(epochs(t - 0.05).offset[0]).not.toBe(epochs(t + 0.05).offset[0]);
      expect(epochs(t - 0.05).offset[1]).not.toBe(epochs(t - 0.05).offset[0]);
    }
    expect(epochs(12345.678)).toEqual(epochs(12345.678));
  });
});

describe('clumpAngles (FR-005)', () => {
  const TAU = 2 * Math.PI;
  const wrap = (d: number) => ((((d + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
  const period = (r: number) => TURN_S * (r / 3) ** 1.5;

  it('turns no faster than once per 30 s, inner clumps faster than outer', () => {
    expect(TURN_S).toBeGreaterThanOrEqual(30);
    const radii = CLUMPS.map((c) => c.r);
    for (const r of radii) expect(r).toBeGreaterThanOrEqual(3);
    expect([...radii].sort((a, b) => a - b)).toEqual(radii);
    const step = clumpAngles(1).map((a, i) => wrap(a - clumpAngles(0)[i]!));
    for (let i = 1; i < step.length; i++) expect(step[i]!).toBeLessThan(step[i - 1]!);
  });

  it('stays in [0, 2pi) and moves by the same small step per frame after a week', () => {
    for (const t0 of [0, 59.9, 3600, 86_400.5, 604_800]) {
      const a = clumpAngles(t0);
      const b = clumpAngles(t0 + 1 / 30);
      a.forEach((v, i) => {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(TAU);
        expect(Math.abs(wrap(b[i]! - v) - TAU / 30 / period(CLUMPS[i]!.r))).toBeLessThan(1e-9);
      });
    }
  });

  it('starts at each clump start angle and comes back after one period', () => {
    expect(clumpAngles(0)).toEqual(CLUMPS.map((c) => c.start));
    CLUMPS.forEach((c, i) => {
      expect(Math.abs(wrap(clumpAngles(period(c.r))[i]! - c.start))).toBeLessThan(1e-9);
    });
  });
});

describe('buildLensTableAsync', () => {
  it('is element-for-element identical to the sync table and yields between 16-column batches', async () => {
    const spy = vi.spyOn(globalThis, 'setTimeout');
    const t = await buildLensTableAsync();
    const yields = spy.mock.calls.filter((c) => c[1] === 0).length;
    spy.mockRestore();
    expect(yields).toBeGreaterThanOrEqual(nB / 16);
    expect(t.length).toBe(table.length);
    expect(t.every((v, i) => Object.is(v, table[i]))).toBe(true);
  });
});

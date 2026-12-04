/** Light-path table and disc epochs for the Event horizon background (spec 007, R2 and R11).
 * Units: Schwarzschild radius = 1. A ray with impact parameter b obeys u'' = -u + 1.5u^2,
 * u = 1/r, u(0) = 0, u'(0) = 1/b, in its own plane at in-plane angle psi. */
export const LENS = { bMax: 16, psiMax: 3 * Math.PI, nB: 1024, nPsi: 512 } as const;
export const B_CRIT = (3 * Math.sqrt(3)) / 2;

/** u = 1/r by impact parameter (column) and in-plane angle (row), clamped to [0, 1]: 1 once captured, 0 once escaped.
 * Row-major, index = row * nB + col. Texel centres: b = (col + 0.5) / nB * bMax, psi = (row + 0.5) / nPsi * psiMax,
 * so a shader samples at (b / bMax, psi / psiMax). */
export function buildLensTable(): Float32Array {
  const out = new Float32Array(LENS.nB * LENS.nPsi);
  fillColumns(out, 0, LENS.nB);
  return out;
}

const BATCH_COLS = 16;

/** Same table, built 16 columns at a time with a yield to the event loop between batches (no long main-thread task). */
export async function buildLensTableAsync(): Promise<Float32Array> {
  const out = new Float32Array(LENS.nB * LENS.nPsi);
  for (let from = 0; from < LENS.nB; from += BATCH_COLS) {
    fillColumns(out, from, Math.min(LENS.nB, from + BATCH_COLS));
    await new Promise((r) => setTimeout(r, 0));
  }
  return out;
}

function fillColumns(out: Float32Array, colFrom: number, colTo: number): void {
  const { bMax, psiMax, nB, nPsi } = LENS;
  const dRow = psiMax / nPsi;
  const h = dRow / 4;
  const acc = (u: number) => -u + 1.5 * u * u;
  for (let col = colFrom; col < colTo; col++) {
    let u = 0;
    let w = 1 / (((col + 0.5) / nB) * bMax);
    let psi = 0;
    let peaked = false;
    let done = 0; // value of the rest of the column once captured (1) or escaped (0)
    let finished = false;
    for (let row = 0; row < nPsi; row++) {
      const target = (row + 0.5) * dRow;
      if (!finished) {
        while (psi < target - 1e-12 && !finished) {
          const step = Math.min(h, target - psi);
          const k1u = w,
            k1w = acc(u);
          const k2u = w + 0.5 * step * k1w,
            k2w = acc(u + 0.5 * step * k1u);
          const k3u = w + 0.5 * step * k2w,
            k3w = acc(u + 0.5 * step * k2u);
          const k4u = w + step * k3w,
            k4w = acc(u + step * k3u);
          u += (step / 6) * (k1u + 2 * k2u + 2 * k3u + k4u);
          w += (step / 6) * (k1w + 2 * k2w + 2 * k3w + k4w);
          psi += step;
          if (w <= 0) peaked = true;
          if (u >= 1) {
            finished = true;
            done = 1;
          } else if (u < 0 && peaked) {
            finished = true;
            done = 0;
          }
        }
      }
      out[row * nB + col] = finished ? done : Math.min(1, Math.max(0, u));
    }
  }
}

export const EPOCH_S = 20;

const TAU = 2 * Math.PI;
const hashOffset = (k: number) => (((k * 2654435761) >>> 0) / 2 ** 32) * TAU;

/** Two copies of the disc pattern (R11): B runs half a cycle behind A. Phases in [0, 1); weights are triangle waves
 * (0 at a restart, 1 mid-cycle) summing to 1; offsets in [0, 2pi) change at each restart. */
export function epochs(tSeconds: number): {
  phase: [number, number];
  weight: [number, number];
  offset: [number, number];
} {
  const xA = tSeconds / EPOCH_S;
  const xB = xA + 0.5;
  const nA = Math.floor(xA);
  const nB = Math.floor(xB);
  const pA = xA - nA;
  const pB = xB - nB;
  return {
    phase: [pA, pB],
    weight: [1 - Math.abs(2 * pA - 1), 1 - Math.abs(2 * pB - 1)],
    offset: [hashOffset(2 * nA), hashOffset(2 * nB + 1)],
  };
}

/** Seconds per turn at the inner edge (r = 3); radius r takes TURN_S (r/3)^1.5 (FR-005: at least 30 s). */
export const TURN_S = 30;

/** Brighter clumps the eye can follow round the disc (FR-005), each at its own radius and start angle. */
export const CLUMPS = [
  { r: 3.8, start: 0 },
  { r: 5.2, start: 2.1 },
  { r: 7.5, start: 4.2 },
] as const;

/** Clump angles in [0, 2pi), worked out in float64 so they stay exact over days.
 * simplified: a clump keeps its shape instead of shearing (it never winds up); a real hot spot smears into an arc. */
export function clumpAngles(tSeconds: number): [number, number, number] {
  return CLUMPS.map(({ r, start }) => {
    const turns = tSeconds / (TURN_S * (r / 3) ** 1.5) + start / TAU;
    return (turns - Math.floor(turns)) * TAU;
  }) as [number, number, number];
}

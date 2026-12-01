// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Lens from './lens';

const table = new Float32Array(4);
const loop = { redraw: vi.fn(), release: vi.fn() };
vi.mock('./lens', async (orig) => ({
  ...(await orig<typeof Lens>()),
  buildLensTable: vi.fn(() => table),
}));
vi.mock('./loop', () => ({ createLoop: vi.fn(() => loop) }));

import { buildLensTable } from './lens';
import { createLoop } from './loop';
import { FRAG } from './eventHorizon.glsl';
import { FRAMING, startEventHorizon } from './eventHorizon';

function fakeGl(opts: { compileOk?: boolean } = {}) {
  const lose = { loseContext: vi.fn() };
  const gl: Record<string, unknown> = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    TEXTURE_2D: 5,
    R16F: 6,
    RED: 7,
    FLOAT: 8,
    createShader: vi.fn(() => ({})),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => opts.compileOk ?? true),
    createProgram: vi.fn(() => ({})),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    deleteShader: vi.fn(),
    deleteProgram: vi.fn(),
    deleteTexture: vi.fn(),
    useProgram: vi.fn(),
    getUniformLocation: vi.fn(() => ({})),
    createTexture: vi.fn(() => ({})),
    bindTexture: vi.fn(),
    texImage2D: vi.fn(),
    texParameteri: vi.fn(),
    uniform1i: vi.fn(),
    uniform1f: vi.fn(),
    uniform2f: vi.fn(),
    uniform3f: vi.fn(),
    viewport: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    drawArrays: vi.fn(),
    getExtension: vi.fn(() => lose),
  };
  return { gl, lose };
}

let canvas: HTMLCanvasElement;
const roDisconnect = vi.fn();

function mount(gl: unknown) {
  canvas.getContext = vi.fn(() => gl) as never;
  const onFallback = vi.fn();
  return { onFallback, handle: startEventHorizon(canvas, { onFallback }) };
}

beforeEach(() => {
  vi.useFakeTimers();
  canvas = document.createElement('canvas');
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect = roDisconnect;
    },
  );
  vi.mocked(createLoop).mockClear();
  loop.redraw.mockClear();
  loop.release.mockClear();
  roDisconnect.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('startEventHorizon', () => {
  it('frames the hole at 50 % across, 42 % down, 12 units across 38 % of the short side', () => {
    expect(FRAMING).toEqual({ cx: 0.5, cyFromTop: 0.42, minFraction: 0.38, discOuter: 12 });
  });

  it('falls back, quietly, with no webgl2 context', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { onFallback } = mount(null);
    expect(onFallback).toHaveBeenCalledOnce();
    expect(err).not.toHaveBeenCalled();
    expect(createLoop).not.toHaveBeenCalled();
  });

  it('falls back, quietly, when a shader does not compile', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { onFallback } = mount(fakeGl({ compileOk: false }).gl);
    expect(onFallback).toHaveBeenCalledOnce();
    expect(err).not.toHaveBeenCalled();
  });

  it('uploads the traced table once, as R16F from a Float32Array', () => {
    const { gl } = fakeGl();
    const { onFallback } = mount(gl);
    const up = vi.mocked(gl.texImage2D as never) as unknown as ReturnType<typeof vi.fn>;
    expect(up).toHaveBeenCalledOnce();
    const a = up.mock.calls[0]!;
    expect(a[2]).toBe(gl.R16F);
    expect(a[6]).toBe(gl.RED);
    expect(a[7]).toBe(gl.FLOAT);
    expect(a[8]).toBeInstanceOf(Float32Array);
    expect(onFallback).not.toHaveBeenCalled();
    expect(createLoop).toHaveBeenCalledOnce();
  });

  it('a lost context not restored within 3 s falls back and releases', () => {
    const { gl } = fakeGl();
    const { onFallback } = mount(gl);
    const ev = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    vi.advanceTimersByTime(2999);
    expect(onFallback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onFallback).toHaveBeenCalledOnce();
    expect(loop.release).toHaveBeenCalled();
  });

  it('a second context loss before a restore leaves no orphan timer behind', () => {
    const { gl } = fakeGl();
    const { onFallback } = mount(gl);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    vi.advanceTimersByTime(1000);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    vi.advanceTimersByTime(2000);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    vi.advanceTimersByTime(6000);
    expect(onFallback).not.toHaveBeenCalled();
  });

  describe('tint (FR-006)', () => {
    const html = document.documentElement;
    afterEach(() => html.removeAttribute('style'));
    const drawWith = (gl: Record<string, unknown>) => {
      const opts = vi.mocked(createLoop).mock.calls.at(-1)![0];
      (gl.uniform3f as ReturnType<typeof vi.fn>).mockClear();
      opts.draw(0);
      return (gl.uniform3f as ReturnType<typeof vi.fn>).mock.calls.at(-1)!.slice(1);
    };

    it('draws with --motion-tint from <html>, and follows a style change', async () => {
      html.style.setProperty('--motion-tint', '#c9a7ff');
      const { gl } = fakeGl();
      mount(gl);
      expect(drawWith(gl)).toEqual([201 / 255, 167 / 255, 255 / 255]);
      html.style.setProperty('--motion-tint', '#102030');
      await Promise.resolve(); // MutationObserver microtask
      expect(drawWith(gl)).toEqual([16 / 255, 32 / 255, 48 / 255]);
    });

    it('has no amber or red literal in the shader: only the near-white core and white', () => {
      const lits = [...FRAG.matchAll(/vec3\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/g)].map(
        (m) => m.slice(1).join(','),
      );
      // Only vec3 literals made purely of numbers are colours (the rest are directions); each must be
      // the near-white core or the unit axis, never an amber or red.
      expect(lits.filter((v) => v !== '1.0,0.97,0.92' && v !== '0.0,0.0,1.0')).toEqual([]);
      expect(FRAG).toContain('vec3(1.0)');
      expect(FRAG).not.toMatch(/#[0-9a-f]{3,6}b/i);
    });
  });

  it('a context restored in time recompiles and re-uploads the same table, with no fallback', () => {
    const { gl } = fakeGl();
    const { onFallback } = mount(gl);
    const up = gl.texImage2D as ReturnType<typeof vi.fn>;
    const first = up.mock.calls[0]![8];
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    vi.advanceTimersByTime(2000);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    vi.advanceTimersByTime(5000);
    expect(onFallback).not.toHaveBeenCalled();
    expect(gl.createProgram).toHaveBeenCalledTimes(2);
    expect(up).toHaveBeenCalledTimes(2);
    expect(up.mock.calls[1]![8]).toBe(first);
    expect(vi.mocked(buildLensTable).mock.calls.length).toBeLessThanOrEqual(1); // cached per page
    expect(loop.redraw).toHaveBeenCalled();
  });

  it('release() stops the loop, observers and listeners, and loses the context', () => {
    const { gl, lose } = fakeGl();
    const { handle, onFallback } = mount(gl);
    const rm = vi.spyOn(canvas, 'removeEventListener');
    const disc = vi.spyOn(MutationObserver.prototype, 'disconnect');
    handle.release();
    expect(loop.release).toHaveBeenCalledOnce();
    expect(roDisconnect).toHaveBeenCalled();
    expect(disc).toHaveBeenCalled();
    expect(rm.mock.calls.map((c) => c[0]).sort()).toEqual([
      'webglcontextlost',
      'webglcontextrestored',
    ]);
    expect(lose.loseContext).toHaveBeenCalledOnce();
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    vi.advanceTimersByTime(5000);
    expect(onFallback).not.toHaveBeenCalled();
  });
});

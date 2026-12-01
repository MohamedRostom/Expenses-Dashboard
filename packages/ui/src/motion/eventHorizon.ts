/** WebGL 2 renderer for the Event horizon background (spec 007). Lazy chunk: imported only by BackgroundMotion.vue. */
import { FRAG, VERT } from './eventHorizon.glsl';
import { LENS, buildLensTable, epochs } from './lens';
import { createLoop, type Loop } from './loop';

/** Hole centre at 50 % across and 42 % down; units per drawing-buffer pixel = discOuter / (minFraction * min(w, h)). */
export const FRAMING = { cx: 0.5, cyFromTop: 0.42, minFraction: 0.38, discOuter: 12 } as const;

const LOST_GRACE_MS = 3000;
let table: Float32Array | undefined; // traced once per page

function parseTint(): [number, number, number] {
  const hex = getComputedStyle(document.documentElement).getPropertyValue('--motion-tint').trim();
  const m = /^#([0-9a-f]{6})$/i.exec(hex) ?? /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(hex);
  if (!m) return [0.5, 0.5, 0.5];
  const h =
    m.length === 2
      ? m[1]!
      : m
          .slice(1)
          .map((c) => c + c)
          .join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

export function startEventHorizon(
  canvas: HTMLCanvasElement,
  { onFallback }: { onFallback(): void },
): { release(): void } {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'low-power',
  }) as WebGL2RenderingContext | null;
  if (!gl) {
    onFallback();
    return { release() {} };
  }

  let program: WebGLProgram | null = null;
  let tex: WebGLTexture | null = null;
  // eslint-disable-next-line prefer-const -- assigned once below; callbacks made earlier (and createLoop's own setScale) read it
  let loop: Loop | undefined;
  let scale = 0.5;
  let lostTimer: ReturnType<typeof setTimeout> | undefined;
  let lost = false;
  let released = false;
  let tint = parseTint();
  const loc: Record<string, WebGLUniformLocation | null> = {};

  const compile = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };

  /** Compile, link and upload; false on any failure. */
  function setup(): boolean {
    const vs = compile(gl!.VERTEX_SHADER, VERT);
    const fs = compile(gl!.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return false;
    program = gl!.createProgram()!;
    gl!.attachShader(program, vs);
    gl!.attachShader(program, fs);
    gl!.linkProgram(program);
    if (!gl!.getProgramParameter(program, gl!.LINK_STATUS)) return false;
    gl!.deleteShader(vs);
    gl!.deleteShader(fs);
    gl!.useProgram(program);
    for (const n of ['uLens', 'uRes', 'uUnitsPerPx', 'uTint', 'uPhase', 'uWeight', 'uOffset'])
      loc[n] = gl!.getUniformLocation(program, n);
    table ??= buildLensTable();
    tex = gl!.createTexture();
    gl!.bindTexture(gl!.TEXTURE_2D, tex);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.R16F, LENS.nB, LENS.nPsi, 0, gl!.RED, gl!.FLOAT, table);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
    gl!.uniform1i(loc.uLens!, 0);
    return true;
  }

  function resize() {
    const w = Math.max(1, Math.round(canvas.clientWidth * scale));
    const h = Math.max(1, Math.round(canvas.clientHeight * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    gl!.viewport(0, 0, w, h);
  }

  function draw(t: number) {
    if (lost || !program) return;
    const g = gl!;
    const w = canvas.width;
    const h = canvas.height;
    const e = epochs(t);
    g.uniform2f(loc.uRes!, w, h);
    g.uniform1f(loc.uUnitsPerPx!, FRAMING.discOuter / (FRAMING.minFraction * Math.min(w, h)));
    g.uniform3f(loc.uTint!, ...tint);
    g.uniform2f(loc.uPhase!, e.phase[0], e.phase[1]);
    g.uniform2f(loc.uWeight!, e.weight[0], e.weight[1]);
    g.uniform2f(loc.uOffset!, e.offset[0], e.offset[1]);
    g.clearColor(0, 0, 0, 0);
    g.clear(g.COLOR_BUFFER_BIT);
    g.drawArrays(g.TRIANGLES, 0, 3);
  }

  function freeGl() {
    if (program) gl!.deleteProgram(program);
    if (tex) gl!.deleteTexture(tex);
    program = null;
    tex = null;
  }

  const ro = new ResizeObserver(() => {
    resize();
    loop?.redraw();
  });
  const mo = new MutationObserver(() => {
    tint = parseTint();
    loop?.redraw();
  });
  const onLost = (ev: Event) => {
    ev.preventDefault();
    lost = true;
    freeGl();
    clearTimeout(lostTimer);
    lostTimer = setTimeout(() => {
      release();
      onFallback();
    }, LOST_GRACE_MS);
  };
  const onRestored = () => {
    clearTimeout(lostTimer);
    lostTimer = undefined;
    if (!setup()) {
      release();
      onFallback();
      return;
    }
    lost = false;
    resize();
    loop?.redraw();
  };

  if (!setup()) {
    freeGl();
    onFallback();
    return { release() {} };
  }

  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  loop = createLoop({
    draw,
    setScale(s) {
      scale = s;
      resize();
    },
  });
  ro.observe(canvas);

  function release() {
    if (released) return;
    released = true;
    clearTimeout(lostTimer);
    loop?.release();
    ro.disconnect();
    mo.disconnect();
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
    freeGl();
    gl!.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return { release };
}

/** WebGL 2 renderer for the Event horizon background (spec 007). Lazy chunk: imported only by BackgroundMotion.vue. */
import { FRAG, VERT } from './eventHorizon.glsl';
import { LENS, buildLensTableAsync, clumpAngles, epochs } from './lens';
import { createLoop, type Loop } from './loop';

/** Hole centre at 50 % across and 42 % down; units per drawing-buffer pixel = discOuter / (minFraction * min(w, h)). */
export const FRAMING = { cx: 0.5, cyFromTop: 0.42, minFraction: 0.38, discOuter: 12 } as const;

const LOST_GRACE_MS = 3000;
let table: Promise<Float32Array> | undefined; // traced once per page, in batches, off the critical path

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
  let loop: Loop | undefined;
  let scale = 0.5;
  let lostTimer: ReturnType<typeof setTimeout> | undefined;
  let lost = false;
  let released = false;
  let tint = parseTint();
  const loc: Record<string, WebGLUniformLocation | null> = {};

  let epoch = 0; // bumped by release and context loss: an async setup from an older epoch stops quietly

  /** Compile, link and upload; false on any failure. Compiling starts at once and overlaps the table build;
   * with KHR_parallel_shader_compile the status is not read (which would block) until the driver is done. */
  async function setup(): Promise<boolean> {
    const mine = ++epoch;
    const g = gl!;
    const tablePromise = (table ??= buildLensTableAsync());
    const make = (type: number, src: string) => {
      const sh = g.createShader(type)!;
      g.shaderSource(sh, src);
      g.compileShader(sh);
      return sh;
    };
    const vs = make(g.VERTEX_SHADER, VERT);
    const fs = make(g.FRAGMENT_SHADER, FRAG);
    const prog = g.createProgram()!;
    g.attachShader(prog, vs);
    g.attachShader(prog, fs);
    g.linkProgram(prog);
    program = prog;
    const ext = g.getExtension('KHR_parallel_shader_compile');
    if (ext)
      while (epoch === mine && !g.getProgramParameter(prog, ext.COMPLETION_STATUS_KHR))
        await new Promise((r) => requestAnimationFrame(r));
    const t = await tablePromise;
    if (epoch !== mine) return true; // released or context lost meanwhile: nothing more to do, nothing to report
    if (
      !g.getShaderParameter(vs, g.COMPILE_STATUS) ||
      !g.getShaderParameter(fs, g.COMPILE_STATUS) ||
      !g.getProgramParameter(prog, g.LINK_STATUS)
    )
      return false;
    g.deleteShader(vs);
    g.deleteShader(fs);
    g.useProgram(prog);
    for (const n of [
      'uLens',
      'uRes',
      'uUnitsPerPx',
      'uTint',
      'uPhase',
      'uWeight',
      'uOffset',
      'uClump',
    ])
      loc[n] = g.getUniformLocation(prog, n);
    tex = g.createTexture();
    g.bindTexture(g.TEXTURE_2D, tex);
    g.texImage2D(g.TEXTURE_2D, 0, g.R16F, LENS.nB, LENS.nPsi, 0, g.RED, g.FLOAT, t);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    g.uniform1i(loc.uLens!, 0);
    return true;
  }

  /** Sizes the drawing buffer; true when it changed (which clears the canvas). */
  function resize(): boolean {
    const w = Math.max(1, Math.round(canvas.clientWidth * scale));
    const h = Math.max(1, Math.round(canvas.clientHeight * scale));
    const changed = canvas.width !== w || canvas.height !== h;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    gl!.viewport(0, 0, w, h);
    return changed;
  }

  function draw(t: number) {
    if (lost || !program) return;
    const g = gl!;
    const w = canvas.width;
    const h = canvas.height;
    const e = epochs(t);
    g.uniform2f(loc.uRes!, w, h);
    g.uniform1f(loc.uUnitsPerPx!, FRAMING.discOuter / (FRAMING.minFraction * Math.min(w, h)));
    g.uniform3f(loc.uClump!, ...clumpAngles(t));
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

  // Its first callback reports the size createLoop already set; only a real change needs a redraw,
  // so a start under a stop condition draws its one still frame once (FR-008).
  const ro = new ResizeObserver(() => {
    if (resize()) loop?.redraw();
  });
  const mo = new MutationObserver(() => {
    tint = parseTint();
    loop?.redraw();
  });
  const onLost = (ev: Event) => {
    ev.preventDefault();
    lost = true;
    epoch++;
    freeGl();
    clearTimeout(lostTimer);
    lostTimer = setTimeout(() => {
      release();
      onFallback();
    }, LOST_GRACE_MS);
  };
  function startLoop() {
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    loop = createLoop({
      draw,
      setScale(s) {
        scale = s;
        resize();
      },
    });
    ro.observe(canvas);
  }
  const onRestored = async () => {
    clearTimeout(lostTimer);
    lostTimer = undefined;
    const mine = epoch + 1; // setup() will take this epoch
    const ok = await setup();
    if (epoch !== mine) return;
    if (!ok) {
      release();
      onFallback();
      return;
    }
    lost = false;
    if (loop) {
      resize();
      loop.redraw();
    } else startLoop(); // context lost before the first setup finished
  };

  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  void setup().then((ok) => {
    if (released || lost || loop) return;
    if (!ok) {
      release();
      onFallback();
      return;
    }
    startLoop();
  });

  function release() {
    if (released) return;
    released = true;
    epoch++;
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

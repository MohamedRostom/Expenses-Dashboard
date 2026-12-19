export interface LoopOptions {
  /** t = seconds of motion so far; 0 is the still frame. */
  draw(t: number): void;
  /** The renderer resizes its drawing buffer (0.5, then 0.35). */
  setScale(scale: number): void;
  root?: HTMLElement;
  now?: () => number;
  raf?: (cb: FrameRequestCallback) => number;
  caf?: (id: number) => void;
}

export interface Loop {
  redraw(): void;
  release(): void;
}

const MIN_GAP = 29; // ms; a 60 Hz display gets every second frame
const LATE_GAP = 50; // ms between draws that counts as late
const RESUME_GAP = 1000; // ms; a longer gap between draws is a resume
const WINDOW = 2000; // ms of moving per lateness check
const LATE_SHARE = 0.1;

export function createLoop(opts: LoopOptions): Loop {
  const root = opts.root ?? document.documentElement;
  const now = opts.now ?? (() => performance.now());
  const raf = opts.raf ?? ((cb) => window.requestAnimationFrame(cb));
  const caf = opts.caf ?? ((id) => window.cancelAnimationFrame(id));
  const rm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const rd = window.matchMedia('(prefers-reduced-data: reduce)');
  const fc = window.matchMedia('(forced-colors: active)'); // the layer is display: none then

  let t = 0; // seconds spent moving
  let drawnT: number | null = null;
  let moving = false;
  let dead = false;
  let id: number | null = null;
  let mark = 0; // clock at the last t accounting
  let lastDraw: number | null = null;
  let lastGap: number | null = null;
  let winStart = 0;
  let winDraws = 0;
  let winLate = 0;
  let scale = 0.5;

  const reduced = () => rm.matches || rd.matches;
  const stillT = () => (reduced() ? 0 : t);
  const draw = (v: number) => {
    drawnT = v;
    opts.draw(v);
  };
  const cancel = () => {
    if (id !== null) caf(id);
    id = null;
  };

  function tick() {
    id = raf(tick);
    const n = now();
    if (lastDraw !== null && n - lastDraw < MIN_GAP) return;
    t += (n - mark) / 1000;
    mark = n;
    if (lastDraw === null) {
      winStart = n;
      winDraws = winLate = 0;
    } else {
      const gap = n - lastDraw;
      if (gap > RESUME_GAP && lastGap !== null && lastGap <= LATE_GAP) {
        // System sleep or a clock jump after on-time drawing: a resume, not lateness; the window
        // starts over. Without on-time drawing just before, a long gap is a slow device: late.
        winStart = n;
        winDraws = winLate = 0;
      } else if (gap > LATE_GAP) winLate++;
      lastGap = gap;
    }
    winDraws++;
    lastDraw = n;
    draw(t);
    if (n - winStart >= WINDOW) {
      if (winLate > winDraws * LATE_SHARE) {
        if (scale > 0.35) {
          scale = 0.35;
          opts.setScale(scale);
          draw(t); // resizing the buffer cleared it: this frame again, at the new size
        } else {
          dead = true;
          moving = false;
          cancel();
          return;
        }
      }
      winStart = n;
      winDraws = winLate = 0;
    }
  }

  function update() {
    // A loop that gave up stays still for good but still settles on the right frame.
    const still =
      dead ||
      root.hasAttribute('data-motion-paused') ||
      reduced() ||
      fc.matches ||
      document.visibilityState === 'hidden';
    if (still) {
      if (moving) {
        t += (now() - mark) / 1000;
        moving = false;
        cancel();
      }
      if (drawnT !== stillT()) draw(stillT());
    } else if (!moving) {
      moving = true;
      mark = now();
      lastDraw = null;
      lastGap = null;
      id = raf(tick);
    }
  }

  const mo = new MutationObserver(update);
  mo.observe(root, { attributes: true, attributeFilter: ['data-motion-paused'] });
  rm.addEventListener('change', update);
  rd.addEventListener('change', update);
  fc.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);

  opts.setScale(scale);
  update();

  return {
    redraw() {
      if (!moving) draw(stillT());
    },
    release() {
      cancel();
      moving = false;
      mo.disconnect();
      rm.removeEventListener('change', update);
      rd.removeEventListener('change', update);
      fc.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
    },
  };
}

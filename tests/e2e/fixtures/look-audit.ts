/**
 * The audit every dashboard design must pass (spec 2027-01-01), run on the screen as it stands.
 * It returns one line per finding, so an empty array is a pass:
 *
 *   hidden    text or a control that the default look shows and the design does not, or shows only
 *             in part (a name squeezed to an ellipsis)
 *   overlap   two panels lie on each other
 *   spill     text outside its panel, or cut off by something that does not mean to cut it
 *   offscreen text outside the viewport
 *   scroll    the page scrolls sideways
 *   covered   text with something else drawn over it
 *   contrast  text under 4.5:1 against the pixels really behind it; text on the bare ground is also
 *             held to every ground stop, because the ground moves with the window
 *   target    a control under 44 px, below 1024 px wide; under a design, only one that the default
 *             look does not draw just as small
 *
 * With a dialog or a menu open only that is read: the rest is behind it.
 */
import type { Page } from '@playwright/test';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Run {
  what: string;
  rgba: number[];
  boxes: Box[];
  grounds: number[][];
}

const HIDE_TEXT = `*, *::before, *::after, *::placeholder {
  -webkit-text-fill-color: transparent !important; text-shadow: none !important;
  text-decoration-color: transparent !important; transition: none !important; }`;

/** Waits for a frame, then for every animation that ends. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => done(null)));
    await frame();
    await frame();
    const ending = document
      .getAnimations()
      .filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
    await Promise.race([
      Promise.allSettled(ending.map((a) => a.finished)),
      new Promise((done) => setTimeout(done, 3000)),
    ]);
  });
}

/** Runs in the page. Reads the visible text and controls, and what the geometry says is wrong. */
function read(compare: boolean) {
  const W = document.documentElement.clientWidth;
  const out: string[] = [];
  const show = (e: Element) =>
    `${e.tagName.toLowerCase()}${e.classList[0] ? `.${e.classList[0]}` : ''}`;
  const shown = (e: Element) => {
    if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    for (let n: Element | null = e; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.clipPath.startsWith('inset(50%')) return false; // for screen readers only
    }
    return true;
  };
  const openDialog = [...document.querySelectorAll('dialog[open], [aria-modal="true"]')].filter(
    (e) => shown(e),
  );
  const openMenu = [...document.querySelectorAll('[role="menu"], [role="listbox"]')].filter((e) =>
    shown(e),
  );
  const root: Element = openDialog.at(-1) ?? openMenu.at(-1) ?? document.body;

  const texts: string[] = [];
  const runs: {
    what: string;
    rgba: number[];
    boxes: { x: number; y: number; w: number; h: number }[];
    grounds: number[][];
  }[] = [];
  const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
  const rgba = (colour: string) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = colour;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return [r!, g!, b!, a! / 255];
  };

  // A see-through control laid over a word (a checkbox's touch area) hides nothing.
  const paints = (e: Element) => {
    const s = getComputedStyle(e);
    return (
      Number(s.opacity) > 0 &&
      (e.matches('img, svg, svg *, canvas') ||
        !!e.textContent?.trim() ||
        s.backgroundImage !== 'none' ||
        rgba(s.backgroundColor)[3]! > 0)
    );
  };

  // The ground's stops, read where they are declared.
  const grounds: number[][] = [];
  const host = [...document.querySelectorAll('body *')].find((e) =>
    getComputedStyle(e).getPropertyValue('--ground-s1'),
  );
  if (host) {
    const probe = document.createElement('i');
    host.append(probe);
    for (let i = 1; i <= 5; i += 1) {
      probe.style.backgroundColor = `var(--ground-s${i})`;
      const stop = rgba(getComputedStyle(probe).backgroundColor);
      if (stop[3]) grounds.push(stop);
    }
    probe.remove();
  }
  const bare = (e: Element) => {
    for (let n: Element | null = e; n && n !== document.body; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundImage !== 'none' || rgba(s.backgroundColor)[3]! > 0) return false;
    }
    return true;
  };

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent!.replace(/\s+/g, ' ').trim();
    const el = node.parentElement!;
    if (!text || el.closest('option, script, style, noscript') || !shown(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
    if (rects.length === 0) continue;
    // A name the design has squeezed into "Paper…" is a name it hid.
    let short = false;
    for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
      const s = getComputedStyle(n);
      short ||=
        (s.textOverflow === 'ellipsis' && n.scrollWidth > n.clientWidth + 1) ||
        (s.getPropertyValue('-webkit-line-clamp') !== 'none' &&
          n.scrollHeight > n.clientHeight + 1);
    }
    texts.push(short ? `${text} (cut short)` : text);
    const what = `${show(el)} "${text.slice(0, 24)}"`;
    const panel = el.closest('.surface, [data-panel], dialog, [role="menu"]');
    const frame = panel?.getBoundingClientRect();
    const boxes: { x: number; y: number; w: number; h: number }[] = [];
    for (const rect of rects) {
      let { left, right, top, bottom } = rect;
      let cut = false;
      for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        const c = n.getBoundingClientRect();
        const meant =
          s.textOverflow === 'ellipsis' ||
          s.getPropertyValue('-webkit-line-clamp') !== 'none' ||
          /auto|scroll/.test(`${s.overflowX} ${s.overflowY}`);
        if (
          !meant &&
          (left < c.left - 1 || right > c.right + 1 || top < c.top - 2 || bottom > c.bottom + 2)
        )
          cut = true;
        left = Math.max(left, c.left);
        right = Math.min(right, c.right);
        top = Math.max(top, c.top);
        bottom = Math.min(bottom, c.bottom);
      }
      if (cut) out.push(`spill ${what} is cut off`);
      if (right - left <= 1 || bottom - top <= 1) continue; // scrolled out of its list
      if (frame && (left < frame.left - 1 || right > frame.right + 1))
        out.push(`spill ${what} leaves ${show(panel!)}`);
      if (left < -0.5 || right > W + 0.5) out.push(`offscreen ${what}`);
      const over = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      if (over && !el.contains(over) && !over.contains(el) && paints(over))
        out.push(`covered ${what} by ${show(over)}`);
      boxes.push({ x: left, y: top + scrollY, w: right - left, h: bottom - top });
    }
    if (!el.closest(':disabled, [aria-disabled="true"]')) {
      const s = getComputedStyle(el);
      const colour = rgba(s.color);
      for (let n: Element | null = el; n; n = n.parentElement)
        colour[3]! *= Number(getComputedStyle(n).opacity);
      runs.push({ what, rgba: colour, boxes, grounds: bare(el) ? grounds : [] });
    }
  }

  const controls: string[] = [];
  const small: { name: string; w: number; h: number; line: string }[] = [];
  const selector =
    'a[href], button, input, select, textarea, summary, [role="button"], [role="tab"], ' +
    '[role="menuitem"], [role="radio"], [role="checkbox"]';
  for (const control of root.querySelectorAll(selector)) {
    // A native box drawn invisible is the target itself; its shape is its label's.
    const e = control.matches('input[type="radio"], input[type="checkbox"]')
      ? (control.closest('label') ?? control)
      : control;
    if (!e.checkVisibility({ visibilityProperty: true })) continue;
    const r = e.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue;
    const name = `${show(control)} "${(
      control.getAttribute('aria-label') ??
      control.textContent ??
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 24)}"`;
    controls.push(name);
    const inline = getComputedStyle(e).display === 'inline' && e.closest('p, li, small, span');
    const off = r.right <= 0 || r.bottom <= 0; // the skip link, until it is focused
    if (innerWidth < 1024 && !inline && !off && (r.width < 43.5 || r.height < 43.5))
      small.push({
        name,
        w: r.width,
        h: r.height,
        line: `target ${name} is ${Math.round(r.width)}x${Math.round(r.height)}`,
      });
  }
  if (!compare) {
    const panels = [...root.querySelectorAll('.surface, [data-panel]')].filter(
      (e) => shown(e) && e.getBoundingClientRect().width > 0 && !e.closest('[role="menu"], dialog'),
    );
    for (let i = 0; i < panels.length; i += 1)
      for (let j = i + 1; j < panels.length; j += 1) {
        const [a, b] = [panels[i]!, panels[j]!];
        if (a.contains(b) || b.contains(a)) continue;
        const [p, q] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
        if (
          Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 &&
          Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1
        )
          out.push(`overlap ${show(a)} and ${show(b)}`);
      }
    if (document.documentElement.scrollWidth > W)
      out.push(`scroll the page is ${document.documentElement.scrollWidth}px wide in ${W}px`);
  }
  return { out, texts, controls, small, runs };
}

/** Runs in the page: each run against the pixels of `shot`, which was taken with no text. */
async function contrast({ shot, runs }: { shot: string; runs: Run[] }) {
  const bytes = Uint8Array.from(atob(shot), (c) => c.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d', {
    willReadFrequently: true,
  })!;
  canvas.drawImage(image, 0, 0);
  const light = (c: number[]) => {
    const f = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!);
  };
  const ratio = (fg: number[], bg: number[]) => {
    const mixed = [0, 1, 2].map((i) => fg[i]! * fg[3]! + bg[i]! * (1 - fg[3]!));
    const [a, b] = [light(mixed), light(bg)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  const out: string[] = [];
  for (const run of runs) {
    const seen: number[] = [];
    for (const box of run.boxes) {
      const x = Math.max(0, Math.floor(box.x + 1));
      const y = Math.max(0, Math.floor(box.y + box.h * 0.2));
      const w = Math.min(image.width - x, Math.ceil(box.w - 2));
      const h = Math.min(image.height - y, Math.ceil(box.h * 0.6));
      if (w < 1 || h < 1) continue;
      const { data } = canvas.getImageData(x, y, w, h);
      for (let row = 0; row < h; row += 3)
        for (let col = 0; col < w; col += 3) {
          const i = (row * w + col) * 4;
          seen.push(ratio(run.rgba, [data[i]!, data[i + 1]!, data[i + 2]!]));
        }
    }
    if (seen.length === 0) continue;
    // The 5th percentile: a hairline or a tick mark crossing a word is not its background.
    seen.sort((a, b) => a - b);
    const worst = Math.min(
      seen[Math.floor(seen.length * 0.05)]!,
      ...run.grounds.map((g) => ratio(run.rgba, g)),
    );
    if (worst < 4.5) out.push(`contrast ${worst.toFixed(2)} ${run.what}`);
  }
  return out;
}

export async function auditLook(page: Page): Promise<string[]> {
  const size = page.viewportSize()!;
  await page.evaluate(() => scrollTo(0, 0));
  await settle(page);
  // The whole page in one window, so nothing is off screen and the fixed bars sit clear of it.
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: size.width, height: Math.max(size.height, height) });
  try {
    await settle(page);
    const design = await page.evaluate(() => document.documentElement.getAttribute('data-design'));
    let plain: Awaited<ReturnType<typeof read>> | undefined;
    if (design) {
      await page.evaluate(() => document.documentElement.removeAttribute('data-design'));
      await settle(page);
      plain = await page.evaluate(read, true);
      await page.evaluate((d) => document.documentElement.setAttribute('data-design', d), design);
      await settle(page);
    }
    const seen = await page.evaluate(read, false);
    const out = [...seen.out];
    const before = [...(plain?.small ?? [])];
    for (const t of seen.small) {
      const at = before.findIndex((p) => p.name === t.name && p.w <= t.w + 1 && p.h <= t.h + 1);
      if (at < 0) out.push(t.line);
      else before.splice(at, 1);
    }
    for (const kind of plain ? (['texts', 'controls'] as const) : []) {
      const left = [...seen[kind]];
      // Whole ones first, so that a whole copy is never spent on a cut one.
      const cut = (t: string) => Number(t.endsWith(' (cut short)'));
      for (const item of [...plain![kind]].sort((a, b) => cut(a) - cut(b))) {
        const whole = item.replace(/ \(cut short\)$/, '');
        let at = left.indexOf(whole);
        if (at < 0 && cut(item)) at = left.indexOf(item);
        if (at < 0) out.push(`hidden ${whole}`);
        else left.splice(at, 1);
      }
    }
    const hide = await page.addStyleTag({ content: HIDE_TEXT });
    const shot = await page.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css' });
    await hide.evaluate((e) => (e as Element).remove());
    out.push(
      ...(await page.evaluate(contrast, { shot: shot.toString('base64'), runs: seen.runs })),
    );
    return [...new Set(out)];
  } finally {
    await page.setViewportSize(size);
  }
}

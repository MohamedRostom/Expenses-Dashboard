/**
 * The audit every dashboard design must pass (spec 2027-01-01), run on the screen as it stands.
 * It returns one line per finding, so an empty array is a pass:
 *
 *   hidden    text (field values, placeholders and the selected option too), a control or a graphic
 *             that the default look shows and the design does not, or shows only in part (a name
 *             squeezed to an ellipsis), or a scrolling box that the default look did not need
 *   overlap   two panels lie on each other
 *   spill     text outside its panel, or cut off by something that does not mean to cut it
 *   offscreen text outside the viewport
 *   scroll    the page scrolls sideways
 *   covered   text with something else drawn over it, or that leaves no pixel of its own
 *   contrast  text under 4.5:1 against the pixels really behind it; text on the bare ground is also
 *             held to every ground stop, because the ground moves with the window
 *   target    a control under 44 px, below 1024 px wide; under a design, only one that the default
 *             look does not draw just as small
 *   graphic   a bar's fill under 3:1 against what is round its track, or an input, select or button
 *             whose edge or fill is under 3:1 against the surface; under a design, only one that the
 *             default look does not draw just as faint
 *   ground    there are no ground stops to hold bare text to
 *   split     a number broken across two lines
 *   broken    a word broken across two lines, under a design, where the default look keeps it whole
 *
 * Under forced colours the palette is the system's, so contrast and bar fills are not read; field
 * edges and the selected nav item must show instead, whatever the default look does.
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
  /** A field's own text, which only the browser paints. */
  field?: boolean;
}
/** A shape to be told apart from what is round it: a control's edge, or a bar's fill. */
interface Mark {
  name: string;
  box: Box;
  /** Whether it paints an edge or a fill of its own: a text button that has none has none to see. */
  own: boolean;
  /** A fill's track: what is round this is what the fill must stand out from. */
  track?: Box;
}

const HIDE_TEXT = `*, *::before, *::after, *::placeholder {
  -webkit-text-fill-color: transparent !important; text-shadow: none !important;
  text-decoration-color: transparent !important; transition: none !important;
  caret-color: transparent !important; }
  svg text, svg tspan { fill: transparent !important; stroke: transparent !important; }`;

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
  const words: string[] = [];
  const runs: Run[] = [];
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
  if (grounds.length === 0) out.push('ground no --ground-s1 to read');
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
    if (!text || el.closest('option, textarea, script, style, noscript') || !shown(el)) continue;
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
    const wraps = (match: RegExpExecArray) => {
      const part = document.createRange();
      part.setStart(node, match.index);
      part.setEnd(node, match.index + match[0].length);
      const lines = [...part.getClientRects()].filter((r) => r.width > 0);
      return lines.some((r) => r.top > lines[0]!.top + lines[0]!.height / 2);
    };
    // A figure may wrap at a space, never inside its digits.
    for (const number of node.textContent!.matchAll(/\d+(?:[.,]\d+)+/g))
      if (wraps(number)) out.push(`split ${what} breaks inside ${number[0]}`);
    // A word may move to the next line whole; whether it may break is the default look's to say.
    for (const word of node.textContent!.matchAll(/\p{L}{2,}/gu))
      if (wraps(word)) words.push(`${show(el)} "${word[0]}"`);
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
      // Mostly so: what shows at the edge of the box may be the blank part of the line.
      if (!cut && bottom - top < rect.height / 2) continue;
      if (bottom + scrollY <= 0) continue; // the skip link, until it is focused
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

  const name = (e: Element) =>
    `${show(e)} "${(
      e.getAttribute('aria-label') ??
      (e.matches('input, select, textarea')
        ? (e.getAttribute('placeholder') ?? e.getAttribute('name') ?? e.getAttribute('type'))
        : e.textContent) ??
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 24)}"`;
  const box = (e: Element): Box => {
    const r = e.getBoundingClientRect();
    return { x: r.left, y: r.top + scrollY, w: r.width, h: r.height };
  };

  // What a field shows is text too: its value, its placeholder or the option picked.
  const typed = ['text', 'search', 'email', 'password', 'number', 'date', 'month', 'time', 'tel'];
  for (const e of root.querySelectorAll('input, textarea, select')) {
    const field = e as HTMLInputElement;
    if (e.matches('input') && ![...typed, 'url'].includes(field.type)) continue;
    const picked = (e as HTMLSelectElement).selectedOptions?.[0];
    const empty = !picked && !field.value;
    const text = (picked ? picked.text : field.value || field.placeholder || '').trim();
    if (!text || !shown(e)) continue;
    const s = getComputedStyle(e);
    const side = (a: string, b: string) =>
      parseFloat(s.getPropertyValue(a)) + parseFloat(s.getPropertyValue(b));
    const r = e.getBoundingClientRect();
    const left = r.left + side('border-left-width', 'padding-left');
    const room =
      r.width -
      side('border-left-width', 'border-right-width') -
      side('padding-left', 'padding-right');
    canvas.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const wide = canvas.measureText(text).width;
    const short = !['date', 'month', 'time'].includes(field.type) && wide > room + 1;
    texts.push(short ? `${text} (cut short)` : text);
    const own = empty ? getComputedStyle(e, '::placeholder') : s;
    const colour = rgba(own.color);
    if (empty) colour[3]! *= Number(own.opacity);
    for (let n: Element | null = e; n; n = n.parentElement)
      colour[3]! *= Number(getComputedStyle(n).opacity);
    const w = Math.max(0, Math.min(room, wide));
    const x = /right|end/.test(s.textAlign) ? left + room - w : left;
    if (!e.closest(':disabled, [aria-disabled="true"]'))
      runs.push({
        what: `${show(e)} "${text.slice(0, 24)}"`,
        rgba: colour,
        boxes: [{ x, y: r.top + scrollY, w, h: r.height }],
        grounds: [],
        field: true,
      });
  }

  // Pictures, bars, ticks and dials. An icon that only decorates a button with words on it may go.
  const worded = (b: Element) => {
    const inside = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    for (let n = inside.nextNode(); n; n = inside.nextNode())
      if (n.textContent!.trim() && shown(n.parentElement!)) return true;
    return false;
  };
  const graphics: string[] = [];
  const parts = ['bar', 'fill', 'track', 'tick', 'dial', 'lamp'];
  const graphic = `svg, img, [role="img"], [role="meter"], [role="progressbar"], svg [class], ${parts
    .map((p) => `[class*="-${p}"]`)
    .join(', ')}`;
  for (const e of root.querySelectorAll(graphic)) {
    const button = e.closest('button');
    if (button && e.closest('svg[aria-hidden="true"]') && worded(button)) continue;
    const r = e.getBoundingClientRect();
    // A line (a tick) has no width of its own; anything else that has lost a side is gone.
    const flat = e.tagName === 'line' ? Math.max(r.width, r.height) : Math.min(r.width, r.height);
    if (flat <= 0.5 || !shown(e)) continue;
    const label = e.getAttribute('aria-label') ?? e.getAttribute('alt');
    const kind = e.tagName.toLowerCase();
    graphics.push(
      `graphic ${label ? `${kind} "${label}"` : e.classList[0] ? `${kind}.${e.classList[0]}` : kind}`,
    );
  }

  const scrollers = [root, ...root.querySelectorAll('*')]
    .filter((e) => {
      const s = getComputedStyle(e);
      return (
        e !== document.body &&
        ((/auto|scroll/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) ||
          (/auto|scroll/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1)) &&
        shown(e)
      );
    })
    .map((e) => {
      const widget = e.closest('[data-widget-id]')?.getAttribute('data-widget-id');
      return `scroll box ${show(e)}${widget ? ` of ${widget}` : ''}`;
    });

  const marks: Mark[] = [];
  const onTop = (e: Element) => {
    const r = e.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !hit || e.contains(hit) || hit.contains(e);
  };
  for (const e of root.querySelectorAll('input, select, textarea, button')) {
    if (e.matches(':disabled, [aria-disabled="true"]')) continue;
    if (e.matches('[type="checkbox"], [type="radio"], [type="range"], [type="hidden"]')) continue;
    const b = box(e);
    const s = getComputedStyle(e);
    const p = s as unknown as Record<string, string>;
    const own =
      rgba(s.backgroundColor)[3]! > 0 ||
      s.backgroundImage !== 'none' ||
      s.boxShadow !== 'none' ||
      ['Top', 'Right', 'Bottom', 'Left'].some(
        (side) =>
          parseFloat(p[`border${side}Width`]!) > 0 && rgba(p[`border${side}Color`]!)[3]! > 0,
      );
    if (b.w > 4 && b.h > 4 && shown(e) && onTop(e)) marks.push({ name: name(e), box: b, own });
  }
  for (const e of root.querySelectorAll('[class*="-fill"]')) {
    // Not `--filled` or `--fill`, which say how a whole block or column is laid out.
    if (![...e.classList].some((c) => /[^-]-fill(-critical)?$/.test(c))) continue;
    // World clock's daytime stretch, in the fixed sun colour (DESIGN.md, The Weather Colours): it is
    // the same on every row, and the knob and the time written beside it say what the bar says.
    if (e.closest('.desk-clock-bar')) continue;
    const b = box(e);
    const host = (e as SVGElement).ownerSVGElement ?? e.parentElement!;
    if (b.w >= 4 && b.h >= 1 && shown(e))
      marks.push({ name: show(e), box: b, own: true, track: box(host) });
  }

  // Forced colours drop fills, so the page you are on needs a mark of its own.
  if (matchMedia('(forced-colors: active)').matches)
    for (const e of root.querySelectorAll('.nav-item[aria-current="page"]')) {
      const b = box(e);
      if (b.w > 4 && b.h > 4 && shown(e) && onTop(e))
        marks.push({ name: `current ${name(e)}`, box: b, own: true });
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
    const called = name(control);
    controls.push(called);
    const inline = getComputedStyle(e).display === 'inline' && e.closest('p, li, small, span');
    const off = r.right <= 0 || r.bottom <= 0; // the skip link, until it is focused
    if (innerWidth < 1024 && !inline && !off && (r.width < 43.5 || r.height < 43.5))
      small.push({
        name: called,
        w: r.width,
        h: r.height,
        line: `target ${called} is ${Math.round(r.width)}x${Math.round(r.height)}`,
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
  return { out, texts, words, controls, graphics, scrollers, small, runs, marks };
}

/**
 * Runs in the page, on pictures of it: `bare` was taken with no text, `lit` with it. Each run of
 * text against what is really behind it, and each mark against what is round it.
 */
async function measure(given: {
  bare: string;
  lit?: string;
  runs: Run[];
  marks: Mark[];
  forced?: boolean;
}) {
  const pixels = async (shot: string) => {
    const bytes = Uint8Array.from(atob(shot), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d', {
      willReadFrequently: true,
    })!;
    canvas.drawImage(image, 0, 0);
    const { data } = canvas.getImageData(0, 0, image.width, image.height);
    const at = (x: number, y: number) => {
      const col = Math.min(image.width - 1, Math.max(0, Math.floor(x)));
      const row = Math.min(image.height - 1, Math.max(0, Math.floor(y)));
      const i = (row * image.width + col) * 4;
      return [data[i]!, data[i + 1]!, data[i + 2]!, 1];
    };
    return { at, w: image.width, h: image.height };
  };
  const bare = await pixels(given.bare);
  const lit = given.lit ? await pixels(given.lit) : undefined;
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
  for (const run of given.runs) {
    const seen: number[] = [];
    // Under forced colours a field's text cannot be taken out of the picture, so it is not asked.
    let drawn = !lit || run.rgba[3] === 0 || (!!given.forced && !!run.field);
    for (const box of run.boxes) {
      const [right, bottom] = [Math.min(bare.w, box.x + box.w), Math.min(bare.h, box.y + box.h)];
      for (let y = Math.max(0, box.y); !drawn && y < bottom; y += 1)
        for (let x = Math.max(0, box.x); !drawn && x < right; x += 1)
          drawn = lit!.at(x, y).some((v, i) => v !== bare.at(x, y)[i]);
      const end = Math.min(bare.h, box.y + box.h * 0.8);
      for (let y = box.y + box.h * 0.2; y < end; y += 3)
        for (let x = box.x + 1; x < right - 1; x += 3) seen.push(ratio(run.rgba, bare.at(x, y)));
    }
    if (seen.length === 0) continue;
    if (!drawn) out.push(`covered ${run.what} draws nothing`);
    // The 5th percentile: a hairline or a tick mark crossing a word is not its background.
    seen.sort((a, b) => a - b);
    const worst = Math.min(
      seen[Math.floor(seen.length * 0.05)]!,
      ...run.grounds.map((g) => ratio(run.rgba, g)),
    );
    if (worst < 4.5) out.push(`contrast ${worst.toFixed(2)} ${run.what}`);
  }

  const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
  const shapes = given.marks.map(({ name, box, track, own }) => {
    const { x, y, w, h } = box;
    if (track) {
      const points = [0.25, 0.5, 0.75].map((t) => {
        const inside = bare.at(x + w * t, y + h / 2);
        return Math.max(
          ratio(inside, bare.at(x + w * t, track.y - 3)),
          ratio(inside, bare.at(x + w * t, track.y + track.h + 2)),
        );
      });
      return { name, own, ratio: middle(points) };
    }
    // Each side: the pixel 3 px outside against the best of the first five inside (edge, then fill).
    const sides = [
      (t: number, d: number) => [x + w * t, y + d],
      (t: number, d: number) => [x + w * t, y + h - 1 - d],
      (t: number, d: number) => [x + d, y + h * t],
      (t: number, d: number) => [x + w - 1 - d, y + h * t],
    ].map((point) =>
      middle(
        [0.3, 0.5, 0.7].map((t) => {
          const [ox, oy] = point(t, -3);
          const outside = bare.at(ox!, oy!);
          return Math.max(
            ...[0, 1, 2, 3, 4].map((d) => {
              const [ix, iy] = point(t, d);
              return ratio(bare.at(ix!, iy!), outside);
            }),
          );
        }),
      ),
    );
    return { name, own, ratio: Math.max(...sides) };
  });
  return { out, shapes };
}

/**
 * Forced colours override a transparent text colour, so there each run of text is wrapped in an
 * invisible box for the picture and unwrapped after it.
 */
async function wrapText(page: Page, on: boolean): Promise<void> {
  await page.evaluate((wrap) => {
    if (!wrap) {
      for (const e of document.querySelectorAll('[data-audit-hidden]'))
        e.replaceWith(...e.childNodes);
      return;
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const texts: Node[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!;
      if (n.textContent!.trim() && !(el instanceof SVGElement) && !el.closest('option, textarea'))
        texts.push(n);
    }
    for (const n of texts) {
      const box = document.createElement('span');
      box.dataset['auditHidden'] = '';
      box.style.cssText = 'all: unset !important; visibility: hidden !important';
      n.parentNode!.insertBefore(box, n);
      box.append(n);
    }
  }, on);
}

/** The page with its text taken out, as the pixels behind it and round its shapes. */
async function picture(page: Page, hidden: boolean): Promise<string> {
  const hide = hidden ? await page.addStyleTag({ content: HIDE_TEXT }) : undefined;
  const wrap = hidden && (await page.evaluate(() => matchMedia('(forced-colors: active)').matches));
  if (wrap) await wrapText(page, true);
  // The protocol's own capture, packed for speed: a full-page PNG per audit is most of its time.
  const cdp = await page.context().newCDPSession(page);
  const { data } = await cdp.send('Page.captureScreenshot', { optimizeForSpeed: true });
  await cdp.detach();
  await hide?.evaluate((e) => (e as Element).remove());
  if (wrap) await wrapText(page, false);
  return data;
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
    const forced = await page.evaluate(() => matchMedia('(forced-colors: active)').matches);
    let plain: Awaited<ReturnType<typeof read>> | undefined;
    let faint: Awaited<ReturnType<typeof measure>>['shapes'] = [];
    if (design) {
      // A row that is shorter in the default look loses its sideways scroll: it is put back after.
      const rows = await page.evaluateHandle(() =>
        [...document.querySelectorAll('*')]
          .filter((e) => e.scrollLeft > 0)
          .map((e) => ({ e, left: e.scrollLeft })),
      );
      await page.evaluate(() => document.documentElement.removeAttribute('data-design'));
      await settle(page);
      plain = await page.evaluate(read, true);
      const bare = await picture(page, true);
      faint = (await page.evaluate(measure, { bare, runs: [], marks: plain.marks })).shapes;
      await page.evaluate((d) => document.documentElement.setAttribute('data-design', d), design);
      await rows.evaluate((kept) => kept.forEach(({ e, left }) => (e.scrollLeft = left)));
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
    const whole = [...(plain?.words ?? [])];
    for (const word of plain ? seen.words : []) {
      const at = whole.indexOf(word);
      if (at < 0) out.push(`broken ${word}`);
      else whole.splice(at, 1);
    }
    const had = [...(plain?.scrollers ?? [])];
    for (const box of plain ? seen.scrollers : []) {
      const at = had.indexOf(box);
      if (at < 0) out.push(`hidden ${box}`);
      else had.splice(at, 1);
    }
    for (const kind of plain ? (['texts', 'controls', 'graphics'] as const) : []) {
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
    const lit = await picture(page, false);
    const bare = await picture(page, true);
    const found = await page.evaluate(measure, {
      bare,
      lit,
      runs: seen.runs,
      marks: seen.marks,
      forced,
    });
    out.push(...found.out);
    for (const shape of found.shapes) {
      if (forced) {
        if (/^(input|select|textarea|current )/.test(shape.name) && shape.ratio < 3)
          out.push(`graphic ${shape.name} ${shape.ratio.toFixed(2)}`);
        continue;
      }
      const at = faint.findIndex((p) => p.name === shape.name);
      const was = at < 0 ? undefined : faint.splice(at, 1)[0]!;
      // Neither look paints it an edge or a fill: a text button, told apart by its words.
      if (!shape.own && !was?.own) continue;
      if (shape.ratio < 3 && !(was && was.ratio <= shape.ratio + 0.1))
        out.push(`graphic ${shape.name} ${shape.ratio.toFixed(2)}`);
    }
    return [...new Set(out)].filter((f) => !forced || !f.startsWith('contrast'));
  } finally {
    await page.setViewportSize(size);
  }
}

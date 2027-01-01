// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
type WidgetT = { kind: string } & Record<string, unknown>;
import { WidgetCause } from '@desk/contracts';
import { formatTradingDay } from '../../utils/format.js';
import PanelFrame from './WidgetFrame.vue';
import source from './WidgetFrame.vue?raw';

const widget = (over: Partial<WidgetT> = {}): WidgetT =>
  ({
    id: 'a',
    kind: 'spend_pace',
    position: 0,
    settings: {},
    state: 'ready',
    asOf: '2026-10-03T12:00:00Z',
    figures: { spentMinor: 1 },
    ...over,
  }) as WidgetT;

async function mount(props: Record<string, unknown>) {
  const events: Record<string, unknown[][]> = {};
  const on =
    (name: string) =>
    (...args: unknown[]) => {
      (events[name] ??= []).push(args);
    };
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp({
    render: () =>
      h(
        PanelFrame,
        {
          widget: widget(),
          index: 1,
          count: 3,
          atLimit: false,
          offline: false,
          onMove: on('move'),
          onStar: on('star'),
          onDuplicate: on('duplicate'),
          onDragStart: on('dragStart'),
          onDragMove: on('dragMove'),
          onDragEnd: on('dragEnd'),
          ...props,
        } as never,
        { default: () => h('p', { class: 'figs' }, 'figures') },
      ),
  });
  app.mount(el);
  await nextTick();
  return { el, events };
}

const btn = (el: HTMLElement, label: string) =>
  [...el.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === label,
  );

describe('WidgetFrame as-of chip (FR-013)', () => {
  afterEach(() => (document.body.innerHTML = ''));
  const chip = (el: HTMLElement) => el.querySelector('.desk-widget-asof')?.textContent ?? null;

  it('a date-only asOf reads as a day, not a clock time', async () => {
    const { el } = await mount({ widget: widget({ asOf: '2026-12-05' }) });
    expect(chip(el)).toContain(formatTradingDay('2026-12-05'));
    expect(chip(el)).not.toContain(':');
  });

  it('a full timestamp still reads as a time', async () => {
    const { el } = await mount({ widget: widget() });
    expect(chip(el)).toMatch(/\d:\d\d/);
  });

  it('no asOf means no chip', async () => {
    const { el } = await mount({ widget: widget({ asOf: undefined }) });
    expect(chip(el)).toBeNull();
  });
});

describe('WidgetFrame menu (T052)', () => {
  afterEach(() => (document.body.innerHTML = ''));

  it('Move up, Move down and Duplicate emit', async () => {
    const { el, events } = await mount({ widget: widget({ kind: 'weather' }) });
    btn(el, 'Move up')?.click();
    btn(el, 'Move down')?.click();
    btn(el, 'Duplicate')?.click();
    expect(events.move).toEqual([[-1], [1]]);
    expect(events.duplicate).toHaveLength(1);
  });

  it('disables Move up on the first frame and Move down on the last', async () => {
    const first = await mount({ index: 0 });
    expect(btn(first.el, 'Move up')?.disabled).toBe(true);
    expect(btn(first.el, 'Move down')?.disabled).toBe(false);
    document.body.innerHTML = '';
    const last = await mount({ index: 2 });
    expect(btn(last.el, 'Move down')?.disabled).toBe(true);
    expect(btn(last.el, 'Move up')?.disabled).toBe(false);
  });

  it('disables Duplicate at the limit', async () => {
    const { el } = await mount({ widget: widget({ kind: 'weather' }), atLimit: true });
    expect(btn(el, 'Duplicate')?.disabled).toBe(true);
  });

  it('offers Duplicate on a weather widget only', async () => {
    for (const kind of ['currency', 'sunrise', 'spend_pace', 'fixed_costs', 'stocks']) {
      const { el } = await mount({ widget: widget({ kind }) });
      expect(btn(el, 'Duplicate'), kind).toBeUndefined();
      document.body.innerHTML = '';
    }
    const { el } = await mount({ widget: widget({ kind: 'weather' }) });
    expect(btn(el, 'Duplicate')).toBeTruthy();
  });
});

describe('WidgetFrame: the menu button is also the drag handle (review 2026-11-26)', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });
  const handleOf = (el: HTMLElement) =>
    el.querySelector<HTMLElement>('[data-testid="widget-grip"]')!;
  const fire = (target: HTMLElement, type: string, x = 5, y = 6) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { pointerId: 7, clientX: x, clientY: y });
    target.dispatchEvent(e);
    return e;
  };

  it('there is no separate grip: the handle is the menu summary', async () => {
    const { el } = await mount({});
    expect(handleOf(el).tagName).toBe('SUMMARY');
    expect(el.querySelectorAll('.desk-widget-grip')).toHaveLength(0);
  });

  it('holding the handle starts a drag, relays moves, and the release does not open the menu', async () => {
    vi.useFakeTimers();
    const { el, events } = await mount({});
    const handle = handleOf(el);
    let captured: number | null = null;
    handle.setPointerCapture = (id: number) => void (captured = id);
    fire(handle, 'pointerdown');
    expect(events.dragStart).toBeUndefined();
    vi.advanceTimersByTime(450);
    expect(captured).toBe(7);
    expect(events.dragStart).toHaveLength(1);
    fire(handle, 'pointermove', 6, 7);
    fire(handle, 'pointerup', 6, 7);
    expect(events.dragMove).toHaveLength(1);
    expect(events.dragEnd).toHaveLength(1);
    expect(fire(handle, 'click').defaultPrevented).toBe(true);
  });

  it('pressing and moving past the slop starts a drag at once (mouse drag)', async () => {
    const { el, events } = await mount({});
    const handle = handleOf(el);
    fire(handle, 'pointerdown', 0, 0);
    fire(handle, 'pointermove', 0, 30);
    expect(events.dragStart).toHaveLength(1);
    expect(events.dragMove).toHaveLength(1);
  });

  it('a short tap is a tap: no drag, and the click opens the menu as before', async () => {
    vi.useFakeTimers();
    const { el, events } = await mount({});
    const handle = handleOf(el);
    fire(handle, 'pointerdown');
    vi.advanceTimersByTime(100);
    fire(handle, 'pointerup');
    vi.advanceTimersByTime(1000);
    expect(events.dragStart).toBeUndefined();
    expect(events.dragEnd).toBeUndefined();
    expect(fire(handle, 'click').defaultPrevented).toBe(false);
  });

  it('the handle stays a touch target, blocks page scroll while held, and has no long-press menu', async () => {
    const { el } = await mount({});
    const handle = handleOf(el);
    expect(fire(handle, 'contextmenu').defaultPrevented).toBe(true);
    const start = source.indexOf('\n.desk-widget-menu summary {');
    const rule = source.slice(start, source.indexOf('}', start));
    expect(rule).toContain('var(--target-min)');
    expect(rule).toContain('touch-action: none');
  });
});

describe('WidgetFrame menu closes', () => {
  afterEach(() => (document.body.innerHTML = ''));
  const open = (el: HTMLElement) => {
    const d = el.querySelector('details')!;
    d.open = true;
    return d;
  };

  it('after an item is chosen, with focus back on the summary', async () => {
    const { el, events } = await mount({ widget: widget({ kind: 'weather' }) });
    const d = open(el);
    btn(el, 'Duplicate')?.click();
    expect(d.open).toBe(false);
    expect(events.duplicate).toHaveLength(1);
    expect(document.activeElement).toBe(d.querySelector('summary'));
  });

  it('on Escape, with focus back on the summary', async () => {
    const { el } = await mount({});
    const d = open(el);
    btn(el, 'Settings')!.focus();
    btn(el, 'Settings')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(d.open).toBe(false);
    expect(document.activeElement).toBe(d.querySelector('summary'));
  });

  it('on a click outside, but not on a click inside', async () => {
    const { el } = await mount({});
    const d = open(el);
    d.querySelector('.desk-widget-menu-items')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    expect(d.open).toBe(true);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(d.open).toBe(false);
  });
});

describe('WidgetFrame offline copy', () => {
  afterEach(() => (document.body.innerHTML = ''));

  it('keeps the last figures and as-of time and says it is offline', async () => {
    const { el } = await mount({ offline: true });
    expect(el.querySelector('.figs')).not.toBeNull();
    expect(el.querySelector('.desk-widget-asof')?.textContent).toMatch(/^as of /);
    expect(el.textContent).toContain("You're offline — showing the last reading");
  });

  it('shows no offline line when online', async () => {
    const { el } = await mount({});
    expect(el.textContent).not.toContain("You're offline");
  });
});

describe('WidgetFrame empty state', () => {
  afterEach(() => (document.body.innerHTML = ''));
  const empty = (kind: WidgetT['kind']) =>
    mount({ widget: widget({ kind, state: 'empty', figures: undefined } as Partial<WidgetT>) });

  it('spend pace with no budget says so and links to Categories, not a skeleton', async () => {
    const { el } = await empty('spend_pace');
    expect(el.textContent).toContain('No budget set.');
    expect(el.textContent).toContain('Set a budget in Categories');
    expect(el.querySelector('[class*="skeleton"]')).toBeNull();
  });

  it('fixed costs with none says so', async () => {
    const { el } = await empty('fixed_costs');
    expect(el.textContent).toContain('No fixed-cost categories yet');
    expect(el.querySelector('[class*="skeleton"]')).toBeNull();
  });

  it('weather keeps the loading look while the reading is pending', async () => {
    const { el } = await empty('weather');
    expect(el.querySelector('[class*="skeleton"]')).not.toBeNull();
  });
});

describe('WidgetFrame surface (T012)', () => {
  afterEach(() => (document.body.innerHTML = ''));
  it('carries the shared .surface class; its menu stays opaque', async () => {
    const { el } = await mount({});
    expect(el.querySelector('[data-testid="widget-frame"]')?.classList.contains('surface')).toBe(
      true,
    );
    expect(el.querySelector('.desk-widget-menu-items')?.classList.contains('surface')).toBe(false);
  });
});

describe('WidgetFrame menu is not clipped', () => {
  // Declarations of the rule whose selector is exactly `sel`; fails loudly when it is absent.
  const rule = (sel: string) => {
    const start = source.indexOf(`\n${sel} {`);
    expect(start, `rule ${sel}`).toBeGreaterThan(-1);
    return source.slice(start, source.indexOf('}', start));
  };
  it('the frame does not clip overflow, so the menu can extend past 12rem', () => {
    expect(rule('.desk-widget-frame')).not.toMatch(/overflow:\s*hidden/);
  });
  it('figures taller than the 12rem frame scroll inside the body instead of being cut off', () => {
    expect(rule('.desk-widget-body')).toMatch(/overflow-y:\s*auto/);
  });
  it('the scrolling body is reachable by keyboard and named (axe scrollable-region-focusable)', () => {
    const body = source.match(/<div[^>]*class="desk-widget-body"[^>]*>/)?.[0] ?? '';
    expect(body).toContain('tabindex="0"');
    expect(body).toContain('role="region"');
    expect(body).toMatch(/:aria-label="`\$\{frameTitle\} figures`"/);
  });
  it('a frame with its menu open is raised above sibling panels', () => {
    expect(rule('.desk-widget-frame:has(.desk-widget-menu[open])')).toMatch(/z-index:\s*\d+/);
  });
});

describe('WidgetFrame header: no repeated lines (review 2026-11-25)', () => {
  afterEach(() => (document.body.innerHTML = ''));
  it('shows the place as a subtitle beside the title', async () => {
    const { el } = await mount({ subtitle: 'Cambridge' });
    expect(el.querySelector('[data-testid="widget-subtitle"]')?.textContent).toBe('Cambridge');
  });
  it('a generic stale reading is said once, in the as-of chip, not as a second banner line', async () => {
    const { el } = await mount({ widget: widget({ state: 'stale' }) });
    expect(el.querySelector('.desk-widget-banner')).toBeNull();
    const chip = el.querySelector('.desk-widget-asof')!;
    expect(chip.textContent).toContain('last reading');
    expect(chip.getAttribute('data-stale')).toBe('true');
  });
  it('a stale reading with a specific cause keeps its banner', async () => {
    const { el } = await mount({ widget: widget({ state: 'stale', cause: 'source_unreachable' }) });
    expect(el.querySelector('.desk-widget-banner')?.textContent).toContain(
      'Data source unreachable. Showing the last reading.',
    );
  });
  it('a stale weather reading names a reached limit', async () => {
    const { el } = await mount({
      widget: widget({ kind: 'weather', state: 'stale', cause: 'source_limit_reached' }),
    });
    expect(el.querySelector('.desk-widget-banner')?.textContent).toContain(
      'Data source limit reached. Showing the last reading.',
    );
  });
  it.each([
    ['source_unreachable', 'source unreachable'],
    ['source_limit_reached', 'source limit reached'],
  ])(
    'a ready stocks widget with cause %s names it and shows no stale chip',
    async (cause, text) => {
      const { el } = await mount({ widget: widget({ kind: 'stocks', state: 'ready', cause }) });
      expect(el.querySelector('.desk-widget-banner')?.textContent?.toLowerCase()).toContain(text);
      expect(el.querySelector('.desk-widget-asof')?.getAttribute('data-stale')).toBeNull();
    },
  );
  // FR-014: whatever the cause, a ready widget that has one says it in words.
  it.each(WidgetCause.options)('a ready widget with cause %s shows a banner', async (cause) => {
    const { el } = await mount({ widget: widget({ kind: 'stocks', state: 'ready', cause }) });
    expect(el.querySelector('.desk-widget-banner')?.textContent?.trim()).toBeTruthy();
  });
  it('a ready stocks widget with no cause has no banner', async () => {
    const { el } = await mount({ widget: widget({ kind: 'stocks', state: 'ready' }) });
    expect(el.querySelector('.desk-widget-banner')).toBeNull();
  });
  it('sunrise times do not go out of date: no as-of chip and no stale note', async () => {
    const { el } = await mount({ widget: widget({ kind: 'sunrise', state: 'stale' }) });
    expect(el.querySelector('.desk-widget-asof')).toBeNull();
    expect(el.querySelector('.desk-widget-banner')).toBeNull();
  });
  it("the header fits a 14rem column: the as-of chip takes its own line, not the menu's place", () => {
    const rule = (sel: string) => {
      const start = source.indexOf(`\n${sel} {`);
      return source.slice(start, source.indexOf('}', start));
    };
    expect(rule('.desk-widget-head')).toContain('flex-wrap: wrap');
    expect(rule('.desk-widget-asof')).toContain('flex-basis: 100%');
  });
  it('with no grip, the as-of chip sits flush under the title (no indent past a grip)', () => {
    const start = source.indexOf('\n.desk-widget-asof {');
    expect(source.slice(start, source.indexOf('}', start))).not.toContain('padding-inline-start');
  });
  it('the menu button reaches into the frame padding, so the header takes less height', () => {
    const start = source.indexOf('\n.desk-widget-menu {');
    expect(source.slice(start, source.indexOf('}', start))).toMatch(/margin:[^;]*\* -1/);
  });
});

describe('WidgetFrame compact (phones): one line that expands', () => {
  afterEach(() => (document.body.innerHTML = ''));
  it('collapsed: a button with the summary, aria-expanded false, figures hidden', async () => {
    const { el } = await mount({ compact: true, summary: '5° Overcast · H 7° L 1°' });
    const toggle = el.querySelector<HTMLButtonElement>('[data-testid="widget-toggle"]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toContain('5° Overcast');
    expect(el.querySelector('.figs')).toBeNull();
  });
  it('tapping expands to the full figures and back', async () => {
    const { el } = await mount({ compact: true, summary: 'x' });
    const toggle = el.querySelector<HTMLButtonElement>('[data-testid="widget-toggle"]')!;
    toggle.click();
    await nextTick();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('.figs')).not.toBeNull();
    toggle.click();
    await nextTick();
    expect(el.querySelector('.figs')).toBeNull();
  });
  it('not compact: no toggle, figures shown', async () => {
    const { el } = await mount({});
    expect(el.querySelector('[data-testid="widget-toggle"]')).toBeNull();
    expect(el.querySelector('.figs')).not.toBeNull();
  });
});

describe('WidgetFrame compact keeps status visible', () => {
  afterEach(() => (document.body.innerHTML = ''));
  it('an unavailable widget says so even while collapsed', async () => {
    const { el } = await mount({
      compact: true,
      summary: null,
      widget: widget({ state: 'unavailable', figures: undefined }),
    });
    expect(el.querySelector('.desk-widget-banner')?.textContent).toContain('unavailable right now');
  });
});

describe('WidgetFrame compact header stays one line', () => {
  afterEach(() => (document.body.innerHTML = ''));
  it('collapsed and fresh: no as-of chip beside the summary; stale still shows it', async () => {
    const fresh = await mount({ compact: true, summary: 'x' });
    expect(fresh.el.querySelector('.desk-widget-asof')).toBeNull();
    document.body.innerHTML = '';
    const stale = await mount({ compact: true, summary: 'x', widget: widget({ state: 'stale' }) });
    expect(stale.el.querySelector('.desk-widget-asof')?.textContent).toContain('last reading');
  });
  it('the as-of chip never wraps', () => {
    const start = source.indexOf('\n.desk-widget-asof {');
    expect(source.slice(start, source.indexOf('}', start))).toContain('white-space: nowrap');
  });
});

describe('WidgetFrame stocks frame', () => {
  afterEach(() => (document.body.innerHTML = ''));
  const frame = async (over: Partial<WidgetT>) =>
    (await mount({ widget: widget(over) })).el.querySelector<HTMLElement>(
      '[data-testid="widget-frame"]',
    )!;
  it('a stocks frame carries its class from the kind alone, before figures arrive', async () => {
    const f = await frame({ kind: 'stocks', settings: {}, figures: undefined });
    expect(f.classList.contains('desk-widget-frame--stocks')).toBe(true);
    expect(f.getAttribute('style')).toBeNull();
  });
  it('other kinds do not carry it', async () => {
    expect(
      (await frame({ kind: 'currency' })).classList.contains('desk-widget-frame--stocks'),
    ).toBe(false);
  });
  it('the class gives auto height and, from 1024 px, the whole grid row', () => {
    const rule = source.slice(source.indexOf('.desk-widget-frame--stocks {'));
    expect(rule.slice(0, rule.indexOf('}'))).toContain('height: auto');
    const media = source.slice(source.indexOf('@media (min-width: 1024px)'));
    expect(media.slice(0, 120)).toContain('grid-column: 1 / -1');
    expect(source).not.toContain('--stocks-rows');
  });
});

describe('WidgetFrame stocks as-of chip', () => {
  afterEach(() => (document.body.innerHTML = ''));
  it('is hidden while the list is empty, shown once there are companies', async () => {
    const empty = await mount({
      widget: widget({ kind: 'stocks', figures: { attribution: 'EODHD', listings: [] } }),
    });
    expect(empty.el.querySelector('.desk-widget-asof')).toBeNull();
    document.body.innerHTML = '';
    const full = await mount({
      widget: widget({ kind: 'stocks', figures: { attribution: 'EODHD', listings: [{}] } }),
    });
    expect(full.el.querySelector('.desk-widget-asof')).toBeTruthy();
  });
});

describe('WidgetFrame star: show on Month', () => {
  afterEach(() => (document.body.innerHTML = ''));
  const star = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>('[data-testid="widget-star"]');

  it('no star button when starred is undefined', async () => {
    const { el } = await mount({});
    expect(star(el)).toBeNull();
  });

  it('starred false: a button named "Show on Month", not pressed; clicking emits star [true]', async () => {
    const { el, events } = await mount({ starred: false });
    const b = star(el)!;
    expect(b.tagName).toBe('BUTTON');
    expect(b.getAttribute('type')).toBe('button');
    expect(b.getAttribute('aria-label')).toBe('Show on Month');
    expect(b.getAttribute('aria-pressed')).toBe('false');
    expect(b.querySelector('svg')?.getAttribute('fill')).toBe('none');
    b.click();
    expect(events.star).toEqual([[true]]);
  });

  it('starred true: pressed, a filled star; clicking emits star [false]', async () => {
    const { el, events } = await mount({ starred: true });
    const b = star(el)!;
    expect(b.getAttribute('aria-label')).toBe('Show on Month');
    expect(b.getAttribute('aria-pressed')).toBe('true');
    expect(b.querySelector('svg')?.getAttribute('fill')).toBe('currentColor');
    b.click();
    expect(events.star).toEqual([[false]]);
  });

  it('compact: the star is there and clicking it does not expand the widget', async () => {
    const { el, events } = await mount({ compact: true, summary: 'x', starred: false });
    star(el)!.click();
    await nextTick();
    expect(events.star).toEqual([[true]]);
    const toggle = el.querySelector('[data-testid="widget-toggle"]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('.figs')).toBeNull();
  });

  it('the star is a touch target', () => {
    const start = source.indexOf('\n.desk-widget-star {');
    expect(start).toBeGreaterThan(-1);
    const rule = source.slice(start, source.indexOf('}', start));
    expect(rule).toContain('min-block-size: var(--target-min)');
    expect(rule).toContain('min-inline-size: var(--target-min)');
  });

  const toggleText = (el: Element) =>
    el.querySelector('[data-testid="widget-toggle"]')!.textContent!.replace(/\s+/g, ' ').trim();

  it('compact: the toggle says which place, next to the name', async () => {
    const { el } = await mount({ compact: true, subtitle: 'Leeds', summary: '14°' });
    const place = el.querySelector('[data-testid="widget-subtitle"]')!;
    expect(place.textContent).toBe('Leeds');
    // Name and place share one line of the toggle's column; the title text stays the name alone.
    const name = el.querySelector('[data-testid="widget-title"]')!;
    expect(place.parentElement).toBe(name.parentElement);
    expect(place.parentElement?.tagName).toBe('SPAN');
    expect(toggleText(el)).toMatch(/Leeds ?14°$/);
  });

  it('compact: a place the summary already names is not said twice', async () => {
    const { el } = await mount({ compact: true, subtitle: 'Leeds', summary: 'Leeds 14°' });
    expect(el.querySelector('[data-testid="widget-subtitle"]')).toBeNull();
  });
});

describe('WidgetFrame: the newer kinds', () => {
  afterEach(() => (document.body.innerHTML = ''));
  const figures = {} as never;

  it.each(['countdown', 'world_clock', 'prayer_times'] as const)(
    '%s reads no source: no as-of chip and no "last reading" offline',
    async (kind) => {
      const { el } = await mount({ widget: widget({ kind, figures }), offline: true });
      expect(el.querySelector('.desk-widget-asof')).toBeNull();
      expect(el.querySelector('.desk-widget-banner')).toBeNull();
    },
  );
  it('rain and UV is a reading: dated, and said to be the last one offline', async () => {
    const { el } = await mount({ widget: widget({ kind: 'rain_uv', figures }), offline: true });
    expect(el.querySelector('.desk-widget-asof')).not.toBeNull();
    expect(el.querySelector('.desk-widget-banner')!.textContent).toContain('offline');
  });
  it('a kind this build does not know is named and shown as unavailable', async () => {
    const { el } = await mount({ widget: widget({ kind: 'tide_times' as never }) });
    expect(el.querySelector('[data-testid="widget-title"]')!.textContent).toBe('Tide times');
    expect(el.textContent).toContain('This widget is unavailable right now.');
    expect(el.querySelector('.desk-widget-asof')).toBeNull();
    expect(btn(el, 'Remove')).toBeDefined();
  });
  it('says an unknown kind is unavailable even while its phone line is closed', async () => {
    const { el } = await mount({ widget: widget({ kind: 'tide_times' as never }), compact: true });
    expect(el.querySelector('.desk-widget-banner')!.textContent).toContain('unavailable');
    expect(el.querySelector('.desk-widget-body')).toBeNull();
  });
});

describe('WidgetFrame: Top headlines', () => {
  afterEach(() => (document.body.innerHTML = ''));

  it('has no as-of chip and no last-reading note: the widget speaks for itself', async () => {
    const headlines = widget({ kind: 'headlines', state: 'stale', figures: {} });
    const { el } = await mount({ widget: headlines, offline: true });
    expect(el.querySelector('.desk-widget-asof')).toBeNull();
    expect(el.querySelector('.desk-widget-banner')).toBeNull();
    expect(el.querySelector('[data-testid="widget-title"]')!.textContent).toBe('Top headlines');
    expect(el.querySelector('.figs')).not.toBeNull();
  });
});

describe('WidgetFrame sweep layer (glass motion)', () => {
  it('is a sweep host with the hidden layer last, and never clips its menu', async () => {
    const { el } = await mount({});
    const frame = el.querySelector('[data-testid="widget-frame"]')!;
    expect(frame.hasAttribute('data-sweep')).toBe(true);
    expect(frame.lastElementChild!.className).toBe('surface-sweep');
    expect(frame.lastElementChild!.getAttribute('aria-hidden')).toBe('true');
    expect(source).not.toMatch(/\.desk-widget-frame[^{]*\{[^}]*overflow: *(hidden|clip)/);
  });
});

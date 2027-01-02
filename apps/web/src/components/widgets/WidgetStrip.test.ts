import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, nextTick } from 'vue';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toast, useToast } from '@desk/ui';
import type { WidgetsResponseT, HiddenWidgetT, WidgetT, WidgetTypeT } from '@desk/contracts';

vi.mock('../../api/news.js', () => ({
  getNews: vi.fn(async () => ({
    topics: [{ id: 'world', stories: [] }],
    refreshing: false,
    cause: null,
  })),
}));
vi.mock('../../api/widgets.js', () => ({
  getWidgets: vi.fn(),
  getWidgetTypes: vi.fn(),
  createWidget: vi.fn(),
  patchWidget: vi.fn(),
  deleteWidget: vi.fn(),
  postWidgetsRefresh: vi.fn(),
  putWidgetsOrder: vi.fn(),
}));

const widget = (id: string, over: Partial<WidgetT> = {}): WidgetT =>
  ({
    id,
    kind: 'spend_pace',
    position: 0,
    settings: {},
    state: 'ready',
    asOf: '2026-10-03T12:00:00Z',
    ...over,
  }) as WidgetT;

const type = (kind: WidgetTypeT['kind'], name: string, enabled = true): WidgetTypeT => ({
  kind,
  name,
  description: `${name} description`,
  enabled,
  needsPlace: false,
  settingsSchema: {},
});

/** jsdom has no layout: a 100px square at `top` within the grid. */
function stubOffsets(el: HTMLElement, top: number) {
  Object.defineProperties(el, {
    offsetLeft: { configurable: true, value: 0 },
    offsetTop: { configurable: true, value: top },
    offsetWidth: { configurable: true, value: 100 },
    offsetHeight: { configurable: true, value: 100 },
  });
}

interface Opts {
  page?: 'month' | 'today';
  limit?: number;
  hidden?: HiddenWidgetT[];
  /** `panels.today`; off unless a test turns it on. */
  today?: boolean;
  types?: WidgetTypeT[];
}

async function mount(
  widgets: WidgetT[],
  types: WidgetTypeT[] = [],
  typesError?: unknown,
  { page = 'month', limit = 8, hidden, today = false }: Opts = {},
) {
  const api = await import('../../api/widgets.js');
  vi.mocked(api.getWidgets).mockResolvedValue({
    widgets,
    limit,
    temperatureUnit: 'C',
    ...(hidden && { hidden }),
  });
  if (typesError) vi.mocked(api.getWidgetTypes).mockRejectedValue(typesError);
  else vi.mocked(api.getWidgetTypes).mockResolvedValue({ types });
  const { default: WidgetStrip } = await import('./WidgetStrip.vue');
  const { useFlagsStore } = await import('../../stores/flags.js');
  const pinia = createPinia();
  setActivePinia(pinia);
  useFlagsStore().flags = { 'panels.today': today };
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp(WidgetStrip, { page }).use(pinia);
  app.mount(el);
  for (let i = 0; i < 5; i++) await nextTick();
  await new Promise((r) => setTimeout(r, 0));
  await nextTick();
  return { el, app };
}

// Cold-importing the component graph takes several seconds under full parallel load and was
// being charged to the first test's 5 s timeout; warm the module cache once instead.
beforeAll(async () => {
  await import('./WidgetStrip.vue');
  await import('./PrayerTimesWidget.vue');
}, 60_000);

describe('WidgetStrip', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => (document.body.innerHTML = ''));

  it('with no widgets shows no empty-state line, only a quiet add button', async () => {
    const { el, app } = await mount([], [type('currency', 'Currency')]);
    expect(el.querySelector('[data-testid="widget-empty"]')).toBeNull();
    expect(el.textContent).not.toContain('No widgets yet');
    expect(el.querySelector('.desk-widget-grid')).toBeNull();
    const add = el.querySelector('[data-testid="add-widget"]')!;
    expect(add.textContent).toContain('Add widget (0 of');
    expect(add.className).toContain('ghost');
    app.unmount();
  });

  it.each([
    ['today', true],
    ['month', false],
  ] as const)(
    'while the first list is on its way, %s shows a skeleton: %s',
    async (page, shown) => {
      const WidgetStrip = (await import('./WidgetStrip.vue')).default;
      const api = await import('../../api/widgets.js');
      vi.mocked(api.getWidgets).mockReturnValueOnce(new Promise(() => {}));
      const pinia = createPinia();
      setActivePinia(pinia);
      const el = document.createElement('div');
      document.body.appendChild(el);
      const app = createApp(WidgetStrip, { page }).use(pinia);
      app.mount(el);
      await nextTick();
      expect(el.querySelector('.desk-skeleton') !== null).toBe(shown);
      app.unmount();
    },
  );

  it('uses the warmed requests instead of fetching again', async () => {
    const api = await import('../../api/widgets.js');
    vi.mocked(api.getWidgets).mockResolvedValue({
      widgets: [widget('w1', { asOf: new Date().toISOString() })],
      limit: 8,
      temperatureUnit: 'C',
    });
    vi.mocked(api.getWidgetTypes).mockResolvedValue({ types: [type('currency', 'Currency')] });
    const { default: WidgetStrip } = await import('./WidgetStrip.vue');
    const { useWidgetsStore } = await import('../../stores/widgets.js');
    const pinia = createPinia();
    setActivePinia(pinia);
    useWidgetsStore().warm('month');
    const el = document.createElement('div');
    document.body.appendChild(el);
    const app = createApp(WidgetStrip, { page: 'month' }).use(pinia);
    app.mount(el);
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    expect(api.getWidgets).toHaveBeenCalledOnce();
    expect(api.getWidgetTypes).toHaveBeenCalledOnce();
    expect(el.querySelectorAll('.desk-widget-grid > *').length).toBeGreaterThan(0);
    app.unmount();
  });

  describe('failed load (T080)', () => {
    async function mountFailing(err: unknown) {
      const api = await import('../../api/widgets.js');
      vi.mocked(api.getWidgets).mockRejectedValue(err);
      vi.mocked(api.getWidgetTypes).mockResolvedValue({ types: [] });
      const { default: WidgetStrip } = await import('./WidgetStrip.vue');
      const pinia = createPinia();
      setActivePinia(pinia);
      const el = document.createElement('div');
      document.body.appendChild(el);
      const app = createApp(WidgetStrip, { page: 'month' }).use(pinia);
      app.mount(el);
      for (let i = 0; i < 5; i++) await nextTick();
      await new Promise((r) => setTimeout(r, 0));
      await nextTick();
      return { el, app };
    }

    it('a 500 shows the error state, not "No widgets yet"', async () => {
      const { ApiError } = await import('../../api/client.js');
      const { el, app } = await mountFailing(new ApiError('internal', 'boom', 500));
      expect(el.textContent).not.toContain('No widgets yet');
      expect(el.textContent).toContain('Something went wrong');
      app.unmount();
    });

    it('a network failure while offline shows the offline copy', async () => {
      const spy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const { el, app } = await mountFailing(new TypeError('Failed to fetch'));
      expect(el.textContent).not.toContain('No widgets yet');
      expect(el.textContent).toContain("You're offline");
      app.unmount();
      spy.mockRestore();
    });
  });

  it('a failed catalogue fetch shows an error in the add sheet, not an empty list (T093)', async () => {
    const { ApiError } = await import('../../api/client.js');
    const { el, app } = await mount([widget('a')], [], new ApiError('internal', 'boom', 500));
    el.querySelector<HTMLButtonElement>('[data-testid="add-widget"]')!.click();
    for (let i = 0; i < 5; i++) await nextTick();
    expect(document.body.textContent).toContain('Something went wrong');
    expect(document.body.textContent).not.toContain('No widgets available yet');
    app.unmount();
  });

  it('a stocks widget with no listings shows "No companies yet", not the skeleton (FR-001)', async () => {
    const { el, app } = await mount(
      [
        widget('s1', {
          kind: 'stocks',
          state: 'empty',
          figures: { attribution: 'EODHD', listings: [] },
        } as Partial<WidgetT>),
      ],
      [type('stocks', 'Stocks')],
    );
    expect(el.textContent).toContain('No companies yet');
    app.unmount();
  });

  it('renders frames in the order given', async () => {
    const { el, app } = await mount([
      widget('a', { kind: 'fixed_costs' }),
      widget('b', { kind: 'spend_pace' }),
    ]);
    const titles = [...el.querySelectorAll('[data-testid="widget-title"]')].map(
      (n) => n.textContent,
    );
    expect(titles).toEqual(['Fixed costs', 'Spend pace']);
    app.unmount();
  });

  it('disables add at the limit and shows the limit', async () => {
    const eight = Array.from({ length: 8 }, (_, i) => widget(`w${i}`));
    const { el, app } = await mount(eight);
    const btn = el.querySelector<HTMLButtonElement>('[data-testid="add-widget"]');
    expect(btn?.disabled).toBe(true);
    expect(btn?.textContent).toContain('8 of 8');
    app.unmount();
  });

  it('renders a real branch for each kind once figures exist', async () => {
    const attribution = 'Weather data by Open-Meteo.com' as const;
    const { el, app } = await mount([
      widget('w', {
        kind: 'weather',
        figures: {
          place: 'Manchester',
          temperatureC: 20,
          condition: 'Clear sky',
          icon: 'sun',
          todayMaxC: 22,
          todayMinC: 10,
          outlook: [],
          observedAt: '2026-10-03T11:00:00Z',
          attribution,
        },
      } as Partial<WidgetT>),
      widget('s', {
        kind: 'sunrise',
        figures: {
          place: 'Manchester',
          sunrise: '07:00',
          sunset: '18:00',
          daylightSeconds: 39600,
          placeTimeZone: 'Europe/London',
          showZone: false,
          attribution,
        },
      } as Partial<WidgetT>),
      widget('p', {
        kind: 'spend_pace',
        figures: {
          spentMinor: 1,
          budgetMinor: 2,
          pct: 50,
          daysLeft: 3,
          dailyToBudgetMinor: 1,
          overBudget: false,
        },
      } as Partial<WidgetT>),
      widget('f', {
        kind: 'fixed_costs',
        figures: { remaining: [], totalExpectedMinor: 0, allRecorded: true },
      } as Partial<WidgetT>),
      widget('m', {
        kind: 'prayer_times',
        figures: {
          place: 'Manchester',
          lat: 53.48,
          lon: -2.24,
          placeTimeZone: 'Europe/London',
          showZone: false,
          method: 'muslim_world_league',
          asr: 'standard',
          shortNights: 'twilight_angle',
          offsets: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
        },
      } as Partial<WidgetT>),
    ]);
    await vi.waitFor(() => expect(el.querySelectorAll('.desk-prayer li')).toHaveLength(6));
    expect(el.querySelector('.desk-weather')?.textContent).toContain('20°C');
    expect(el.textContent).toContain('Day length');
    expect(el.textContent).toContain('50%');
    expect(el.textContent).toContain('All fixed costs are in');
    app.unmount();
  });

  it('shows a fixed-height loading frame for a widget with no figures yet', async () => {
    const { el, app } = await mount([widget('a', { kind: 'weather', state: 'empty' })]);
    expect(el.querySelector('[data-testid="widget-frame"]')).not.toBeNull();
    expect(el.querySelector('.desk-skeleton, [class*="skeleton"]')).not.toBeNull();
    app.unmount();
  });

  describe('Remove confirms in the app, never with window.confirm', () => {
    // Embedded browsers and installed PWAs return false from confirm() without showing anything.
    const stubConfirm = () =>
      vi.spyOn(window, 'confirm').mockImplementation(() => {
        throw new Error('window.confirm must not be called');
      });
    const flush = async () => {
      for (let i = 0; i < 5; i++) await nextTick();
      await new Promise((r) => setTimeout(r, 0));
    };
    const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
    const inDialog = (label: string) =>
      [...(dialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
        (b) => b.textContent?.trim() === label,
      );
    const clickMenuRemove = async (el: HTMLElement) => {
      [...el.querySelectorAll<HTMLButtonElement>('.desk-widget-menu-items button')]
        .find((b) => b.textContent?.trim() === 'Remove')
        ?.click();
      await flush();
    };

    it('opens an in-app dialog naming the widget, and removes only after Remove is chosen', async () => {
      const confirmSpy = stubConfirm();
      const api = await import('../../api/widgets.js');
      vi.mocked(api.deleteWidget).mockResolvedValue(undefined as never);
      const { el, app } = await mount([widget('a', { kind: 'fixed_costs' })]);
      await clickMenuRemove(el);
      expect(dialog()?.getAttribute('aria-labelledby')).toBeTruthy();
      expect(dialog()?.textContent).toMatch(/fixed costs/i);
      expect(api.deleteWidget).not.toHaveBeenCalled();
      inDialog('Remove')!.click();
      await flush();
      expect(api.deleteWidget).toHaveBeenCalledWith('a');
      expect(confirmSpy).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(dialog()).toBeNull());
      app.unmount();
    });

    it('Cancel and Escape leave the widget alone', async () => {
      const confirmSpy = stubConfirm();
      const api = await import('../../api/widgets.js');
      const { el, app } = await mount([widget('a', { kind: 'fixed_costs' })]);
      await clickMenuRemove(el);
      inDialog('Cancel')!.click();
      await flush();
      await vi.waitFor(() => expect(dialog()).toBeNull());
      await clickMenuRemove(el);
      dialog()!.parentElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
      await flush();
      await vi.waitFor(() => expect(dialog()).toBeNull());
      expect(api.deleteWidget).not.toHaveBeenCalled();
      expect(confirmSpy).not.toHaveBeenCalled();
      app.unmount();
    });
  });

  describe('arrange (T052)', () => {
    const three = () => [
      widget('a', { kind: 'fixed_costs' }),
      widget('b', { kind: 'spend_pace' }),
      widget('c', { kind: 'currency', figures: { rows: [] } } as Partial<WidgetT>),
    ];
    const ids = (el: HTMLElement) =>
      [...el.querySelectorAll('[data-testid="widget-frame"]:not([inert])')].map((n) =>
        n.getAttribute('data-widget-id'),
      );
    const flush = async () => {
      for (let i = 0; i < 5; i++) await nextTick();
      await new Promise((r) => setTimeout(r, 0));
    };

    it('Move down saves the full order and announces the new position', async () => {
      const api = await import('../../api/widgets.js');
      vi.mocked(api.putWidgetsOrder).mockImplementation(async (order) => ({
        widgets: order.map((id) => widget(id)),
        limit: 8,
        temperatureUnit: 'C',
      }));
      const { el, app } = await mount(three());
      const down = [...el.querySelectorAll<HTMLButtonElement>('button')].filter(
        (b) => b.textContent?.trim() === 'Move down',
      );
      down[0]?.click();
      await flush();
      expect(api.putWidgetsOrder).toHaveBeenCalledWith(['b', 'a', 'c'], 'month');
      expect(ids(el)).toEqual(['b', 'a', 'c']);
      const live = el.querySelector('[aria-live="polite"]');
      expect(live?.textContent).toBe('Fixed costs moved to position 2 of 3');
      app.unmount();
    });

    it('Duplicate posts duplicateOf', async () => {
      const api = await import('../../api/widgets.js');
      vi.mocked(api.createWidget).mockResolvedValue({ widget: widget('d') });
      const { el, app } = await mount([widget('a', { kind: 'weather' }), ...three().slice(1)]);
      [...el.querySelectorAll<HTMLButtonElement>('button')]
        .find((b) => b.textContent?.trim() === 'Duplicate')
        ?.click();
      await flush();
      expect(api.createWidget).toHaveBeenCalledWith({
        kind: 'weather',
        duplicateOf: 'a',
        starred: true,
      });
      app.unmount();
    });

    it('pointer drag reorders locally and saves once on pointerup', async () => {
      const api = await import('../../api/widgets.js');
      vi.mocked(api.putWidgetsOrder).mockImplementation(async (order) => ({
        widgets: order.map((id) => widget(id)),
        limit: 8,
        temperatureUnit: 'C',
      }));
      const { el, app } = await mount(three());
      const frames = [...el.querySelectorAll<HTMLElement>('[data-testid="widget-frame"]')];
      // jsdom has no layout: three stacked 100px-high frames.
      frames.forEach((f, i) => stubOffsets(f, i * 100));
      const grip = frames[0]!.querySelector<HTMLElement>('[data-testid="widget-grip"]')!;
      grip.setPointerCapture = vi.fn();
      const ev = (type: string, y: number) => {
        const e = new Event(type, { bubbles: true });
        Object.assign(e, { pointerId: 1, clientX: 50, clientY: y });
        grip.dispatchEvent(e);
      };
      ev('pointerdown', 10);
      ev('pointermove', 150);
      await nextTick();
      expect(ids(el)).toEqual(['b', 'a', 'c']);
      expect(api.putWidgetsOrder).not.toHaveBeenCalled();
      ev('pointerup', 150);
      await flush();
      expect(api.putWidgetsOrder).toHaveBeenCalledOnce();
      expect(api.putWidgetsOrder).toHaveBeenCalledWith(['b', 'a', 'c'], 'month');
      app.unmount();
    });

    it('dragging over a widget that is still gliding does not swap the two back', async () => {
      const { el, app } = await mount(three());
      const [a, b, c] = [...el.querySelectorAll<HTMLElement>('[data-testid="widget-frame"]')];
      const rect = (top: number) => () =>
        ({ top, bottom: top + 100, left: 0, right: 100 }) as DOMRect;
      [a, b, c].forEach((f, i) => {
        stubOffsets(f!, i * 100);
        f!.getBoundingClientRect = rect(i * 100);
      });
      const grip = a!.querySelector<HTMLElement>('[data-testid="widget-grip"]')!;
      grip.setPointerCapture = vi.fn();
      const ev = (type: string, y: number) => {
        const e = new Event(type, { bubbles: true });
        Object.assign(e, { pointerId: 1, clientX: 50, clientY: y });
        grip.dispatchEvent(e);
      };
      ev('pointerdown', 10);
      ev('pointermove', 150);
      await nextTick();
      // The layout is b, a, c; b is still drawn where it came from, under the pointer.
      stubOffsets(b!, 0);
      stubOffsets(a!, 100);
      a!.getBoundingClientRect = rect(0);
      b!.getBoundingClientRect = rect(100);
      ev('pointermove', 151);
      await nextTick();
      expect(ids(el)).toEqual(['b', 'a', 'c']);
      app.unmount();
    });

    it('a keyboard move keeps focus on the menu of the widget that moved', async () => {
      const api = await import('../../api/widgets.js');
      vi.mocked(api.putWidgetsOrder).mockImplementation(async (order) => ({
        widgets: order.map((id) => widget(id)),
        limit: 8,
        temperatureUnit: 'C',
      }));
      const { el, app } = await mount(three());
      for (const label of ['Move down', 'Move up']) {
        const frame = el.querySelector('[data-widget-id="a"]')!;
        const grip = frame.querySelector<HTMLElement>('[data-testid="widget-grip"]')!;
        grip.focus(); // where the menu leaves it after a choice
        [...frame.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!.click();
        await flush();
        expect(document.activeElement).toBe(grip);
      }
      app.unmount();
    });

    it('a drop with no change sends nothing', async () => {
      const api = await import('../../api/widgets.js');
      const { el, app } = await mount(three());
      const grip = el.querySelector<HTMLElement>('[data-testid="widget-grip"]')!;
      grip.setPointerCapture = vi.fn();
      for (const type of ['pointerdown', 'pointerup']) {
        const e = new Event(type, { bubbles: true });
        Object.assign(e, { pointerId: 1, clientX: 0, clientY: 0 });
        grip.dispatchEvent(e);
      }
      await flush();
      expect(api.putWidgetsOrder).not.toHaveBeenCalled();
      app.unmount();
    });
  });
});

describe('WidgetStrip: place and credit once, compact on phones (review 2026-11-25)', () => {
  const SUN = {
    place: 'Cambridge',
    sunrise: '2026-11-25T07:36',
    sunset: '2026-11-25T15:55',
    daylightSeconds: 29940,
    placeTimeZone: 'Europe/London',
    showZone: false,
    attribution: 'Weather data by Open-Meteo.com',
  };
  const WEATHER = {
    place: 'Cambridge',
    temperatureC: 5,
    condition: 'Overcast',
    icon: 'cloud',
    todayMaxC: 7,
    todayMinC: 1,
    outlook: [],
    observedAt: '2026-11-25T18:00:00Z',
    attribution: 'Weather data by Open-Meteo.com',
  };
  const both = () => [
    widget('w', { kind: 'weather', figures: WEATHER } as Partial<WidgetT>),
    widget('s', { kind: 'sunrise', figures: SUN } as Partial<WidgetT>),
  ];
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('the place is a subtitle on each frame and the Open-Meteo credit appears once', async () => {
    const { el } = await mount(both());
    const subs = [...el.querySelectorAll('[data-testid="widget-subtitle"]')].map(
      (s) => s.textContent,
    );
    expect(subs).toEqual(['Cambridge', 'Cambridge']);
    expect(el.textContent?.match(/Weather data by Open-Meteo\.com/g)).toHaveLength(1);
  });

  it('below 768 px each widget is one tappable summary line', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('max-width'),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { el } = await mount(both());
    const toggles = [...el.querySelectorAll('[data-testid="widget-toggle"]')];
    expect(toggles).toHaveLength(2);
    expect(toggles[0]!.textContent).toContain('5° Overcast · H 7° L 1°');
  });

  it('gives a prayer widget its line once the times code has loaded', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    }));
    const figures = {
      place: 'Manchester',
      lat: 53.48,
      lon: -2.24,
      placeTimeZone: 'Europe/London',
      showZone: false,
      method: 'muslim_world_league',
      asr: 'standard',
      shortNights: 'twilight_angle',
      offsets: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
    };
    const { el, app } = await mount([widget('m', { kind: 'prayer_times', figures } as never)]);
    await vi.waitFor(() =>
      expect(el.querySelector('.desk-widget-summary')?.textContent).toMatch(/\d\d:\d\d · in /),
    );
    app.unmount();
  });
});

describe('WidgetStrip: refresh button', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => (document.body.innerHTML = ''));
  const settle = async () => {
    for (let i = 0; i < 5; i++) await nextTick();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
  };

  it('asks the server to refresh, then reloads the strip; a touch-size button with a name', async () => {
    const api = await import('../../api/widgets.js');
    vi.mocked(api.postWidgetsRefresh).mockResolvedValue({ queued: 1 });
    const { el } = await mount([widget('w1', { asOf: new Date().toISOString() })]);
    const btn = el.querySelector<HTMLButtonElement>('[data-testid="refresh-widgets"]')!;
    expect(btn.getAttribute('aria-label')).toBe('Refresh widgets');
    const loadsBefore = vi.mocked(api.getWidgets).mock.calls.length;
    btn.click();
    await settle();
    expect(api.postWidgetsRefresh).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.getWidgets).mock.calls.length).toBe(loadsBefore + 1);
    expect(btn.disabled).toBe(false);
  });

  it('a "too soon" 429 still reloads; no widgets means no button', async () => {
    const api = await import('../../api/widgets.js');
    const { ApiError } = await import('../../api/client.js');
    vi.mocked(api.postWidgetsRefresh).mockRejectedValue(
      new ApiError('rate_limited', 'Refresh was just requested', 429),
    );
    const { el } = await mount([widget('w1')]);
    const loadsBefore = vi.mocked(api.getWidgets).mock.calls.length;
    el.querySelector<HTMLButtonElement>('[data-testid="refresh-widgets"]')!.click();
    await settle();
    expect(vi.mocked(api.getWidgets).mock.calls.length).toBe(loadsBefore + 1);
    document.body.innerHTML = '';
    const empty = await mount([]);
    expect(empty.el.querySelector('[data-testid="refresh-widgets"]')).toBeNull();
  });
});

describe('WidgetStrip: Month and Today', () => {
  it('Today with no widgets says so beside Add widget; Month and a failed load do not', async () => {
    const line = 'No widgets yet.';
    const today = await mount([], [], undefined, { page: 'today' });
    expect(today.el.querySelector('.desk-widget-strip-head')!.textContent).toContain(line);
    today.app.unmount();
    const month = await mount([]);
    expect(month.el.textContent).not.toContain(line);
    month.app.unmount();
    const api = await import('../../api/widgets.js');
    vi.mocked(api.getWidgets).mockRejectedValueOnce(new Error('boom'));
    const failed = await mount([], [], undefined, { page: 'today' });
    expect(failed.el.textContent).not.toContain(line);
    failed.app.unmount();
  });

  let apps: ReturnType<typeof createApp>[] = [];
  beforeEach(() => vi.resetAllMocks());
  afterEach(() => {
    apps.forEach((a) => a.unmount());
    apps = [];
    useToast().toasts.splice(0);
    document.body.innerHTML = '';
  });

  const flush = async () => {
    for (let i = 0; i < 5; i++) await nextTick();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
  };
  const two = (starred = true) => [
    widget('a', { kind: 'weather', starred }),
    widget('b', { kind: 'fixed_costs', starred }),
  ];
  async function strip(widgets: WidgetT[], opts: Opts = {}) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const toasts = createApp(Toast);
    toasts.mount(host);
    const m = await mount(widgets, opts.types ?? [], undefined, { today: true, ...opts });
    apps.push(toasts, m.app);
    return m;
  }
  const todayPage: Opts = { page: 'today', limit: 50 };
  const stars = (el: HTMLElement) => [
    ...el.querySelectorAll<HTMLButtonElement>('[data-testid="widget-star"]'),
  ];
  const addButton = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>('[data-testid="add-widget"]')!;
  const grips = (el: HTMLElement) => [
    ...el.querySelectorAll<HTMLElement>(
      '[data-testid="widget-frame"]:not([inert]) [data-testid="widget-grip"]',
    ),
  ];
  const ids = (el: HTMLElement) =>
    [...el.querySelectorAll('[data-testid="widget-frame"]:not([inert])')].map((n) =>
      n.getAttribute('data-widget-id'),
    );
  /** detail 0 is what a keyboard activation sends; 1 is a mouse click. */
  async function remove(el: HTMLElement, index: number, detail = 0) {
    [...el.querySelectorAll('[data-testid="widget-frame"]:not([inert])')]
      [index]!.querySelectorAll<HTMLButtonElement>('.desk-widget-menu-items button')
      .forEach((b) => {
        if (b.textContent?.trim() === 'Remove') {
          b.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
        }
      });
    await flush();
  }
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const confirm = async () => {
    [...dialog()!.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Remove')!
      .click();
    await flush();
  };
  const toastText = () => useToast().toasts.map((t) => t.text);
  const undoButton = () => document.querySelector<HTMLButtonElement>('[data-toast-undo]');

  it('month: no star buttons; the button reads "Add widget (5 of 8)"', async () => {
    const five = Array.from({ length: 5 }, (_, i) => widget(`w${i}`, { starred: true }));
    const { el } = await strip(five);
    expect(stars(el)).toHaveLength(0);
    expect(addButton(el).textContent?.trim()).toBe('Add widget (5 of 8)');
  });

  it('month: Remove takes the star off with no dialog and shows a toast with Undo', async () => {
    const api = await import('../../api/widgets.js');
    const { el } = await strip(two());
    await remove(el, 0, 1);
    expect(dialog()).toBeNull();
    expect(api.deleteWidget).not.toHaveBeenCalled();
    expect(api.patchWidget).toHaveBeenCalledWith('a', { starred: false });
    expect(toastText()).toEqual(['Removed from Month. It is still on Today.']);
    expect(undoButton()).not.toBeNull();
    expect(ids(el)).toEqual(['b']);
    expect(document.activeElement).toBe(grips(el)[0]);
  });

  it('month: keyboard Remove focuses Undo; Undo puts it back and focuses its menu', async () => {
    const api = await import('../../api/widgets.js');
    vi.mocked(api.putWidgetsOrder).mockResolvedValue({
      widgets: two(),
      limit: 8,
      temperatureUnit: 'C',
    });
    const { el } = await strip(two());
    await remove(el, 0);
    expect(document.activeElement).toBe(undoButton());
    undoButton()!.click();
    await flush();
    await flush();
    expect(api.patchWidget).toHaveBeenLastCalledWith('a', { starred: true });
    expect(ids(el)).toEqual(['a', 'b']);
    expect(document.activeElement).toBe(grips(el)[0]);
  });

  it('month: a toast that times out while Undo has focus hands focus back to the strip', async () => {
    const { el } = await strip(two());
    await remove(el, 0);
    useToast().dismiss(useToast().toasts[0]!.id);
    await flush();
    expect(document.activeElement).toBe(grips(el)[0]);
  });

  it('month: removing the last widget leaves focus on the Add button', async () => {
    const { el } = await strip([widget('a', { starred: true })]);
    await remove(el, 0, 1);
    expect(document.activeElement).toBe(addButton(el));
  });

  it('month: a failed Remove keeps the widget and says why', async () => {
    const api = await import('../../api/widgets.js');
    const { ApiError } = await import('../../api/client.js');
    vi.mocked(api.patchWidget).mockRejectedValue(new ApiError('internal', 'Nope.', 500));
    const { el } = await strip(two());
    await remove(el, 0, 1);
    expect(ids(el)).toEqual(['a', 'b']);
    expect(useToast().toasts.map((t) => [t.text, t.variant])).toEqual([['Nope.', 'critical']]);
  });

  it.each([
    ['the server message', 'Month is full.'],
    ['Could not undo.', ''],
  ])('month: a failed Undo shows %s', async (_, serverMessage) => {
    const api = await import('../../api/widgets.js');
    const { ApiError } = await import('../../api/client.js');
    const { el } = await strip(two());
    await remove(el, 0, 1);
    vi.mocked(api.patchWidget).mockRejectedValue(
      serverMessage ? new ApiError('month_full', serverMessage, 409) : new TypeError('offline'),
    );
    undoButton()!.click();
    await flush();
    expect(useToast().toasts.map((t) => [t.text, t.variant])).toEqual([
      [serverMessage || 'Could not undo.', 'critical'],
    ]);
  });

  it('today: every widget has a star; the button reads "Add widget"', async () => {
    const { el } = await strip(two(false), todayPage);
    expect(stars(el)).toHaveLength(2);
    expect(addButton(el).textContent?.trim()).toBe('Add widget');
  });

  it('today with panels.today off: no stars', async () => {
    const { el } = await strip(two(false), { ...todayPage, today: false });
    expect(stars(el)).toHaveLength(0);
  });

  it('today at 50: the button reads "Add widget (50 of 50)" and is disabled', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => widget(`w${i}`, { starred: false }));
    const { el } = await strip(fifty, todayPage);
    expect(addButton(el).textContent?.trim()).toBe('Add widget (50 of 50)');
    expect(addButton(el).disabled).toBe(true);
  });

  it('today: starring and unstarring are announced', async () => {
    const api = await import('../../api/widgets.js');
    vi.mocked(api.patchWidget).mockImplementation(async (id, body) => ({
      widget: widget(id, { kind: 'weather', ...body } as Partial<WidgetT>),
    }));
    const { el } = await strip([widget('a', { kind: 'weather', starred: false })], todayPage);
    const live = () => el.querySelector('[data-testid="widget-live"]')!.textContent;
    stars(el)[0]!.click();
    await flush();
    expect(api.patchWidget).toHaveBeenLastCalledWith('a', { starred: true });
    expect(live()).toBe('Weather shown on Month');
    stars(el)[0]!.click();
    await flush();
    expect(live()).toBe('Weather removed from Month');
  });

  it('today: a month_full answer shows the Month is full toast', async () => {
    const api = await import('../../api/widgets.js');
    const { ApiError } = await import('../../api/client.js');
    vi.mocked(api.patchWidget).mockRejectedValue(new ApiError('month_full', 'x', 409));
    const { el } = await strip(two(false), todayPage);
    stars(el)[0]!.click();
    await flush();
    expect(toastText()).toEqual(['Month is full (8 of 8). Unstar one first.']);
    expect(stars(el)[0]!.getAttribute('aria-pressed')).toBe('false');
    expect(el.querySelector('[data-testid="widget-live"]')!.textContent).toBe('');
  });

  it.each([
    ['today', todayPage],
    ['month with panels.today off', { today: false } as Opts],
  ])('%s: Remove asks first, then deletes and moves focus', async (_, opts) => {
    const api = await import('../../api/widgets.js');
    const { el } = await strip(two(), opts);
    await remove(el, 0);
    expect(dialog()).not.toBeNull();
    expect(api.deleteWidget).not.toHaveBeenCalled();
    await confirm();
    expect(api.deleteWidget).toHaveBeenCalledWith('a');
    expect(api.patchWidget).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(grips(el)[0]);
  });

  it('month: the sheet offers the hidden widgets', async () => {
    const { el } = await strip([widget('a', { kind: 'spend_pace', starred: true })], {
      hidden: [{ id: 'h', kind: 'weather', place: 'Paris' }],
    });
    addButton(el).click();
    await flush();
    expect(dialog()!.querySelector('[aria-label="Show on Month: Weather, Paris"]')).not.toBeNull();
  });

  const live = (el: HTMLElement) => el.querySelector('[data-testid="widget-live"]')!.textContent;
  const focusedId = () =>
    document.activeElement?.closest('[data-widget-id]')?.getAttribute('data-widget-id');
  const deferred = () => {
    let reject!: (e: unknown) => void;
    let resolve!: (v: never) => void;
    const promise = new Promise<never>((res, rej) => ((resolve = res), (reject = rej)));
    return { promise, resolve, reject };
  };

  it('month: an expiring toast leaves focus alone when the user has moved on', async () => {
    const { el } = await strip(two());
    await remove(el, 0, 1);
    (document.activeElement as HTMLElement).blur();
    useToast().dismiss(useToast().toasts[0]!.id);
    await flush();
    expect(document.activeElement).toBe(document.body);
  });

  it("month: one removal's expiring toast leaves focus on another's Undo", async () => {
    const { el } = await strip([...two(), widget('c', { starred: true })]);
    await remove(el, 0);
    await remove(el, 0);
    const second = document.activeElement;
    expect(second?.getAttribute('data-toast-undo')).toBe(String(useToast().toasts[1]!.id));
    useToast().dismiss(useToast().toasts[0]!.id);
    await flush();
    expect(document.activeElement).toBe(second);
  });

  async function showFromSheet(widgets: WidgetT[], opts: Opts = {}) {
    const api = await import('../../api/widgets.js');
    const { el } = await strip(widgets, {
      hidden: [{ id: 'h', kind: 'weather', place: 'Paris' }],
      ...opts,
    });
    vi.mocked(api.getWidgets).mockResolvedValue({
      widgets: [...widgets, widget('h', { kind: 'weather', starred: true })],
      limit: 8,
      temperatureUnit: 'C',
      hidden: [],
    });
    addButton(el).click();
    await flush();
    dialog()!.querySelector<HTMLButtonElement>('[aria-label^="Show on Month"]')!.click();
    await flush();
    await flush();
    return el;
  }

  it('month: showing a hidden widget is announced', async () => {
    const el = await showFromSheet(two());
    expect(live(el)).toBe('Weather shown on Month');
  });

  it('today: a second Weather star is announced again', async () => {
    const api = await import('../../api/widgets.js');
    const star = (id: string) => ({ widget: widget(id, { kind: 'weather', starred: true }) });
    vi.mocked(api.patchWidget).mockResolvedValueOnce(star('a'));
    const { el } = await strip(
      [
        widget('a', { kind: 'weather', starred: false }),
        widget('b', { kind: 'weather', starred: false }),
      ],
      todayPage,
    );
    stars(el)[0]!.click();
    await flush();
    const save = deferred();
    vi.mocked(api.patchWidget).mockReturnValueOnce(save.promise);
    stars(el)[1]!.click();
    await flush();
    expect(live(el)).toBe('');
    save.resolve(star('b') as never);
    await flush();
    expect(live(el)).toBe('Weather shown on Month');
  });

  it('month: a second Weather shown from the sheet is announced again', async () => {
    const api = await import('../../api/widgets.js');
    const { el } = await strip(two(), {
      hidden: [
        { id: 'h', kind: 'weather', place: 'Paris' },
        { id: 'i', kind: 'weather', place: 'Oslo' },
      ],
    });
    const show = async (place: string) => {
      addButton(el).click();
      await flush();
      dialog()!
        .querySelector<HTMLButtonElement>(`[aria-label="Show on Month: Weather, ${place}"]`)!
        .click();
      await flush();
    };
    vi.mocked(api.getWidgets).mockResolvedValue({
      widgets: two(),
      limit: 8,
      temperatureUnit: 'C',
      hidden: [{ id: 'i', kind: 'weather', place: 'Oslo' }],
    });
    await show('Paris');
    expect(live(el)).toBe('Weather shown on Month');
    const save = deferred();
    vi.mocked(api.patchWidget).mockReturnValueOnce(save.promise);
    await show('Oslo');
    expect(live(el)).toBe('');
  });

  it('month: Undo is announced, each time', async () => {
    const api = await import('../../api/widgets.js');
    vi.mocked(api.putWidgetsOrder).mockResolvedValue({
      widgets: two(),
      limit: 8,
      temperatureUnit: 'C',
    });
    const { el } = await strip(two());
    await remove(el, 0);
    expect(live(el)).toBe('');
    undoButton()!.click();
    await flush();
    await flush();
    expect(live(el)).toBe('Weather shown on Month');
    useToast().toasts.splice(0);
    await flush();
    await remove(el, 0);
    expect(live(el)).toBe('');
  });

  const seven = () => Array.from({ length: 7 }, (_, i) => widget(`w${i}`, { starred: true }));

  it('month: showing the 8th widget focuses its menu, as the Add button is now disabled', async () => {
    const el = await showFromSheet(seven());
    expect(addButton(el).disabled).toBe(true);
    expect(focusedId()).toBe('h');
  });

  it('month: adding the 8th widget focuses its menu', async () => {
    const api = await import('../../api/widgets.js');
    vi.mocked(api.createWidget).mockResolvedValue({ widget: widget('new') });
    const { el } = await strip(seven(), {
      types: [type('spend_pace', 'Spend pace'), type('stocks', 'Stocks')],
    });
    addButton(el).focus();
    addButton(el).click();
    await flush();
    dialog()!.querySelector<HTMLButtonElement>('[data-kind="stocks"] button')!.click();
    await flush();
    await flush();
    expect(focusedId()).toBe('new');
  });

  it('month: a failed unstar puts focus back on the widget that returned', async () => {
    const api = await import('../../api/widgets.js');
    const save = deferred();
    vi.mocked(api.patchWidget).mockReturnValue(save.promise);
    const { el } = await strip(two());
    await remove(el, 0);
    expect(focusedId()).toBe('b');
    save.reject(new TypeError('offline'));
    await flush();
    expect(focusedId()).toBe('a');
  });

  it('today: a failed delete puts focus back on the widget that returned', async () => {
    const api = await import('../../api/widgets.js');
    const del = deferred();
    vi.mocked(api.deleteWidget).mockReturnValue(del.promise);
    const { el } = await strip(two(), todayPage);
    await remove(el, 0);
    await confirm();
    expect(focusedId()).toBe('b');
    del.reject(new TypeError('offline'));
    await flush();
    expect(focusedId()).toBe('a');
  });

  describe('lists that move', () => {
    // No animation frames: a transition that started never ends, so a leaving widget stays.
    beforeEach(() => vi.stubGlobal('requestAnimationFrame', () => 0));
    afterEach(() => vi.unstubAllGlobals());
    const three = () => [...two(), widget('c', { starred: true })];
    const frame = (el: HTMLElement, id: string) =>
      el.querySelector<HTMLElement>(`[data-widget-id="${id}"]`)!;

    it('the first list appears without an enter transition', async () => {
      const api = await import('../../api/widgets.js');
      const { el } = await strip(two());
      expect(el.querySelector('.desk-list-enter-active')).toBeNull();
      const added = widget('d', { starred: true });
      vi.mocked(api.createWidget).mockResolvedValue({ widget: added });
      vi.mocked(api.getWidgets).mockResolvedValue({
        widgets: [...two(), added],
        limit: 8,
        temperatureUnit: 'C',
      });
      [...frame(el, 'a').querySelectorAll('button')]
        .find((b) => b.textContent?.trim() === 'Duplicate')!
        .click();
      await flush();
      expect(frame(el, 'd').classList).toContain('desk-list-enter-active');
    });

    it('a leaving widget is inert and keeps its size', async () => {
      const { el } = await strip(three());
      const b = frame(el, 'b');
      stubOffsets(b, 120);
      await remove(el, 1, 1);
      expect(b.isConnected).toBe(true);
      expect(b.hasAttribute('inert')).toBe(true);
      expect(b.classList).toContain('desk-list-leave-active');
      expect([b.style.width, b.style.height, b.style.left, b.style.top]).toEqual([
        '100px',
        '100px',
        '0px',
        '120px',
      ]);
    });

    it('focus after a removal goes to the next widget that stays, never the leaving one', async () => {
      const { el } = await strip(three());
      await remove(el, 0, 1);
      expect(frame(el, 'a')).not.toBeNull();
      expect(focusedId()).toBe('b');
    });

    it('removing a second widget while the first is leaving focuses one that stays', async () => {
      const { el } = await strip(three());
      await remove(el, 0, 1);
      await remove(el, 0, 1);
      expect(frame(el, 'a')).not.toBeNull();
      expect(frame(el, 'b')).not.toBeNull();
      expect(focusedId()).toBe('c');
    });
  });

  it('today: a second click on a star is ignored while the first is saving', async () => {
    const api = await import('../../api/widgets.js');
    const save = deferred();
    vi.mocked(api.patchWidget).mockReturnValueOnce(save.promise);
    const { el } = await strip(two(false), todayPage);
    stars(el)[0]!.click();
    await flush();
    stars(el)[0]!.click();
    await flush();
    expect(api.patchWidget).toHaveBeenCalledTimes(1);
    expect(stars(el)[0]!.disabled).toBe(false);
    save.resolve({ widget: widget('a', { starred: true }) } as never);
    await flush();
    stars(el)[0]!.click();
    await flush();
    expect(api.patchWidget).toHaveBeenCalledTimes(2);
  });
});

describe('WidgetStrip: left before the first load answered', () => {
  it('starts no poller', async () => {
    const api = await import('../../api/widgets.js');
    let answer!: (v: WidgetsResponseT) => void;
    vi.mocked(api.getWidgets).mockReturnValue(new Promise((r) => (answer = r)));
    vi.mocked(api.getWidgetTypes).mockResolvedValue({ types: [] });
    const { default: WidgetStrip } = await import('./WidgetStrip.vue');
    const { useWidgetsStore } = await import('../../stores/widgets.js');
    const pinia = createPinia();
    setActivePinia(pinia);
    const start = vi.spyOn(useWidgetsStore(), 'start');
    const el = document.createElement('div');
    const app = createApp(WidgetStrip, { page: 'month' }).use(pinia);
    app.mount(el);
    app.unmount();
    answer({ widgets: [], limit: 8, temperatureUnit: 'C' });
    await new Promise((r) => setTimeout(r, 0));
    expect(start).not.toHaveBeenCalled();
  });
});

describe('WidgetStrip: rain and UV, countdown, world clock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Only the clock and timers: the strip's own setup waits on real microtasks.
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-12-30T23:58:30Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  const asOf = '2026-12-30T23:00:00Z';
  const rain = widget('r1', {
    kind: 'rain_uv',
    asOf,
    figures: {
      place: 'Leeds',
      days: [{ date: '2026-12-30', rainChancePct: 70, uvIndex: 2 }],
      observedAt: asOf,
      attribution: 'Weather data by Open-Meteo.com',
    },
  });
  const countdown = widget('c1', {
    kind: 'countdown',
    asOf,
    settings: { dates: [{ name: 'Party', date: '2026-12-31' }] },
    figures: { timeZone: 'Europe/London', dates: [{ name: 'Party', date: '2026-12-31' }] },
  });
  const clock = widget('k1', {
    kind: 'world_clock',
    asOf,
    figures: { timeZone: 'Europe/London', cities: [{ name: 'Tokyo', timeZone: 'Asia/Tokyo' }] },
  });

  async function start(widgets: WidgetT[]) {
    const api = await import('../../api/widgets.js');
    vi.mocked(api.getWidgets).mockResolvedValue({ widgets, limit: 8, temperatureUnit: 'C' });
    vi.mocked(api.getWidgetTypes).mockResolvedValue({ types: [] });
    const { default: WidgetStrip } = await import('./WidgetStrip.vue');
    const pinia = createPinia();
    setActivePinia(pinia);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const app = createApp(WidgetStrip, { page: 'month' }).use(pinia);
    app.mount(el);
    await vi.advanceTimersByTimeAsync(0);
    await nextTick();
    return { el, app };
  }
  const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ');

  it('draws the three widgets, with the Open-Meteo credit for rain', async () => {
    const { el, app } = await start([rain, countdown, clock]);
    expect(text(el)).toContain('70% chance of rain');
    expect(text(el)).toContain('Party');
    expect(text(el)).toContain('Tokyo');
    expect(el.querySelector('.desk-widget-attribution')!.textContent).toContain('Open-Meteo');
    app.unmount();
  });

  it('draws air quality, and credits CAMS only when it has figures', async () => {
    const air = widget('a1', {
      kind: 'air_quality',
      asOf,
      figures: {
        place: 'Leeds',
        index: 25,
        pm25: 3.3,
        pm10: 6.2,
        no2: 13.8,
        o3: 66,
        observedAt: asOf,
        attribution: 'Air quality by CAMS ENSEMBLE data provider, via Open-Meteo.com',
      },
    });
    const { el, app } = await start([air]);
    expect(text(el)).toContain('25 Fair European AQI');
    expect(el.querySelector('.desk-widget-attribution')!.textContent).toBe(
      'Air quality by CAMS ENSEMBLE data provider, via Open-Meteo.com',
    );
    app.unmount();
    document.body.innerHTML = '';
    const none = await start([widget('a2', { kind: 'air_quality', asOf }), countdown]);
    expect(none.el.querySelector('.desk-widget-attribution')).toBeNull();
    none.app.unmount();
  });

  it('asks for headlines only when a phone tile is opened, under its own closed line', async () => {
    const { getNews } = await import('../../api/news.js');
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    }));
    const headlines = widget('h1', { kind: 'headlines', asOf, figures: {} });
    const { el, app } = await start([headlines]);
    expect(text(el)).toContain('Top headlines');
    expect(el.querySelector('.desk-widget-summary')!.textContent).toBe(
      'The newest from your topics',
    );
    expect(getNews).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 1);
    el.querySelector<HTMLButtonElement>('[data-testid="widget-toggle"]')!.click();
    await vi.advanceTimersByTimeAsync(0);
    await nextTick();
    expect(getNews).toHaveBeenCalledTimes(1);
    app.unmount();
  });

  it('moves the clock on the minute and the countdown past midnight from the list it has', async () => {
    const { el, app } = await start([countdown, clock]);
    expect(text(el)).toContain('Tomorrow');
    expect(text(el)).toMatch(/08:58/);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(text(el)).toMatch(/08:59/);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(text(el)).toContain('Today');
    app.unmount();
  });

  it('opens the settings from "No dates coming up"', async () => {
    const past = { ...countdown, figures: { timeZone: 'Europe/London', dates: [] } } as WidgetT;
    const { el, app } = await start([past]);
    const add = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Add a date')!;
    // Vue ignores an event stamped no later than its listener: move the frozen clock on.
    vi.setSystemTime(Date.now() + 1);
    add.click();
    await vi.advanceTimersByTimeAsync(0);
    await nextTick();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Widget settings');
    app.unmount();
  });

  it.each([
    ['the button has gone', true],
    ['the button is still there', false],
  ])('closing the settings from "Add a date" keeps focus when %s', async (_name, added) => {
    const past = { ...countdown, figures: { timeZone: 'Europe/London', dates: [] } } as WidgetT;
    const { el, app } = await start([past]);
    const { useWidgetsStore } = await import('../../stores/widgets.js');
    const add = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Add a date')!;
    add.focus();
    vi.setSystemTime(Date.now() + 1);
    add.click();
    await vi.advanceTimersByTimeAsync(0);
    await nextTick();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.contains(document.activeElement)).toBe(true);
    if (added) {
      useWidgetsStore().widgets = [countdown];
      await nextTick();
    }
    vi.setSystemTime(Date.now() + 1);
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await vi.advanceTimersByTimeAsync(0);
    await nextTick();
    expect(document.activeElement).toBe(
      added ? el.querySelector('[data-testid="widget-grip"]') : add,
    );
    app.unmount();
  });

  it('survives an unreadable zone or date, and a kind it does not know', async () => {
    const broken = [
      {
        ...countdown,
        figures: { timeZone: 'No/Zone', dates: [{ name: 'Party', date: 'x' }] },
      },
      {
        ...clock,
        figures: { timeZone: 'Europe/London', cities: [{ name: 'Atlantis', timeZone: 'No/Zone' }] },
      },
      widget('u1', { kind: 'tide_times' as never, asOf, figures: {} as never }),
      widget('w1', { asOf }),
    ] as WidgetT[];
    const { el, app } = await start(broken);
    expect(el.querySelectorAll('[data-testid="widget-frame"]:not([inert])')).toHaveLength(4);
    expect(text(el)).toContain('Atlantis');
    expect(text(el)).toContain('not available');
    expect(text(el)).toContain('Tide times');
    expect(text(el)).toContain('This widget is unavailable right now.');
    app.unmount();
  });
});

describe('WidgetStrip attribution colour', () => {
  it('uses the ground text token', () => {
    const src = readFileSync(resolve(__dirname, 'WidgetStrip.vue'), 'utf-8');
    expect(src).toMatch(/\.desk-widget-attribution \{[^}]*color: var\(--color-fg-muted-ground\);/);
  });
});

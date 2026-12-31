import { createPinia, setActivePinia } from 'pinia';
import { toRaw } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as WidgetsApiModule from '../api/widgets.js';
import type * as ClientModule from '../api/client.js';
import type { WidgetsResponseT, WidgetT } from '@desk/contracts';
import { ApiError } from '../api/client.js';

vi.mock('../api/widgets.js', async () => {
  const actual = await vi.importActual<typeof WidgetsApiModule>('../api/widgets.js');
  return {
    ...actual,
    getWidgets: vi.fn(),
    getWidgetTypes: vi.fn(),
    createWidget: vi.fn(),
    patchWidget: vi.fn(),
    deleteWidget: vi.fn(),
    postWidgetsRefresh: vi.fn(),
    putWidgetsOrder: vi.fn(),
  };
});

vi.mock('../pwa/widgetsLast.js', () => ({ keepWidgets: vi.fn(), dropWidgets: vi.fn() }));

vi.mock('../api/client.js', async () => {
  const actual = await vi.importActual<typeof ClientModule>('../api/client.js');
  return { ...actual, apiFetch: vi.fn() };
});

const NOW = new Date('2026-10-03T12:00:00Z');

const widget = (over: Partial<WidgetT> = {}): WidgetT =>
  ({
    id: 'w1',
    kind: 'spend_pace',
    position: 0,
    settings: {},
    state: 'ready',
    asOf: NOW.toISOString(),
    ...over,
  }) as WidgetT;

const response = (widgets: WidgetT[]): WidgetsResponseT => ({
  widgets,
  limit: 8,
  temperatureUnit: 'C',
});

function setVisibility(value: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { value, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

async function setup() {
  const api = await import('../api/widgets.js');
  const { useWidgetsStore } = await import('./widgets.js');
  return { api, store: useWidgetsStore() };
}

describe('Widgets store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    setVisibility('visible');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('load() stores widgets, limit and unit', async () => {
    const { api, store } = await setup();
    vi.mocked(api.getWidgets).mockResolvedValue(response([widget()]));
    await store.load();
    expect(store.widgets).toHaveLength(1);
    expect(store.limit).toBe(8);
    expect(store.temperatureUnit).toBe('C');
    expect(store.loading).toBe(false);
  });

  it('setTemperatureUnit sends PATCH /me and updates state', async () => {
    const { store } = await setup();
    const { apiFetch } = await import('../api/client.js');
    vi.mocked(apiFetch).mockResolvedValue({ user: {} });
    await store.setTemperatureUnit('F');
    expect(apiFetch).toHaveBeenCalledWith('/me', {
      method: 'PATCH',
      body: JSON.stringify({ temperatureUnit: 'F' }),
    });
    expect(store.temperatureUnit).toBe('F');
  });

  it('types() fetches the catalogue', async () => {
    const { api, store } = await setup();
    vi.mocked(api.getWidgetTypes).mockResolvedValue({ types: [] });
    await store.types();
    expect(api.getWidgetTypes).toHaveBeenCalledOnce();
  });

  it('add() appends, patch() replaces and remove() drops the widget', async () => {
    const { api, store } = await setup();
    store.widgets = [widget()];
    vi.mocked(api.createWidget).mockResolvedValue({ widget: widget({ id: 'w2', position: 1 }) });
    await store.add({ kind: 'spend_pace' });
    expect(store.widgets.map((w) => w.id)).toEqual(['w1', 'w2']);

    vi.mocked(api.patchWidget).mockResolvedValue({ widget: widget({ id: 'w2', state: 'stale' }) });
    await store.patch('w2', { settings: {} });
    expect(store.widgets[1]?.state).toBe('stale');

    vi.mocked(api.deleteWidget).mockResolvedValue(undefined);
    await store.remove('w1');
    expect(store.widgets.map((w) => w.id)).toEqual(['w2']);
  });

  it('add() keeps a star the caller asks for', async () => {
    const { api, store } = await setup();
    store.open('today');
    vi.mocked(api.createWidget).mockResolvedValue({ widget: widget({ starred: true }) });
    await store.add({ kind: 'spend_pace', starred: true });
    expect(api.createWidget).toHaveBeenCalledWith({ kind: 'spend_pace', starred: true });
  });

  it('reorder() sends the full id list and applies the returned order', async () => {
    const { api, store } = await setup();
    store.widgets = [widget({ id: 'a' }), widget({ id: 'b' }), widget({ id: 'c' })];
    vi.mocked(api.putWidgetsOrder).mockResolvedValue(
      response([widget({ id: 'c' }), widget({ id: 'a' }), widget({ id: 'b' })]),
    );
    await store.reorder(['c', 'a', 'b']);
    expect(api.putWidgetsOrder).toHaveBeenCalledWith(['c', 'a', 'b'], 'month');
    expect(store.widgets.map((w) => w.id)).toEqual(['c', 'a', 'b']);
  });

  it('reorder() restores the previous order and rethrows on failure', async () => {
    const { api, store } = await setup();
    store.widgets = [widget({ id: 'a' }), widget({ id: 'b' })];
    vi.mocked(api.putWidgetsOrder).mockRejectedValue(new ApiError('internal', 'x', 500));
    await expect(store.reorder(['b', 'a'])).rejects.toThrow();
    expect(store.widgets.map((w) => w.id)).toEqual(['a', 'b']);
  });

  it('remove() drops the widget at once and puts it back in its place on failure', async () => {
    const { api, store } = await setup();
    store.widgets = [widget({ id: 'a' }), widget({ id: 'b' }), widget({ id: 'c' })];
    let fail!: (e: unknown) => void;
    vi.mocked(api.deleteWidget).mockReturnValue(new Promise((_, reject) => (fail = reject)));

    const removing = store.remove('b');
    expect(store.widgets.map((w) => w.id)).toEqual(['a', 'c']);

    fail(new ApiError('internal', 'x', 500));
    await expect(removing).rejects.toThrow();
    expect(store.widgets.map((w) => w.id)).toEqual(['a', 'b', 'c']);
  });

  it('setTemperatureUnit() switches at once and switches back on failure', async () => {
    const { store } = await setup();
    const { apiFetch } = await import('../api/client.js');
    let fail!: (e: unknown) => void;
    vi.mocked(apiFetch).mockReturnValue(new Promise((_, reject) => (fail = reject)));

    const saving = store.setTemperatureUnit('F');
    expect(store.temperatureUnit).toBe('F');

    fail(new ApiError('internal', 'x', 500));
    await expect(saving).rejects.toThrow();
    expect(store.temperatureUnit).toBe('C');
  });

  it('duplicate() posts kind and duplicateOf and appends', async () => {
    const { api, store } = await setup();
    store.widgets = [widget({ id: 'a', kind: 'currency' })];
    vi.mocked(api.createWidget).mockResolvedValue({
      widget: widget({ id: 'a2', kind: 'currency', position: 1 }),
    });
    await store.duplicate('a');
    expect(api.createWidget).toHaveBeenCalledWith({
      kind: 'currency',
      duplicateOf: 'a',
      starred: true,
    });
    expect(store.widgets.map((w) => w.id)).toEqual(['a', 'a2']);
  });

  it('maps a 401 to session_expired and never stores it as a widget cause', async () => {
    const { api, store } = await setup();
    store.widgets = [widget()];
    vi.mocked(api.getWidgets).mockRejectedValue(new ApiError('unauthenticated', 'x', 401));
    await expect(store.load()).rejects.toThrow();
    expect(store.error).toBe('session_expired');
    expect(store.widgets[0]?.cause).toBeUndefined();
  });

  it('derives offline from the device and network failures, never a server error', async () => {
    const { api, store } = await setup();
    vi.mocked(api.getWidgets).mockRejectedValue(new ApiError('internal', 'x', 500));
    await expect(store.load()).rejects.toThrow();
    expect(store.isOffline()).toBe(false);

    vi.mocked(api.getWidgets).mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(store.load()).rejects.toThrow();
    expect(store.isOffline()).toBe(true);

    vi.mocked(api.getWidgets).mockResolvedValue(response([]));
    await store.load();
    expect(store.isOffline()).toBe(false);

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(store.isOffline()).toBe(true);
  });

  describe('refreshIfStale()', () => {
    it('posts when a widget is in the stale state', async () => {
      const { api, store } = await setup();
      vi.mocked(api.postWidgetsRefresh).mockResolvedValue({ queued: 1 });
      store.widgets = [widget({ state: 'stale' })];
      await store.refreshIfStale(NOW);
      expect(api.postWidgetsRefresh).toHaveBeenCalledOnce();
    });

    it('posts when a reading is older than one hour', async () => {
      const { api, store } = await setup();
      vi.mocked(api.postWidgetsRefresh).mockResolvedValue({ queued: 1 });
      store.widgets = [widget({ asOf: '2026-10-03T10:59:00Z' })];
      await store.refreshIfStale(NOW);
      expect(api.postWidgetsRefresh).toHaveBeenCalledOnce();
    });

    it('does not post when every reading is inside its window', async () => {
      const { api, store } = await setup();
      store.widgets = [widget({ asOf: '2026-10-03T11:30:00Z' })];
      await store.refreshIfStale(NOW);
      expect(api.postWidgetsRefresh).not.toHaveBeenCalled();
    });

    it('does not post with no widgets', async () => {
      const { api, store } = await setup();
      await store.refreshIfStale(NOW);
      expect(api.postWidgetsRefresh).not.toHaveBeenCalled();
    });

    it('ignores a stale stocks widget (a server job refreshes it)', async () => {
      const { api, store } = await setup();
      store.widgets = [widget({ id: 's1', kind: 'stocks', state: 'stale', asOf: '2026-09-30' })];
      expect(await store.refreshIfStale(NOW)).toBe(false);
      expect(api.postWidgetsRefresh).not.toHaveBeenCalled();
    });

    it('posts once for stocks plus a stale weather widget', async () => {
      const { api, store } = await setup();
      vi.mocked(api.postWidgetsRefresh).mockResolvedValue({ queued: 1 });
      store.widgets = [
        widget({ id: 's1', kind: 'stocks', asOf: '2026-09-30' }),
        widget({ id: 'w2', kind: 'weather', state: 'stale' }),
      ];
      await store.refreshIfStale(NOW);
      expect(api.postWidgetsRefresh).toHaveBeenCalledOnce();
    });

    it('does not post for stocks plus a fresh weather widget', async () => {
      const { api, store } = await setup();
      store.widgets = [
        widget({ id: 's1', kind: 'stocks', asOf: '2026-09-30' }),
        widget({ id: 'w2', kind: 'weather' }),
      ];
      await store.refreshIfStale(NOW);
      expect(api.postWidgetsRefresh).not.toHaveBeenCalled();
    });

    it('treats 429 as not an error', async () => {
      const { api, store } = await setup();
      vi.mocked(api.postWidgetsRefresh).mockRejectedValue(
        new ApiError('rate_limited', 'x', 429, { retryAfterSeconds: 30 }),
      );
      store.widgets = [widget({ state: 'stale' })];
      await store.refreshIfStale(NOW);
      expect(store.error).toBeNull();
    });
  });

  describe('polling', () => {
    it('polls GET /widgets every five minutes and stops on stop()', async () => {
      const { api, store } = await setup();
      vi.mocked(api.getWidgets).mockResolvedValue(response([]));
      store.start();
      await vi.advanceTimersByTimeAsync(299_999);
      expect(api.getWidgets).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(api.getWidgets).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(300_000);
      expect(api.getWidgets).toHaveBeenCalledTimes(2);
      store.stop();
      await vi.advanceTimersByTimeAsync(900_000);
      expect(api.getWidgets).toHaveBeenCalledTimes(2);
    });

    it('does not fire while the tab is hidden', async () => {
      const { api, store } = await setup();
      vi.mocked(api.getWidgets).mockResolvedValue(response([]));
      store.start();
      setVisibility('hidden');
      await vi.advanceTimersByTimeAsync(900_000);
      expect(api.getWidgets).not.toHaveBeenCalled();
      store.stop();
    });

    it('on becoming visible refreshes only when a reading is past its window', async () => {
      const { api, store } = await setup();
      vi.mocked(api.getWidgets).mockResolvedValue(response([]));
      vi.mocked(api.postWidgetsRefresh).mockResolvedValue({ queued: 1 });
      store.widgets = [widget({ asOf: '2026-10-03T11:30:00Z' })];
      store.start();

      setVisibility('hidden');
      setVisibility('visible');
      await vi.advanceTimersByTimeAsync(0);
      expect(api.postWidgetsRefresh).not.toHaveBeenCalled();

      store.widgets = [widget({ state: 'stale' })];
      setVisibility('hidden');
      setVisibility('visible');
      await vi.advanceTimersByTimeAsync(0);
      expect(api.postWidgetsRefresh).toHaveBeenCalledOnce();
      store.stop();
    });
  });

  describe('warm()', () => {
    it('starts one GET /widgets and one GET /widgets/types; takeWarm() hands them out once', async () => {
      const { api, store } = await setup();
      vi.mocked(api.getWidgets).mockResolvedValue(response([widget()]));
      vi.mocked(api.getWidgetTypes).mockResolvedValue({ types: [] });
      store.warm('month');
      store.warm('month');
      const warm = store.takeWarm('month');
      expect(warm).toBeDefined();
      await Promise.all([warm!.load, warm!.types]);
      expect(api.getWidgets).toHaveBeenCalledOnce();
      expect(api.getWidgetTypes).toHaveBeenCalledOnce();
      expect(store.widgets).toHaveLength(1);
      expect(store.takeWarm('month')).toBeUndefined();
    });

    it('takeWarm() finds what warm() started when one caller has the raw store (seen in e2e)', async () => {
      const { api, store } = await setup();
      vi.mocked(api.getWidgets).mockResolvedValue(response([widget()]));
      vi.mocked(api.getWidgetTypes).mockResolvedValue({ types: [] });
      toRaw(store).warm('month');
      const warm = store.takeWarm('month');
      expect(warm).toBeDefined();
      await Promise.all([warm!.load, warm!.types]);
      expect(api.getWidgets).toHaveBeenCalledOnce();
    });
  });

  it('warm() on the raw store switches page like the proxy does', async () => {
    const { api, store } = await setup();
    vi.mocked(api.getWidgets).mockResolvedValue(response([widget()]));
    vi.mocked(api.getWidgetTypes).mockResolvedValue({ types: [] });
    store.open('today');
    await toRaw(store).warm('month').load;
    expect(api.getWidgets).toHaveBeenLastCalledWith('month');
    expect(store.page).toBe('month');
    expect(store.$state.page).toBe('month');
    expect(store.widgets).toHaveLength(1);
    expect(store.takeWarm('month')).toBeDefined();
  });

  describe('refresh on open (spec 003 R7)', () => {
    it('start() posts when a reading is stale or old, then reloads once', async () => {
      const { api, store } = await setup();
      vi.mocked(api.getWidgets).mockResolvedValue(response([]));
      vi.mocked(api.postWidgetsRefresh).mockResolvedValue({ queued: 1 });
      store.widgets = [widget({ asOf: '2026-10-03T10:59:00Z' })];
      store.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(api.postWidgetsRefresh).toHaveBeenCalledOnce();
      expect(api.getWidgets).toHaveBeenCalledOnce();
      store.stop();
    });

    it('start() does not post when every reading is fresh', async () => {
      const { api, store } = await setup();
      store.widgets = [widget({ asOf: '2026-10-03T11:30:00Z' })];
      store.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(api.postWidgetsRefresh).not.toHaveBeenCalled();
      expect(api.getWidgets).not.toHaveBeenCalled();
      store.stop();
    });

    it('a 429 neither reloads nor throws', async () => {
      const { api, store } = await setup();
      vi.mocked(api.postWidgetsRefresh).mockRejectedValue(new ApiError('rate_limited', 'x', 429));
      store.widgets = [widget({ state: 'stale' })];
      store.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(api.postWidgetsRefresh).toHaveBeenCalledOnce();
      expect(api.getWidgets).not.toHaveBeenCalled();
      store.stop();
    });

    it('a second start() owner does not post again', async () => {
      const { api, store } = await setup();
      vi.mocked(api.getWidgets).mockResolvedValue(response([widget({ state: 'stale' })]));
      vi.mocked(api.postWidgetsRefresh).mockResolvedValue({ queued: 1 });
      store.widgets = [widget({ state: 'stale' })];
      store.start();
      store.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(api.postWidgetsRefresh).toHaveBeenCalledOnce();
      store.stop();
      store.stop();
    });

    it('refreshIfStale() reports whether it posted', async () => {
      const { api, store } = await setup();
      vi.mocked(api.postWidgetsRefresh).mockResolvedValue({ queued: 1 });
      expect(await store.refreshIfStale(NOW)).toBe(false);
      store.widgets = [widget({ state: 'stale' })];
      expect(await store.refreshIfStale(NOW)).toBe(true);
    });
  });

  describe('polling ownership (T071)', () => {
    const POLL = 300_000;

    it('start(); start(); stop() keeps the timer and the visibility listener alive', async () => {
      const { api, store } = await setup();
      vi.mocked(api.getWidgets).mockResolvedValue(response([]));
      vi.mocked(api.postWidgetsRefresh).mockResolvedValue({ queued: 1 });
      store.start();
      store.start();
      store.stop();

      await vi.advanceTimersByTimeAsync(POLL);
      expect(api.getWidgets).toHaveBeenCalledTimes(1);

      vi.mocked(api.getWidgets).mockClear();
      store.widgets = [widget({ state: 'stale' })]; // the poll's load() replaced them
      setVisibility('hidden');
      setVisibility('visible');
      await vi.advanceTimersByTimeAsync(0);
      expect(api.postWidgetsRefresh).toHaveBeenCalledOnce();
      expect(api.getWidgets).toHaveBeenCalledOnce();

      store.stop();
      vi.mocked(api.getWidgets).mockClear();
      vi.mocked(api.postWidgetsRefresh).mockClear();
      await vi.advanceTimersByTimeAsync(POLL * 2);
      setVisibility('hidden');
      setVisibility('visible');
      await vi.advanceTimersByTimeAsync(0);
      expect(api.getWidgets).not.toHaveBeenCalled();
      expect(api.postWidgetsRefresh).not.toHaveBeenCalled();
    });

    it('a remount (new start() before the old stop()) leaves polling running', async () => {
      const { api, store } = await setup();
      vi.mocked(api.getWidgets).mockResolvedValue(response([]));
      store.start(); // old strip
      store.start(); // new strip
      store.stop(); // old strip unmounts late
      await vi.advanceTimersByTimeAsync(POLL);
      expect(api.getWidgets).toHaveBeenCalledTimes(1);
      store.stop();
    });

    it('two pinias do not interfere', async () => {
      const { api, store: a } = await setup();
      vi.mocked(api.getWidgets).mockResolvedValue(response([]));
      setActivePinia(createPinia());
      const { useWidgetsStore } = await import('./widgets.js');
      const b = useWidgetsStore();
      a.start();
      b.start();
      a.stop();
      await vi.advanceTimersByTimeAsync(POLL);
      expect(api.getWidgets).toHaveBeenCalledTimes(1); // b's timer only
      b.stop();
      await vi.advanceTimersByTimeAsync(POLL * 2);
      expect(api.getWidgets).toHaveBeenCalledTimes(1);
    });

    it('extra stop() calls never throw or go negative', async () => {
      const { api, store } = await setup();
      vi.mocked(api.getWidgets).mockResolvedValue(response([]));
      store.stop();
      store.stop();
      store.start();
      await vi.advanceTimersByTimeAsync(POLL);
      expect(api.getWidgets).toHaveBeenCalledTimes(1);
      store.stop();
    });
  });

  describe('pages', () => {
    const three = () => [widget({ id: 'a' }), widget({ id: 'b' }), widget({ id: 'c' })];
    const ids = (list: { id: string }[]) => list.map((w) => w.id);
    const fail = new ApiError('internal', 'x', 500);
    function deferred<T>() {
      let resolve!: (v: T) => void;
      let reject!: (e: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    }

    it('open(page) on a different page clears the list; on the same page keeps it', async () => {
      const { api, store } = await setup();
      expect(store.page).toBe('month');
      vi.mocked(api.getWidgets).mockResolvedValue({
        ...response([widget()]),
        limit: 3,
        hidden: [{ id: 'h', kind: 'sunrise' }],
      });
      await store.load();
      expect(api.getWidgets).toHaveBeenCalledWith('month');
      store.error = 'session_expired';
      store.open('month');
      expect(store.widgets).toHaveLength(1);
      expect(store.hidden).toHaveLength(1);
      store.open('today');
      expect(store.page).toBe('today');
      expect(store.widgets).toEqual([]);
      expect(store.hidden).toEqual([]);
      expect(store.error).toBeNull();
      expect(store.limit).toBe(8);
    });

    it('a late answer for the page just left is ignored', async () => {
      const { api, store } = await setup();
      const month = deferred<WidgetsResponseT>();
      vi.mocked(api.getWidgets).mockReturnValueOnce(month.promise);
      const late = store.load();
      store.open('today');
      expect(store.loading).toBe(false);
      vi.mocked(api.getWidgets).mockResolvedValue(response([widget({ id: 't' })]));
      await store.load();
      month.resolve(response([widget({ id: 'm' })]));
      await late;
      expect(ids(store.widgets)).toEqual(['t']);
    });

    it('a late failure for the page just left leaves no error behind', async () => {
      const { api, store } = await setup();
      const month = deferred<WidgetsResponseT>();
      vi.mocked(api.getWidgets).mockReturnValueOnce(month.promise);
      const late = store.load();
      store.open('today');
      month.reject(new TypeError('Failed to fetch'));
      await expect(late).rejects.toThrow();
      expect(store.error).toBeNull();
      expect(store.isOffline()).toBe(false);
    });

    it("takeWarm('today') returns nothing after warm('month')", async () => {
      const { api, store } = await setup();
      vi.mocked(api.getWidgets).mockResolvedValue(response([]));
      vi.mocked(api.getWidgetTypes).mockResolvedValue({ types: [] });
      store.warm('month');
      expect(store.takeWarm('today')).toBeUndefined();
    });

    it('warm() starts again after another page was open, even if never taken', async () => {
      const { api, store } = await setup();
      vi.mocked(api.getWidgets).mockResolvedValue(response([widget()]));
      vi.mocked(api.getWidgetTypes).mockResolvedValue({ types: [] });
      await store.warm('month').load;
      store.open('today');
      await store.warm('month').load;
      expect(api.getWidgets).toHaveBeenCalledTimes(2);
      expect(store.widgets).toHaveLength(1);
    });

    it('add and duplicate send starred true on month and false on today', async () => {
      const { api, store } = await setup();
      vi.mocked(api.createWidget).mockResolvedValue({ widget: widget({ id: 'n' }) });
      store.widgets = [widget({ id: 'a', kind: 'weather' })];
      await store.add({ kind: 'spend_pace' });
      await store.duplicate('a');
      store.open('today');
      store.widgets = [widget({ id: 'a', kind: 'weather' })];
      await store.add({ kind: 'spend_pace' });
      await store.duplicate('a');
      expect(vi.mocked(api.createWidget).mock.calls.map(([b]) => b.starred)).toEqual([
        true,
        true,
        false,
        false,
      ]);
    });

    it('a late add or patch for Month does not touch Today', async () => {
      const { api, store } = await setup();
      store.widgets = three();
      const added = deferred<{ widget: WidgetT }>();
      const patched = deferred<{ widget: WidgetT }>();
      vi.mocked(api.createWidget).mockReturnValue(added.promise);
      vi.mocked(api.patchWidget).mockReturnValue(patched.promise);
      const adding = store.add({ kind: 'spend_pace' });
      const patching = store.patch('t', { settings: {} });
      store.open('today');
      store.widgets = [widget({ id: 't' })];
      added.resolve({ widget: widget({ id: 'n' }) });
      patched.resolve({ widget: widget({ id: 't', state: 'stale' }) });
      await Promise.all([adding, patching]);
      expect(ids(store.widgets)).toEqual(['t']);
      expect(store.widgets[0]?.state).toBe('ready');
    });

    it('a late Month rollback does not overwrite Today', async () => {
      const { api, store } = await setup();
      store.widgets = three();
      const saves = [deferred<never>(), deferred<never>(), deferred<never>(), deferred<never>()];
      vi.mocked(api.putWidgetsOrder).mockReturnValue(saves[0]!.promise);
      vi.mocked(api.deleteWidget).mockReturnValue(saves[1]!.promise);
      vi.mocked(api.patchWidget)
        .mockReturnValueOnce(saves[2]!.promise)
        .mockReturnValueOnce(saves[3]!.promise);
      store.widgets = store.widgets.map((w) => ({ ...w, starred: false }));
      const writes = [
        store.reorder(['c', 'b', 'a']),
        store.remove('a'),
        store.unstar('b'),
        store.star('c', false),
      ];
      store.open('today');
      store.widgets = [widget({ id: 'c', starred: true })];
      saves.forEach((s) => s.reject(fail));
      for (const w of writes) await expect(w).rejects.toThrow();
      expect(ids(store.widgets)).toEqual(['c']);
      expect(store.widgets[0]?.starred).toBe(true);
    });

    it('a late Month reorder answer does not overwrite Today', async () => {
      const { api, store } = await setup();
      store.widgets = three();
      const saved = deferred<WidgetsResponseT>();
      vi.mocked(api.putWidgetsOrder).mockReturnValue(saved.promise);
      const writing = store.reorder(['c', 'b', 'a']);
      store.open('today');
      store.widgets = [widget({ id: 't' })];
      saved.resolve(response(three()));
      await writing;
      expect(ids(store.widgets)).toEqual(['t']);
    });

    it('star on today updates that widget at once and puts it back if the save fails', async () => {
      const { api, store } = await setup();
      store.open('today');
      store.widgets = [widget({ id: 'a', starred: false }), widget({ id: 'b', starred: false })];
      const save = deferred<never>();
      vi.mocked(api.patchWidget).mockReturnValue(save.promise);
      const starring = store.star('b', true);
      expect(api.patchWidget).toHaveBeenCalledWith('b', { starred: true });
      expect(store.widgets.map((w) => w.starred)).toEqual([false, true]);
      save.reject(new ApiError('month_full', 'x', 409));
      await expect(starring).rejects.toThrow();
      expect(store.widgets.map((w) => w.starred)).toEqual([false, false]);
    });

    it('unstar on month removes the widget; undo puts it back at its old index', async () => {
      const { api, store } = await setup();
      store.widgets = [
        widget({ id: 'a' }),
        widget({ id: 'b', kind: 'weather', place: { name: 'Leeds' } as WidgetT['place'] }),
        widget({ id: 'c' }),
      ];
      vi.mocked(api.patchWidget).mockResolvedValue({ widget: widget({ id: 'b' }) });
      const undo = await store.unstar('b');
      expect(api.patchWidget).toHaveBeenCalledWith('b', { starred: false });
      expect(ids(store.widgets)).toEqual(['a', 'c']);
      expect(store.hidden).toEqual([{ id: 'b', kind: 'weather', place: 'Leeds' }]);

      vi.mocked(api.getWidgets).mockResolvedValue(
        response([widget({ id: 'a' }), widget({ id: 'c' }), widget({ id: 'b' })]),
      );
      vi.mocked(api.putWidgetsOrder).mockResolvedValue(response(three()));
      await undo();
      expect(api.patchWidget).toHaveBeenLastCalledWith('b', { starred: true });
      expect(api.getWidgets).toHaveBeenCalledWith('month', { fresh: true });
      expect(api.putWidgetsOrder).toHaveBeenCalledWith(['a', 'b', 'c'], 'month');
      expect(ids(store.widgets)).toEqual(['a', 'b', 'c']);
      expect(store.hidden).toEqual([]);
    });

    it('undo orders the ids Month has now, with the old index clamped', async () => {
      const { api, store } = await setup();
      store.widgets = three();
      vi.mocked(api.patchWidget).mockResolvedValue({ widget: widget({ id: 'c' }) });
      const undo = await store.unstar('c');
      vi.mocked(api.getWidgets).mockResolvedValue(
        response([widget({ id: 'c' }), widget({ id: 'd' })]),
      );
      vi.mocked(api.putWidgetsOrder).mockResolvedValue(
        response([widget({ id: 'd' }), widget({ id: 'c' })]),
      );
      await undo();
      expect(api.putWidgetsOrder).toHaveBeenCalledWith(['d', 'c'], 'month');
    });

    it('undo pressed on Today saves the Month order and only stars the widget there', async () => {
      const { api, store } = await setup();
      store.widgets = three();
      vi.mocked(api.patchWidget).mockResolvedValue({ widget: widget({ id: 'b' }) });
      const undo = await store.unstar('b');
      store.open('today');
      store.widgets = [widget({ id: 'x', starred: true }), widget({ id: 'b', starred: false })];
      vi.mocked(api.getWidgets).mockResolvedValue(
        response([widget({ id: 'a' }), widget({ id: 'c' }), widget({ id: 'b' })]),
      );
      vi.mocked(api.putWidgetsOrder).mockResolvedValue(response(three()));
      await undo();
      expect(api.putWidgetsOrder).toHaveBeenCalledWith(['a', 'b', 'c'], 'month');
      expect(ids(store.widgets)).toEqual(['x', 'b']);
      expect(store.widgets[1]?.starred).toBe(true);
    });

    it('unstar rolls back when the save fails, and a failed undo rejects', async () => {
      const { api, store } = await setup();
      store.widgets = three();
      vi.mocked(api.patchWidget).mockRejectedValueOnce(fail);
      await expect(store.unstar('b')).rejects.toThrow();
      expect(ids(store.widgets)).toEqual(['a', 'b', 'c']);
      expect(store.hidden).toEqual([]);

      vi.mocked(api.patchWidget).mockResolvedValueOnce({ widget: widget({ id: 'b' }) });
      const undo = await store.unstar('b');
      vi.mocked(api.patchWidget).mockRejectedValueOnce(fail);
      await expect(undo()).rejects.toThrow();
      expect(api.getWidgets).not.toHaveBeenCalled();
    });

    it('showHidden stars the widget and reloads month', async () => {
      const { api, store } = await setup();
      store.hidden = [{ id: 'h', kind: 'sunrise' }];
      vi.mocked(api.patchWidget).mockResolvedValue({ widget: widget({ id: 'h' }) });
      vi.mocked(api.getWidgets).mockResolvedValue({
        ...response([widget({ id: 'h' })]),
        hidden: [],
      });
      await store.showHidden('h');
      expect(api.patchWidget).toHaveBeenCalledWith('h', { starred: true });
      expect(api.getWidgets).toHaveBeenCalledWith('month', { fresh: true });
      expect(ids(store.widgets)).toEqual(['h']);
      expect(store.hidden).toEqual([]);
    });

    it('month, today, month: the first answer, arriving last, is ignored', async () => {
      const { api, store } = await setup();
      const first = deferred<WidgetsResponseT>();
      vi.mocked(api.getWidgets).mockReturnValueOnce(first.promise);
      const late = store.load();
      store.open('today');
      store.open('month');
      vi.mocked(api.getWidgets).mockResolvedValue(response([widget({ id: 'new' })]));
      await store.load();
      first.resolve(response([widget({ id: 'old' })]));
      await late;
      expect(ids(store.widgets)).toEqual(['new']);
    });

    it('of two loads on one page only the newest counts, whichever answers first', async () => {
      const { api, store } = await setup();
      const older = deferred<WidgetsResponseT>();
      const newer = deferred<WidgetsResponseT>();
      vi.mocked(api.getWidgets)
        .mockReturnValueOnce(older.promise)
        .mockReturnValueOnce(newer.promise);
      const a = store.load();
      const b = store.load();
      older.reject(new TypeError('Failed to fetch'));
      await expect(a).rejects.toThrow();
      expect(store.loading).toBe(true);
      expect(store.error).toBeNull();
      expect(store.networkFailed).toBe(false);
      newer.resolve(response([widget({ id: 'new' })]));
      await b;
      expect(store.loading).toBe(false);

      const slow = deferred<WidgetsResponseT>();
      vi.mocked(api.getWidgets).mockReturnValueOnce(slow.promise);
      const c = store.load();
      vi.mocked(api.getWidgets).mockResolvedValueOnce(response([widget({ id: 'newest' })]));
      await store.load();
      slow.resolve(response([widget({ id: 'old' })]));
      await c;
      expect(ids(store.widgets)).toEqual(['newest']);
    });

    it('a rollback after a round trip to another page is dropped', async () => {
      const { api, store } = await setup();
      store.widgets = three();
      const save = deferred<never>();
      vi.mocked(api.deleteWidget).mockReturnValue(save.promise);
      const removing = store.remove('a');
      store.open('today');
      store.open('month');
      store.widgets = [widget({ id: 'fresh' })];
      save.reject(fail);
      await expect(removing).rejects.toThrow();
      expect(ids(store.widgets)).toEqual(['fresh']);
    });

    it('a load started before a successful reorder cannot restore the old order', async () => {
      const { api, store } = await setup();
      store.widgets = three();
      const poll = deferred<WidgetsResponseT>();
      // The read that follows the write gets what the server has by then.
      vi.mocked(api.getWidgets)
        .mockReturnValueOnce(poll.promise)
        .mockResolvedValue(
          response([widget({ id: 'c' }), widget({ id: 'b' }), widget({ id: 'a' })]),
        );
      const polling = store.load();
      vi.mocked(api.putWidgetsOrder).mockResolvedValue(
        response([widget({ id: 'c' }), widget({ id: 'b' }), widget({ id: 'a' })]),
      );
      await store.reorder(['c', 'b', 'a']);
      poll.resolve(response(three()));
      await polling;
      expect(ids(store.widgets)).toEqual(['c', 'b', 'a']);
      expect(store.loading).toBe(false);
    });

    it.each(['before', 'after'])(
      'a load started before an unstar, answering %s the save, does not bring the widget back',
      async (when) => {
        const { api, store } = await setup();
        store.widgets = three();
        const poll = deferred<WidgetsResponseT>();
        const save = deferred<{ widget: WidgetT }>();
        vi.mocked(api.getWidgets)
          .mockReturnValueOnce(poll.promise)
          .mockResolvedValue(response([widget({ id: 'a' }), widget({ id: 'c' })]));
        vi.mocked(api.patchWidget).mockReturnValue(save.promise);
        const polling = store.load();
        const unstarring = store.unstar('b');
        if (when === 'before') {
          poll.resolve(response(three()));
          await polling;
        }
        save.resolve({ widget: widget({ id: 'b' }) });
        await unstarring;
        poll.resolve(response(three()));
        await polling;
        expect(ids(store.widgets)).toEqual(['a', 'c']);
        expect(store.loading).toBe(false);
      },
    );

    it('an unstar answered after leaving Month adds nothing to hidden', async () => {
      const { api, store } = await setup();
      store.widgets = three();
      const save = deferred<{ widget: WidgetT }>();
      vi.mocked(api.patchWidget).mockReturnValue(save.promise);
      const unstarring = store.unstar('b');
      store.open('today');
      save.resolve({ widget: widget({ id: 'b' }) });
      await unstarring;
      expect(store.hidden).toEqual([]);
    });

    it.each([
      ['re-read', 'getWidgets'],
      ['reorder', 'putWidgetsOrder'],
    ] as const)('undo reloads and rejects when the %s fails', async (_, call) => {
      const { api, store } = await setup();
      store.widgets = three();
      vi.mocked(api.patchWidget).mockResolvedValue({ widget: widget({ id: 'b' }) });
      const undo = await store.unstar('b');
      vi.mocked(api.getWidgets).mockResolvedValue(response(three()));
      vi.mocked(api.putWidgetsOrder).mockResolvedValue(response(three()));
      vi.mocked(api[call]).mockRejectedValueOnce(fail);
      await expect(undo()).rejects.toThrow();
      expect(api.getWidgets).toHaveBeenLastCalledWith('month', { fresh: true });
      expect(ids(store.widgets)).toEqual(['a', 'b', 'c']);
    });

    it('showHidden resolves when the reload fails; the widget is starred', async () => {
      const { api, store } = await setup();
      store.hidden = [{ id: 'h', kind: 'sunrise' }];
      vi.mocked(api.patchWidget).mockResolvedValue({ widget: widget({ id: 'h' }) });
      vi.mocked(api.getWidgets).mockRejectedValue(fail);
      await store.showHidden('h');
      expect(store.error).not.toBeNull();
      expect(store.hidden).toEqual([]);
    });

    it('showHidden away from Month only stars the widget', async () => {
      const { api, store } = await setup();
      store.open('today');
      store.widgets = [widget({ id: 'h', starred: false })];
      vi.mocked(api.patchWidget).mockResolvedValue({ widget: widget({ id: 'h' }) });
      await store.showHidden('h');
      expect(store.widgets[0]?.starred).toBe(true);
      expect(api.getWidgets).not.toHaveBeenCalled();
    });

    it('a reload that follows a refresh asks past the offline cache', async () => {
      const { api, store } = await setup();
      vi.mocked(api.postWidgetsRefresh).mockResolvedValue({ queued: 1 });
      vi.mocked(api.getWidgets).mockResolvedValue(response([widget({ state: 'stale' })]));
      await store.refreshNow();
      expect(api.getWidgets).toHaveBeenLastCalledWith('month', { fresh: true });
      vi.mocked(api.getWidgets).mockClear();
      store.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(api.getWidgets).toHaveBeenLastCalledWith('month', { fresh: true });
      vi.mocked(api.getWidgets).mockClear();
      setVisibility('hidden');
      setVisibility('visible');
      await vi.advanceTimersByTimeAsync(0);
      expect(api.getWidgets).toHaveBeenLastCalledWith('month', { fresh: true });
      store.stop();
    });

    it('reorder sends the current page', async () => {
      const { api, store } = await setup();
      store.open('today');
      vi.mocked(api.putWidgetsOrder).mockResolvedValue(response([]));
      await store.reorder(['a']);
      expect(api.putWidgetsOrder).toHaveBeenCalledWith(['a'], 'today');
    });
  });

  it('is not imported by the month or Today stores', async () => {
    const fs = await import('node:fs');
    for (const f of ['expenses.ts', 'today.ts']) {
      expect(fs.readFileSync(`${process.cwd()}/src/stores/${f}`, 'utf8')).not.toMatch(/widgets/);
    }
  });
});

describe('Widgets store: a write outdates a load already under way', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.resetAllMocks();
  });
  const later = <T>() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
    return { promise, resolve, reject };
  };
  const ids = (store: { widgets: WidgetT[] }) => store.widgets.map((w) => w.id);

  it.each(['answers', 'fails'])(
    'add: a first load that %s late is replaced by a fresh one',
    async (how) => {
      const { api, store } = await setup();
      const first = later<WidgetsResponseT>();
      vi.mocked(api.getWidgets)
        .mockReturnValueOnce(first.promise)
        .mockResolvedValue(response([widget({ id: 'old' }), widget({ id: 'new' })]));
      vi.mocked(api.createWidget).mockResolvedValue({ widget: widget({ id: 'new' }) });
      const loading = store.load();
      await store.add({ kind: 'spend_pace' });
      if (how === 'answers') first.resolve(response([widget({ id: 'old' })]));
      else first.reject(new TypeError('offline'));
      await loading;
      expect(ids(store)).toEqual(['old', 'new']);
      expect(store.loading).toBe(false);
      expect(store.error).toBeNull();
    },
  );

  it('add: a load that already brought the new widget does not double it', async () => {
    const { api, store } = await setup();
    const save = later<{ widget: WidgetT }>();
    vi.mocked(api.createWidget).mockReturnValue(save.promise);
    vi.mocked(api.getWidgets).mockResolvedValue(response([widget({ id: 'new' })]));
    const adding = store.add({ kind: 'spend_pace' });
    await store.load();
    save.resolve({ widget: widget({ id: 'new' }) });
    await adding;
    expect(ids(store)).toEqual(['new']);
  });

  it('remove: an old answer cannot bring the widget back', async () => {
    const { api, store } = await setup();
    const poll = later<WidgetsResponseT>();
    vi.mocked(api.getWidgets)
      .mockReturnValueOnce(poll.promise)
      .mockResolvedValue(response([widget({ id: 'b' })]));
    vi.mocked(api.deleteWidget).mockResolvedValue(undefined as never);
    store.widgets = [widget({ id: 'a' }), widget({ id: 'b' })];
    const loading = store.load();
    await store.remove('a');
    poll.resolve(response([widget({ id: 'a' }), widget({ id: 'b' })]));
    await loading;
    expect(ids(store)).toEqual(['b']);
  });

  it('remove: an answer that lands while the delete is saving is filtered again', async () => {
    const { api, store } = await setup();
    const del = later<never>();
    vi.mocked(api.deleteWidget).mockReturnValue(del.promise);
    vi.mocked(api.getWidgets).mockResolvedValue(
      response([widget({ id: 'a' }), widget({ id: 'b' })]),
    );
    store.widgets = [widget({ id: 'a' }), widget({ id: 'b' })];
    const removing = store.remove('a');
    await store.load();
    del.resolve(undefined as never);
    await removing;
    expect(ids(store)).toEqual(['b']);
  });

  it.each(['patch', 'star', 'showHidden'] as const)(
    '%s: an old answer is dropped and a fresh load follows',
    async (action) => {
      const { api, store } = await setup();
      const poll = later<WidgetsResponseT>();
      const after = response([widget({ id: 'a', state: 'stale' })]);
      vi.mocked(api.getWidgets).mockReturnValueOnce(poll.promise).mockResolvedValue(after);
      vi.mocked(api.patchWidget).mockResolvedValue({ widget: after.widgets[0]! });
      store.open('today');
      store.widgets = [widget({ id: 'a' })];
      const loading = store.load();
      if (action === 'patch') await store.patch('a', {});
      else if (action === 'star') await store.star('a', true);
      else await store.showHidden('a');
      poll.resolve(response([widget({ id: 'a' })]));
      await loading;
      expect(store.widgets[0]!.state).toBe('stale');
      expect(api.getWidgets).toHaveBeenCalledTimes(2);
    },
  );
});

describe('Widgets store: refreshNow reads past the offline cache only if the server was reached', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.resetAllMocks();
  });

  it.each([
    ['succeeded', undefined, true],
    ['answered 429', new ApiError('rate_limited', 'x', 429), true],
    ['failed on the network', new TypeError('offline'), false],
  ])('the POST %s', async (_, failure, fresh) => {
    const { api, store } = await setup();
    vi.mocked(api.getWidgets).mockResolvedValue(response([widget()]));
    if (failure) vi.mocked(api.postWidgetsRefresh).mockRejectedValue(failure);
    else vi.mocked(api.postWidgetsRefresh).mockResolvedValue({ queued: 1 });
    await store.refreshNow().catch(() => {});
    expect(vi.mocked(api.getWidgets).mock.calls).toEqual([
      fresh ? ['month', { fresh: true }] : ['month'],
    ]);
    expect(store.widgets).toHaveLength(1);
  });
});

describe('Widgets store: the offline cache after a write', () => {
  const two = () => [widget({ id: 'a' }), widget({ id: 'b' })];
  const down = new TypeError('Failed to fetch');
  const ids = (list: { id: string }[]) => list.map((w) => w.id);

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
  });

  async function loaded() {
    const { api, store } = await setup();
    const cache = await import('../pwa/widgetsLast.js');
    vi.mocked(api.getWidgets).mockResolvedValue(response(two()));
    vi.mocked(api.createWidget).mockResolvedValue({ widget: widget({ id: 'c' }) });
    vi.mocked(api.patchWidget).mockResolvedValue({ widget: widget({ id: 'a' }) });
    vi.mocked(api.putWidgetsOrder).mockResolvedValue(response(two()));
    vi.mocked(api.deleteWidget).mockResolvedValue(undefined);
    await store.load();
    vi.mocked(api.getWidgets).mockClear();
    return { api, store, cache };
  }
  type Loaded = Awaited<ReturnType<typeof loaded>>;

  const writes: [string, (s: Loaded['store']) => Promise<unknown>][] = [
    ['add', (s) => s.add({ kind: 'spend_pace' })],
    ['patch', (s) => s.patch('a', { settings: {} })],
    ['star', (s) => s.star('a', true)],
    ['unstar', (s) => s.unstar('a')],
    ['showHidden', (s) => s.showHidden('a')],
    ['reorder', (s) => s.reorder(['b', 'a'])],
    ['remove', (s) => s.remove('a')],
  ];

  it.each(writes)('%s: each page is read past the cache once', async (_, write) => {
    const { api, store } = await loaded();
    await write(store);
    for (const page of ['month', 'today'] as const) {
      store.open(page);
      vi.mocked(api.getWidgets).mockClear();
      await store.load(); // showHidden has already read Month
      await store.load();
      const calls = vi.mocked(api.getWidgets).mock.calls;
      expect(calls.at(-1)).toEqual([page]);
      if (!(page === 'month' && _ === 'showHidden'))
        expect(calls[0]).toEqual([page, { fresh: true }]);
    }
  });

  it('undo marks both pages again', async () => {
    const { api, store } = await loaded();
    const undo = await store.unstar('a');
    await store.load();
    await undo();
    vi.mocked(api.getWidgets).mockClear();
    store.open('today');
    await store.load();
    expect(api.getWidgets).toHaveBeenCalledWith('today', { fresh: true });
  });

  it('a save that lands after the page changed still marks', async () => {
    const { api, store } = await loaded();
    let done!: () => void;
    vi.mocked(api.deleteWidget).mockReturnValue(new Promise<void>((r) => (done = r)));
    const removing = store.remove('a');
    store.open('today');
    done();
    await removing;
    await store.load();
    expect(api.getWidgets).toHaveBeenCalledWith('today', { fresh: true });
  });

  it('a fresh answer is put in the offline cache, a plain one is left to the service worker', async () => {
    const { store, cache } = await loaded();
    expect(cache.keepWidgets).not.toHaveBeenCalled();
    await store.load(true);
    expect(cache.keepWidgets).toHaveBeenCalledWith('month', response(two()));
  });

  it('offline with no list yet, the cached one is read, and the page stays marked', async () => {
    const { api, store, cache } = await loaded();
    await store.remove('a');
    store.open('today');
    vi.mocked(api.getWidgets).mockRejectedValueOnce(down);
    await store.load();
    expect(vi.mocked(api.getWidgets).mock.calls).toEqual([['today', { fresh: true }], ['today']]);
    expect(ids(store.widgets)).toEqual(['a', 'b']);
    expect(store.isOffline()).toBe(true);
    expect(cache.keepWidgets).not.toHaveBeenCalled();

    vi.mocked(api.getWidgets).mockClear();
    await store.load();
    expect(api.getWidgets).toHaveBeenCalledWith('today', { fresh: true });
  });

  it('offline with a list on screen, it is kept: a cached one could bring a widget back', async () => {
    const { api, store } = await loaded();
    await store.remove('a');
    vi.mocked(api.getWidgets).mockRejectedValue(down);
    await expect(store.load()).rejects.toThrow();
    expect(api.getWidgets).toHaveBeenCalledOnce();
    expect(ids(store.widgets)).toEqual(['b']);
    expect(store.isOffline()).toBe(true);
  });
});

describe('Widgets store: a failed write undoes only itself', () => {
  const three = () => [widget({ id: 'a' }), widget({ id: 'b' }), widget({ id: 'c' })];
  const ids = (list: { id: string }[]) => list.map((w) => w.id);
  const error = new ApiError('internal', 'x', 500);

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
  });

  function held<T>() {
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((_, r) => (reject = r));
    return { promise, fail: () => reject(error) };
  }

  it('remove: another widget removed meanwhile stays gone, one added stays', async () => {
    const { api, store } = await setup();
    store.widgets = three();
    const first = held<void>();
    vi.mocked(api.deleteWidget).mockReturnValueOnce(first.promise).mockResolvedValue(undefined);
    vi.mocked(api.createWidget).mockResolvedValue({ widget: widget({ id: 'd' }) });
    const removing = store.remove('a');
    await store.remove('c');
    await store.add({ kind: 'spend_pace' });
    first.fail();
    await expect(removing).rejects.toThrow();
    expect(ids(store.widgets)).toEqual(['a', 'b', 'd']);
  });

  it('unstar: another widget removed meanwhile stays gone', async () => {
    const { api, store } = await setup();
    store.widgets = three();
    const first = held<never>();
    vi.mocked(api.patchWidget).mockReturnValue(first.promise);
    vi.mocked(api.deleteWidget).mockResolvedValue(undefined);
    const unstarring = store.unstar('b');
    await store.remove('a');
    first.fail();
    await expect(unstarring).rejects.toThrow();
    expect(ids(store.widgets)).toEqual(['c', 'b']); // at its old index
  });

  it('reorder: the old order comes back, keeping a widget added meanwhile', async () => {
    const { api, store } = await setup();
    store.widgets = three();
    const save = held<never>();
    vi.mocked(api.putWidgetsOrder).mockReturnValue(save.promise);
    vi.mocked(api.createWidget).mockResolvedValue({ widget: widget({ id: 'd' }) });
    vi.mocked(api.deleteWidget).mockResolvedValue(undefined);
    const ordering = store.reorder(['c', 'b', 'a']);
    await store.add({ kind: 'spend_pace' });
    await store.remove('b');
    save.fail();
    await expect(ordering).rejects.toThrow();
    expect(ids(store.widgets)).toEqual(['a', 'c', 'd']);
  });
});

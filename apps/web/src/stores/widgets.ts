import { defineStore } from 'pinia';
import { reactive, toRaw } from 'vue';
import type {
  HiddenWidgetT,
  TemperatureUnitT,
  WidgetCreateT,
  WidgetPageT,
  WidgetPatchT,
  WidgetsResponseT,
  WidgetT,
  WidgetTypeT,
} from '@desk/contracts';
import { MONTH_WIDGET_LIMIT } from '@desk/core';
import {
  createWidget,
  deleteWidget,
  getWidgets,
  getWidgetTypes,
  patchWidget,
  postWidgetsRefresh,
  putWidgetsOrder,
} from '../api/widgets.js';
import { ApiError, apiFetch } from '../api/client.js';
import { toPanelErrorKind, type PanelErrorKind } from '../utils/errors.js';

const POLL_MS = 5 * 60 * 1000;
/** research R7: a reading older than an hour is past its window. */
const WINDOW_MS = 60 * 60 * 1000;

/** Polling state per store instance, counted by owner: a remounted strip calls start() before the
 * old one's stop(), so only the last stop() may tear the timer down. */
interface Poll {
  handle: ReturnType<typeof setTimeout> | null;
  onVisibility: (() => void) | null;
  users: number;
}
const polls = new WeakMap<object, Poll>();
/** Requests started early by warm() (the month view), handed to the strip once by takeWarm().
 * open() drops them on a page change, so they are always the current page's. */
const warmed = new WeakMap<object, { load: Promise<void>; types: Promise<WidgetTypeT[]> }>();

export const useWidgetsStore = defineStore('widgets', {
  state: () => ({
    /** Which page's list this is. A write answered after it changed leaves the state alone;
     * reads go through $state, which also works on the raw store (see warm()). */
    page: 'month' as WidgetPageT,
    widgets: [] as WidgetT[],
    /** Month only: unstarred widgets, for its Add sheet. */
    hidden: [] as HiddenWidgetT[],
    limit: MONTH_WIDGET_LIMIT,
    temperatureUnit: 'C' as TemperatureUnitT,
    loading: false,
    error: null as PanelErrorKind | null,
    /** The last fetch died before reaching the server (a TypeError from fetch). */
    networkFailed: false,
  }),

  actions: {
    /** Decided on the device, never inferred from a server error. A method, not a getter:
     * navigator.onLine is not reactive, so a cached getter would go stale. */
    isOffline(): boolean {
      return (typeof navigator !== 'undefined' && navigator.onLine === false) || this.networkFailed;
    },

    /** Switch to a page's list; the same page keeps what is there. */
    open(page: WidgetPageT) {
      if (this.$state.page === page) return;
      this.page = page;
      this.widgets = [];
      this.hidden = [];
      this.limit = MONTH_WIDGET_LIMIT;
      this.error = null;
      this.loading = false;
      warmed.delete(toRaw(this));
    },

    apply(res: WidgetsResponseT) {
      this.widgets = res.widgets;
      this.hidden = res.hidden ?? [];
      this.limit = res.limit;
      this.temperatureUnit = res.temperatureUnit;
    },

    async load() {
      const page = this.$state.page;
      this.loading = true;
      this.error = null;
      try {
        const res = await getWidgets(page);
        if (this.$state.page !== page) return;
        this.apply(res);
        this.networkFailed = false;
      } catch (err) {
        if (this.$state.page === page) {
          this.networkFailed = err instanceof TypeError;
          this.error = toPanelErrorKind(err);
        }
        throw err;
      } finally {
        if (this.$state.page === page) this.loading = false;
      }
    },

    async types(): Promise<WidgetTypeT[]> {
      return (await getWidgetTypes()).types;
    },

    /** Start GET /widgets and /widgets/types before the strip mounts; once per store. */
    warm(page: WidgetPageT) {
      // toRaw: callers reach the store both as Pinia's proxy and as the raw object
      const key = toRaw(this);
      // Writing through the raw object would cut its refs loose from the state; reactive()
      // hands back the existing proxy.
      const store = reactive(key) as unknown as typeof this;
      store.open(page);
      const existing = warmed.get(key);
      if (existing) return existing;
      const load = store.load();
      const types = store.types();
      // The strip handles these when it takes them; this only keeps an unused rejection quiet.
      load.catch(() => {});
      types.catch(() => {});
      const entry = { load, types };
      warmed.set(key, entry);
      return entry;
    },

    takeWarm(page: WidgetPageT) {
      if (this.$state.page !== page) return undefined;
      const key = toRaw(this);
      const w = warmed.get(key);
      warmed.delete(key);
      return w;
    },

    /** Added on Month is starred; added on Today is not. */
    async add(body: WidgetCreateT) {
      const page = this.$state.page;
      const { widget } = await createWidget({ ...body, starred: page === 'month' });
      if (this.$state.page === page) this.widgets.push(widget);
      return widget;
    },

    async duplicate(id: string) {
      const src = this.widgets.find((w) => w.id === id);
      if (!src) return;
      return this.add({ kind: src.kind, duplicateOf: id });
    },

    /** Optimistic: the new order shows at once; a failed save puts the old one back and rethrows. */
    async reorder(ids: string[]) {
      const page = this.$state.page;
      const previous = this.widgets;
      const byId = new Map(previous.map((w) => [w.id, w]));
      this.widgets = ids.flatMap((id) => byId.get(id) ?? []);
      try {
        const res = await putWidgetsOrder(ids, page);
        if (this.$state.page === page) this.apply(res);
      } catch (err) {
        if (this.$state.page === page) this.widgets = previous;
        throw err;
      }
    },

    async patch(id: string, body: WidgetPatchT) {
      const page = this.$state.page;
      const { widget } = await patchWidget(id, body);
      if (this.$state.page === page) {
        this.widgets = this.widgets.map((w) => (w.id === id ? widget : w));
      }
      return widget;
    },

    setStarred(id: string, starred: boolean) {
      this.widgets = this.widgets.map((w) => (w.id === id ? { ...w, starred } : w));
    },

    /** Optimistic: the star flips at once and flips back if the save fails. */
    async star(id: string, on: boolean) {
      const page = this.$state.page;
      const before = this.widgets.find((w) => w.id === id)?.starred ?? !on;
      this.setStarred(id, on);
      try {
        await this.patch(id, { starred: on });
      } catch (err) {
        if (this.$state.page === page) this.setStarred(id, before);
        throw err;
      }
    },

    /** Month's Remove: the widget leaves Month but is kept. Resolves to an undo that puts it back
     * where it was. */
    async unstar(id: string): Promise<() => Promise<void>> {
      const page = this.$state.page;
      const previous = this.widgets;
      const index = previous.findIndex((w) => w.id === id);
      const gone = previous[index];
      this.widgets = previous.filter((w) => w.id !== id);
      try {
        await patchWidget(id, { starred: false });
      } catch (err) {
        if (this.$state.page === page) this.widgets = previous;
        throw err;
      }
      if (gone && this.$state.page === page) {
        const place = gone.place?.name;
        this.hidden = [...this.hidden, { id, kind: gone.kind, ...(place && { place }) }];
      }

      return async () => {
        await patchWidget(id, { starred: true });
        if (this.$state.page === 'today') this.setStarred(id, true);
        // Re-read: ids saved before the removal may be stale, and the API wants the exact set.
        const res = await getWidgets('month');
        const ids = res.widgets.map((w) => w.id).filter((other) => other !== id);
        ids.splice(Math.max(0, Math.min(index, ids.length)), 0, id);
        if (this.$state.page !== 'month') {
          await putWidgetsOrder(ids, 'month');
          return;
        }
        this.apply(res);
        await this.reorder(ids);
      };
    },

    /** From Month's Add sheet: star an unstarred widget, then reload for its figures. */
    async showHidden(id: string) {
      await patchWidget(id, { starred: true });
      if (this.$state.page === 'month') await this.load();
      else this.setStarred(id, true);
    },

    /** Optimistic: the unit switches at once and switches back if the save fails. */
    async setTemperatureUnit(unit: TemperatureUnitT) {
      const previous = this.temperatureUnit;
      this.temperatureUnit = unit;
      try {
        await apiFetch('/me', { method: 'PATCH', body: JSON.stringify({ temperatureUnit: unit }) });
      } catch (err) {
        this.temperatureUnit = previous;
        throw err;
      }
    },

    /** Optimistic: the widget goes at once and returns to its place if the delete fails. */
    async remove(id: string) {
      const page = this.$state.page;
      const previous = this.widgets;
      this.widgets = previous.filter((w) => w.id !== id);
      try {
        await deleteWidget(id);
      } catch (err) {
        if (this.$state.page === page) this.widgets = previous;
        throw err;
      }
    },

    /** POST /widgets/refresh only when a reading is stale or older than its window.
     * Resolves true when it posted, false when nothing was due or the server said 429. */
    async refreshIfStale(now: Date): Promise<boolean> {
      // Stocks carry a date-only asOf and a server job refreshes them (FR-010): never a reason to post.
      const due = this.widgets
        .filter((w) => w.kind !== 'stocks')
        .some((w) => w.state === 'stale' || now.getTime() - new Date(w.asOf).getTime() > WINDOW_MS);
      if (!due) return false;
      try {
        await postWidgetsRefresh();
        return true;
      } catch (err) {
        // 429 is not an error: the next poll shows whatever the server has.
        if (!(err instanceof ApiError && err.code === 'rate_limited')) throw err;
        return false;
      }
    },

    /** The strip's refresh button: ask the server to re-fetch the sources now (a 429 "just
     * asked" is fine), then reload what it has. */
    async refreshNow() {
      try {
        await postWidgetsRefresh();
      } catch (err) {
        if (!(err instanceof ApiError && err.code === 'rate_limited')) throw err;
      } finally {
        await this.load();
      }
    },

    /** Five-minute poll, paused while the tab is hidden; on return, refresh then reload. */
    start() {
      let p = polls.get(this);
      if (!p) polls.set(this, (p = { handle: null, onVisibility: null, users: 0 }));
      p.users++;
      if (p.handle) return;
      const poll = p;
      const tick = () => {
        if (document.visibilityState !== 'hidden') this.load().catch(() => {});
        poll.handle = setTimeout(tick, POLL_MS);
      };
      poll.handle = setTimeout(tick, POLL_MS);
      poll.onVisibility = () => {
        if (document.visibilityState !== 'visible') return;
        // Not silent: load() records its failure in `error` (the strip shows it) before rethrowing;
        // a failed refresh is best-effort and the load that follows shows what the server has.
        void this.refreshIfStale(new Date())
          .catch(() => {})
          .then(() => this.load())
          .catch(() => {});
      };
      document.addEventListener('visibilitychange', poll.onVisibility);
      // R7: refresh on open too, not only when a hidden tab returns.
      void this.refreshIfStale(new Date())
        .then((posted) => (posted ? this.load() : undefined))
        .catch(() => {});
    },

    stop() {
      const p = polls.get(this);
      if (!p || p.users === 0) return;
      if (--p.users > 0) return;
      if (p.handle) clearTimeout(p.handle);
      p.handle = null;
      if (p.onVisibility) document.removeEventListener('visibilitychange', p.onVisibility);
      p.onVisibility = null;
    },
  },
});

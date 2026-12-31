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
import { keepWidgets } from '../pwa/widgetsLast.js';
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
/** What makes an answer out of date. `visit`: open() changed page, so earlier writes and rollbacks
 * no longer apply. `load`: only the newest load() may finish. `writes`: a write saved, so a load
 * started before it holds the old list and is asked again. `changed`: pages whose cached list a
 * write has outdated, so their next read goes past the offline cache. `listed`: this page's list
 * has arrived. */
interface Marks {
  visit: number;
  load: number;
  writes: number;
  changed: Set<WidgetPageT>;
  listed: boolean;
}
const marks = new WeakMap<object, Marks>();
function marksOf(store: object) {
  const key = toRaw(store);
  let m = marks.get(key);
  if (!m) marks.set(key, (m = { visit: 0, load: 0, writes: 0, changed: new Set(), listed: false }));
  return m;
}
/** A write saved. The pages share their widgets, so both lists are out of date. */
function wrote(m: Marks) {
  m.writes++;
  m.changed.add('month').add('today');
}
/** After a failed delete or unstar: put that widget back where it was, and touch nothing else. */
function putBack(list: WidgetT[], widget: WidgetT | undefined, index: number): WidgetT[] {
  if (!widget || list.some((w) => w.id === widget.id)) return list;
  return [...list.slice(0, index), widget, ...list.slice(index)];
}
/** Requests started early by warm() (the month view), handed to the strip once by takeWarm().
 * open() drops them on a page change, so they are always the current page's. */
const warmed = new WeakMap<object, { load: Promise<void>; types: Promise<WidgetTypeT[]> }>();

export const useWidgetsStore = defineStore('widgets', {
  state: () => ({
    /** Which page's list this is; reads go through $state, which also works on the raw store
     * (see warm()). */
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
      const m = marksOf(this);
      m.visit++;
      m.load++;
      m.listed = false;
      this.page = page;
      this.widgets = [];
      this.hidden = [];
      this.limit = MONTH_WIDGET_LIMIT;
      this.error = null;
      this.loading = false;
      warmed.delete(toRaw(this));
    },

    apply(res: WidgetsResponseT) {
      marksOf(this).listed = true;
      this.widgets = res.widgets;
      this.hidden = res.hidden ?? [];
      this.limit = res.limit;
      this.temperatureUnit = res.temperatureUnit;
    },

    /** `fresh` after a write: see getWidgets(). */
    async load(fresh = false): Promise<void> {
      const page = this.$state.page;
      const m = marksOf(this);
      const seq = ++m.load;
      const writes = m.writes;
      let past = fresh || m.changed.has(page);
      let offline = false;
      const current = () => seq === m.load && writes === m.writes;
      /** Still the newest load, but a write landed: ask again, or the strip gets no answer. */
      const outdated = () => seq === m.load && writes !== m.writes;
      this.loading = true;
      this.error = null;
      try {
        let res: WidgetsResponseT;
        try {
          res = await (past ? getWidgets(page, { fresh: true }) : getWidgets(page));
        } catch (err) {
          // Offline with nothing on screen: the cached list is better than none. A list already
          // shown stays, as the cached one may still hold a widget removed since.
          if (!past || m.listed || !(err instanceof TypeError)) throw err;
          past = false;
          offline = true;
          res = await getWidgets(page);
        }
        if (outdated()) return await this.load(true);
        if (!current()) return;
        this.apply(res);
        this.networkFailed = offline;
        if (past) {
          m.changed.delete(page);
          void keepWidgets(page, res);
        }
      } catch (err) {
        if (outdated()) return await this.load(true);
        if (current()) {
          this.networkFailed = err instanceof TypeError;
          this.error = toPanelErrorKind(err);
        }
        throw err;
      } finally {
        if (seq === m.load) this.loading = false;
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

    /** Added on Month is starred; added on Today is not, unless the caller asks. */
    async add(body: WidgetCreateT) {
      const m = marksOf(this);
      const visit = m.visit;
      const starred = this.$state.page === 'month';
      const { widget } = await createWidget({ starred, ...body });
      wrote(m);
      if (m.visit === visit) {
        // A load may have answered during the save and brought the widget already.
        this.widgets = [...this.widgets.filter((w) => w.id !== widget.id), widget];
      }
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
      const m = marksOf(this);
      const visit = m.visit;
      const previous = this.widgets;
      const byId = new Map(previous.map((w) => [w.id, w]));
      // One added since `ids` was read (during a drag) stays, at the end.
      this.widgets = [
        ...ids.flatMap((id) => byId.get(id) ?? []),
        ...previous.filter((w) => !ids.includes(w.id)),
      ];
      try {
        const res = await putWidgetsOrder(ids, page);
        wrote(m);
        if (m.visit === visit) this.apply(res);
      } catch (err) {
        if (m.visit === visit) {
          // The old order, over the list as it is now.
          const rank = new Map(previous.map((w, i) => [w.id, i]));
          const at = (w: WidgetT) => rank.get(w.id) ?? previous.length;
          this.widgets = [...this.widgets].sort((a, b) => at(a) - at(b));
        }
        throw err;
      }
    },

    async patch(id: string, body: WidgetPatchT) {
      const m = marksOf(this);
      const visit = m.visit;
      const { widget } = await patchWidget(id, body);
      wrote(m);
      if (m.visit === visit) {
        this.widgets = this.widgets.map((w) => (w.id === id ? widget : w));
      }
      return widget;
    },

    setStarred(id: string, starred: boolean) {
      this.widgets = this.widgets.map((w) => (w.id === id ? { ...w, starred } : w));
    },

    /** Optimistic: the star flips at once and flips back if the save fails. */
    async star(id: string, on: boolean) {
      const m = marksOf(this);
      const visit = m.visit;
      const before = this.widgets.find((w) => w.id === id)?.starred ?? !on;
      this.setStarred(id, on);
      try {
        await this.patch(id, { starred: on });
      } catch (err) {
        if (m.visit === visit) this.setStarred(id, before);
        throw err;
      }
    },

    /** Month's Remove: the widget leaves Month but is kept. Resolves to an undo that puts it back
     * where it was. */
    async unstar(id: string): Promise<() => Promise<void>> {
      const m = marksOf(this);
      const visit = m.visit;
      const index = this.widgets.findIndex((w) => w.id === id);
      const gone = this.widgets[index];
      this.widgets = this.widgets.filter((w) => w.id !== id);
      try {
        await patchWidget(id, { starred: false });
      } catch (err) {
        if (m.visit === visit) this.widgets = putBack(this.widgets, gone, index);
        throw err;
      }
      wrote(m);
      if (gone && m.visit === visit) {
        // A load may have answered during the save and put the widget back.
        this.widgets = this.widgets.filter((w) => w.id !== id);
        const place = gone.place?.name;
        this.hidden = [...this.hidden, { id, kind: gone.kind, ...(place && { place }) }];
      }

      return async () => {
        await patchWidget(id, { starred: true });
        wrote(m);
        if (this.$state.page === 'today') this.setStarred(id, true);
        try {
          // Re-read: ids saved before the removal may be stale, and the API wants the exact set.
          const res = await getWidgets('month', { fresh: true });
          const ids = res.widgets.map((w) => w.id).filter((other) => other !== id);
          ids.splice(Math.max(0, Math.min(index, ids.length)), 0, id);
          if (this.$state.page !== 'month') {
            await putWidgetsOrder(ids, 'month');
            wrote(m);
            return;
          }
          this.apply(res);
          await this.reorder(ids);
        } catch (err) {
          // Already starred on the server: show it, whatever its place.
          await this.load(true).catch(() => {});
          throw err;
        }
      };
    },

    /** From Month's Add sheet: star an unstarred widget, then reload for its figures. */
    async showHidden(id: string) {
      const m = marksOf(this);
      await patchWidget(id, { starred: true });
      wrote(m);
      if (this.$state.page !== 'month') return this.setStarred(id, true);
      this.hidden = this.hidden.filter((h) => h.id !== id);
      // Starred already, so a failed reload is not a failed action; `error` shows it.
      await this.load(true).catch(() => {});
    },

    /** Optimistic: the unit switches at once and switches back if the save fails. */
    async setTemperatureUnit(unit: TemperatureUnitT) {
      const previous = this.temperatureUnit;
      this.temperatureUnit = unit;
      try {
        await apiFetch('/me', { method: 'PATCH', body: JSON.stringify({ temperatureUnit: unit }) });
        // The lists carry the unit, so a cached one would bring the old unit back.
        wrote(marksOf(this));
      } catch (err) {
        this.temperatureUnit = previous;
        throw err;
      }
    },

    /** Optimistic: the widget goes at once and returns to its place if the delete fails. */
    async remove(id: string) {
      const m = marksOf(this);
      const visit = m.visit;
      const index = this.widgets.findIndex((w) => w.id === id);
      const gone = this.widgets[index];
      this.widgets = this.widgets.filter((w) => w.id !== id);
      try {
        await deleteWidget(id);
      } catch (err) {
        if (m.visit === visit) this.widgets = putBack(this.widgets, gone, index);
        throw err;
      }
      wrote(m);
      if (m.visit === visit) {
        // A load may have answered during the delete and put the widget back.
        this.widgets = this.widgets.filter((w) => w.id !== id);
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
     * asked" is fine), then reload what it has. Unless the server answered, the reload may come
     * from the offline cache. */
    async refreshNow() {
      let reached = false;
      try {
        await postWidgetsRefresh();
        reached = true;
      } catch (err) {
        if (!(err instanceof ApiError && err.code === 'rate_limited')) throw err;
        reached = true;
      } finally {
        await this.load(reached);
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
          .catch(() => false)
          .then((posted) => this.load(posted))
          .catch(() => {});
      };
      document.addEventListener('visibilitychange', poll.onVisibility);
      // R7: refresh on open too, not only when a hidden tab returns.
      void this.refreshIfStale(new Date())
        .then((posted) => (posted ? this.load(true) : undefined))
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

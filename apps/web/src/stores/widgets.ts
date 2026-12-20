import { defineStore } from 'pinia';
import { toRaw } from 'vue';
import type {
  TemperatureUnitT,
  WidgetCreateT,
  WidgetPatchT,
  WidgetT,
  WidgetTypeT,
} from '@desk/contracts';
import { WIDGET_LIMIT } from '@desk/core';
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
/** Requests started early by warm() (the month view), handed to the strip once by takeWarm(). */
const warmed = new WeakMap<object, { load: Promise<void>; types: Promise<WidgetTypeT[]> }>();

export const useWidgetsStore = defineStore('widgets', {
  state: () => ({
    widgets: [] as WidgetT[],
    limit: WIDGET_LIMIT,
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

    async load() {
      this.loading = true;
      this.error = null;
      try {
        const res = await getWidgets();
        this.widgets = res.widgets;
        this.limit = res.limit;
        this.temperatureUnit = res.temperatureUnit;
        this.networkFailed = false;
      } catch (err) {
        this.networkFailed = err instanceof TypeError;
        this.error = toPanelErrorKind(err);
        throw err;
      } finally {
        this.loading = false;
      }
    },

    async types(): Promise<WidgetTypeT[]> {
      return (await getWidgetTypes()).types;
    },

    /** Start GET /widgets and /widgets/types before the strip mounts; once per store. */
    warm() {
      // toRaw: callers reach the store both as Pinia's proxy and as the raw object
      const key = toRaw(this);
      const existing = warmed.get(key);
      if (existing) return existing;
      const load = this.load();
      const types = this.types();
      // The strip handles these when it takes them; this only keeps an unused rejection quiet.
      load.catch(() => {});
      types.catch(() => {});
      const entry = { load, types };
      warmed.set(key, entry);
      return entry;
    },

    takeWarm() {
      const key = toRaw(this);
      const w = warmed.get(key);
      warmed.delete(key);
      return w;
    },

    async add(body: WidgetCreateT) {
      const { widget } = await createWidget(body);
      this.widgets.push(widget);
      return widget;
    },

    async duplicate(id: string) {
      const src = this.widgets.find((w) => w.id === id);
      if (!src) return;
      return this.add({ kind: src.kind, duplicateOf: id });
    },

    /** Optimistic: the new order shows at once; a failed save puts the old one back and rethrows. */
    async reorder(ids: string[]) {
      const previous = this.widgets;
      const byId = new Map(previous.map((w) => [w.id, w]));
      this.widgets = ids.flatMap((id) => byId.get(id) ?? []);
      try {
        this.widgets = (await putWidgetsOrder(ids)).widgets;
      } catch (err) {
        this.widgets = previous;
        throw err;
      }
    },

    async patch(id: string, body: WidgetPatchT) {
      const { widget } = await patchWidget(id, body);
      this.widgets = this.widgets.map((w) => (w.id === id ? widget : w));
      return widget;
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
      const previous = this.widgets;
      this.widgets = previous.filter((w) => w.id !== id);
      try {
        await deleteWidget(id);
      } catch (err) {
        this.widgets = previous;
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

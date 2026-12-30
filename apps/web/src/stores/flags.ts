import { defineStore } from 'pinia';
import { apiFetch, ApiError } from '../api/client.js';
import { readCachedFlags, useSessionStore, writeCachedFlags } from './session.js';

export interface FlagsResponse {
  flags: Record<string, boolean>;
}

export const useFlagsStore = defineStore('flags', {
  state: () => ({
    flags: {} as Record<string, boolean>,
    loadedFor: null as 'auth' | 'public' | null,
    /** The in-flight fetch for `loadedFor`, so a repeat call waits for it instead of returning early. */
    pending: null as Promise<void> | null,
    /** `flags` is the signed-in set as the server just gave it, so it may be kept. */
    fromServer: false,
  }),

  getters: {
    /** Which of Today's panels a provider flag that is on could fill. */
    todayPanels: (state) => {
      const on = (p: string) => state.flags[`panels.${p}`] === true;
      const either = on('microsoft') || on('standards');
      const calendar = either || on('google_calendar');
      const mail = either || on('google_mail');
      return { calendar, mail, any: calendar || mail };
    },
  },

  actions: {
    /** Signed in: GET /flags. Signed out: GET /flags/public (never both). A repeat call in the
     * same auth state is a no-op, so App.vue and the router guard can both call it. An explicit
     * `kind` wins over the session (the guard loads 'auth' before /me has answered). */
    load(forced?: 'auth' | 'public'): Promise<void> | undefined {
      const kind = forced ?? (useSessionStore().user ? 'auth' : 'public');
      if (this.loadedFor === kind) {
        this.keep(); // /flags may have answered before /me said whose they are
        return this.pending ?? undefined;
      }
      this.loadedFor = kind;
      this.fromServer = false;
      const run = this.fetchFlags(kind);
      this.pending = run;
      return run;
    },

    async fetchFlags(kind: 'auth' | 'public') {
      try {
        const res = await apiFetch<FlagsResponse>(kind === 'auth' ? '/flags' : '/flags/public');
        // A body without `flags` must not leave the store undefined: every isOn() would throw.
        if (this.loadedFor !== kind) return;
        this.flags = res.flags ?? {};
        this.fromServer = kind === 'auth';
        this.keep();
      } catch (err) {
        // A late failure of a superseded kind (e.g. a speculative /flags 401) must not wipe the
        // set that replaced it. On error loadedFor is null, so the next load() asks again. Until
        // then a signed-in person keeps the set from last time (offline); anyone else has none,
        // and isOn() is false for missing keys.
        if (this.loadedFor !== kind) return;
        this.loadedFor = null;
        const refused = err instanceof ApiError && err.status === 401;
        this.flags =
          kind === 'auth' && !refused ? (readCachedFlags(useSessionStore().user?.id) ?? {}) : {};
      }
    },

    keep() {
      const user = useSessionStore().user;
      if (this.fromServer && user) writeCachedFlags(user.id, this.flags);
    },

    isOn(key: string): boolean {
      return this.flags[key] === true;
    },
  },
});

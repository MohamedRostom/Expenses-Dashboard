import { defineStore } from 'pinia';
import type { AccentId, CornerId, DesignId, NewsTopicId, SpacingId } from '@desk/contracts';
import { apiFetch, ApiError } from '../api/client.js';
import { applyLook } from '../looks/boot.js';
import { dropWidgets } from '../pwa/widgetsLast.js';

// Local/minimal shape — packages/contracts/src/me.ts will supersede this in a later task.
export interface User {
  id: string;
  email: string;
  defaultCurrency: string;
  theme: 'light' | 'dark' | 'system';
  /** Accent preset id from UserResponse (spec 004 US5). */
  accent?: AccentId;
  /** Spec 006 background-motion prefs from UserResponse. */
  motionPreset?: string;
  motionColour?: string;
  panelsTranslucent?: boolean;
  panelOpacity?: number;
  motionPaused?: boolean;
  /** Free colours (ADR-0008): #rrggbb or null for the default. */
  accentCustom?: string | null;
  groundTint?: string | null;
  navColour?: string | null;
  /** Page font preset (FONT_IDS); absent or 'system' is the default. */
  font?: string;
  /** Dashboard look (spec 2027-01-01): design, corners and spacing ids. */
  design?: DesignId;
  corners?: CornerId;
  spacing?: SpacingId;
  /** News tab topics, in the fixed order; empty means none chosen. */
  newsTopics?: NewsTopicId[];
  newsPerTopic?: number;
  timeZone: string;
  onboardingCompletedAt?: string | null;
  /** From UserResponse; false until the address is confirmed (FR-001). */
  emailVerified?: boolean;
}

const CACHE_KEY = 'desk_cached_user';
const FLAGS_KEY = 'desk_cached_flags';

/** C8: last-known /me response, so a cold start with no network can still render the app shell
 * instead of the router guard's rethrow leaving <RouterView> blank. Never treated as
 * authoritative — a stale cache just means the guard lets a screen render optimistically. */
function readCachedUser(): User | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

/** null forgets the person: their record, their flags, their widget figures and their look. */
function writeCachedUser(user: User | null): void {
  if (!user) {
    void dropWidgets();
    void applyLook(null, false);
  }
  try {
    if (user) localStorage.setItem(CACHE_KEY, JSON.stringify(user));
    else {
      localStorage.removeItem(CACHE_KEY);
      localStorage.removeItem(FLAGS_KEY);
    }
  } catch {
    // ignore — private browsing / storage blocked
  }
}

/** The signed-in flags, kept beside the cached user so a flagged screen still opens offline. */
export function writeCachedFlags(userId: string, flags: Record<string, boolean>): void {
  try {
    localStorage.setItem(FLAGS_KEY, JSON.stringify({ userId, flags }));
  } catch {
    // ignore — private browsing / storage blocked
  }
}

/** The kept flags, only if they are this person's (or, before /me answers, the cached user's). */
export function readCachedFlags(userId = readCachedUser()?.id): Record<string, boolean> | null {
  try {
    const raw = localStorage.getItem(FLAGS_KEY);
    const kept = raw
      ? (JSON.parse(raw) as { userId: string; flags: Record<string, boolean> })
      : null;
    return kept && kept.userId === userId ? kept.flags : null;
  } catch {
    return null;
  }
}

export const useSessionStore = defineStore('session', {
  state: () => ({
    user: null as User | null,
  }),
  actions: {
    /** Sign-in: the answer holds the whole person. */
    signIn(user: User) {
      this.user = user;
      writeCachedUser(user);
    },
    /** A saved change the server has confirmed. It is cached, so the next offline start doesn't
     * undo it; `shown` is the part to put on screen too (`{}` while a newer pick is showing).
     * `this.user` may hold unsaved previews, so the cache is built on the cached copy. */
    saved(server: Partial<User>, shown: Partial<User> = server) {
      if (!this.user || (server.id !== undefined && server.id !== this.user.id)) return;
      const cached = readCachedUser();
      // Someone else's: another tab has signed in since.
      if (!cached || cached.id === this.user.id) {
        writeCachedUser({ ...(cached ?? this.user), ...server });
      }
      this.user = { ...this.user, ...shown };
    },
    async load() {
      try {
        // GET /me returns { user: {...} }, not the User object bare — LoginView/VerifyView/
        // OnboardingView all unwrap `.user` themselves; this used to assign the whole envelope
        // to `this.user`, so `session.user.onboardingCompletedAt` (and every other field) was
        // always undefined after a hard reload, looping an incomplete-onboarding user back to
        // /onboarding forever.
        const res = await apiFetch<{ user: User }>('/me');
        this.user = res.user;
        writeCachedUser(this.user);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          this.clear();
          return;
        }
        // Network error (offline cold start): fall back to the last-known user rather than
        // rethrowing into the router guard, which would abort navigation and blank the app.
        const cached = readCachedUser();
        if (cached) {
          this.user = cached;
          return;
        }
        throw err;
      }
    },
    /** Signs out locally even if the request fails; the server session then expires on its own. */
    async logout() {
      try {
        await apiFetch<void>('/auth/logout', { method: 'POST' });
      } catch {
        // offline or server error: still drop the local session
      } finally {
        this.clear();
      }
    },
    /** Forget the person on this device: sign-out, a 401, a deleted account. */
    clear() {
      this.user = null;
      writeCachedUser(null);
    },
  },
});

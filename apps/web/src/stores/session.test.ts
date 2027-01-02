import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import type * as ClientModule from '../api/client.js';
import { ApiError } from '../api/client.js';
import { useSessionStore, type User } from './session.js';

vi.mock('../api/client.js', async () => {
  const actual = await vi.importActual<typeof ClientModule>('../api/client.js');
  return { ...actual, apiFetch: vi.fn() };
});

const CACHE_KEY = 'desk_cached_user';

const user: User = {
  id: 'u1',
  email: 'a@b.com',
  defaultCurrency: 'GBP',
  theme: 'system',
  accent: 'signal-green',
  timeZone: 'UTC',
};

describe('session store (C8: offline cold start)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('caches the user to localStorage on a successful load', async () => {
    const { apiFetch } = await import('../api/client.js');
    vi.mocked(apiFetch).mockResolvedValue({ user });

    const session = useSessionStore();
    await session.load();

    expect(session.user).toEqual(user);
    expect(JSON.parse(localStorage.getItem(CACHE_KEY)!)).toEqual(user);
  });

  it('unwraps the { user } envelope GET /me returns, not the envelope itself', async () => {
    const onboarded = { ...user, onboardingCompletedAt: '2026-09-19T00:00:00.000Z' };
    const { apiFetch } = await import('../api/client.js');
    vi.mocked(apiFetch).mockResolvedValue({ user: onboarded });

    const session = useSessionStore();
    await session.load();

    // Regression for the double-wrap bug: session.user must be the flat User, so a field like
    // onboardingCompletedAt is readable directly — not nested under session.user.user.
    expect(session.user).toEqual(onboarded);
    expect(session.user?.onboardingCompletedAt).toBe('2026-09-19T00:00:00.000Z');
    expect((session.user as Record<string, unknown> | null)?.['user']).toBeUndefined();
  });

  it('falls back to the cached user on a network error instead of throwing', async () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify(user));
    const { apiFetch } = await import('../api/client.js');
    vi.mocked(apiFetch).mockRejectedValue(new TypeError('Failed to fetch'));

    const session = useSessionStore();
    await expect(session.load()).resolves.toBeUndefined();
    expect(session.user).toEqual(user);
  });

  it('still throws on a network error with no cache to fall back to', async () => {
    const { apiFetch } = await import('../api/client.js');
    vi.mocked(apiFetch).mockRejectedValue(new TypeError('Failed to fetch'));

    const session = useSessionStore();
    await expect(session.load()).rejects.toBeInstanceOf(TypeError);
  });

  it('carries the free colours through the cache, null included', async () => {
    const coloured: User = {
      ...user,
      accentCustom: '#e8c11a',
      groundTint: '#2244aa',
      navColour: null,
    };
    const { apiFetch } = await import('../api/client.js');
    vi.mocked(apiFetch).mockResolvedValueOnce({ user: coloured });
    await useSessionStore().load();
    expect(JSON.parse(localStorage.getItem(CACHE_KEY)!)).toMatchObject({
      accentCustom: '#e8c11a',
      groundTint: '#2244aa',
      navColour: null,
    });

    setActivePinia(createPinia());
    vi.mocked(apiFetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const offline = useSessionStore();
    await offline.load();
    expect(offline.user).toEqual(coloured);
  });

  it('an older cache without the free colours still loads, with the fields absent', async () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify(user));
    const { apiFetch } = await import('../api/client.js');
    vi.mocked(apiFetch).mockRejectedValue(new TypeError('Failed to fetch'));
    const session = useSessionStore();
    await session.load();
    expect(session.user?.email).toBe('a@b.com');
    expect(session.user?.accentCustom).toBeUndefined();
    expect(session.user?.groundTint).toBeUndefined();
    expect(session.user?.navColour).toBeUndefined();
  });

  it('a 401 clears the user and the cache, not falls back to it', async () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify(user));
    const { apiFetch } = await import('../api/client.js');
    vi.mocked(apiFetch).mockRejectedValue(new ApiError('unauthenticated', 'no session', 401));

    const session = useSessionStore();
    await session.load();

    expect(session.user).toBeNull();
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
  });
});

describe('session store: what is kept for offline use goes with the person', () => {
  const del = vi.fn().mockResolvedValue(true);
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    vi.clearAllMocks();
    vi.stubGlobal('caches', { delete: del });
  });
  afterEach(() => vi.unstubAllGlobals());

  function keep() {
    localStorage.setItem(CACHE_KEY, JSON.stringify(user));
    localStorage.setItem('desk_cached_flags', JSON.stringify({ userId: 'u1', flags: {} }));
  }
  function expectGone() {
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
    expect(localStorage.getItem('desk_cached_flags')).toBeNull();
    expect(del).toHaveBeenCalledWith('widgets-last');
  }

  it('on sign-out', async () => {
    keep();
    await useSessionStore().logout();
    expectGone();
  });

  it('on a 401', async () => {
    keep();
    const { apiFetch } = await import('../api/client.js');
    vi.mocked(apiFetch).mockRejectedValue(new ApiError('unauthenticated', 'x', 401));
    await useSessionStore().load();
    expectGone();
  });

  it('on clear(), used after the account is deleted', () => {
    keep();
    const session = useSessionStore();
    session.user = user;
    session.clear();
    expect(session.user).toBeNull();
    expectGone();
  });
});

describe('session store: saved answers are kept for the next offline start', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    vi.clearAllMocks();
  });
  const cached = () => JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as User | null;

  it('signIn() sets the user and caches them', () => {
    const session = useSessionStore();
    session.signIn(user);
    expect(session.user).toEqual(user);
    expect(cached()).toEqual(user);
  });

  it('a saved look is still there after an offline start', async () => {
    useSessionStore().signIn(user);
    useSessionStore().saved({ ...user, design: 'ledger' });

    setActivePinia(createPinia());
    const { apiFetch } = await import('../api/client.js');
    vi.mocked(apiFetch).mockRejectedValue(new TypeError('Failed to fetch'));
    const session = useSessionStore();
    await session.load();
    expect(session.user?.design).toBe('ledger');
  });

  it('caches only what the server confirmed, never an unsaved preview', () => {
    const session = useSessionStore();
    session.signIn(user);
    session.user = { ...user, font: 'serif' };
    session.saved({ id: 'u1', theme: 'dark' });
    expect(session.user).toMatchObject({ font: 'serif', theme: 'dark' });
    expect(cached()).toEqual({ ...user, theme: 'dark' });
  });

  it('can cache a confirmed value without showing it over a newer pick', () => {
    const session = useSessionStore();
    session.signIn(user);
    session.user = { ...user, theme: 'light' };
    session.saved({ id: 'u1', theme: 'dark' }, {});
    expect(session.user.theme).toBe('light');
    expect(cached()?.theme).toBe('dark');
  });

  it('does nothing after clear()', () => {
    const session = useSessionStore();
    session.signIn(user);
    session.clear();
    session.saved({ ...user, theme: 'dark' });
    expect(session.user).toBeNull();
    expect(cached()).toBeNull();
  });

  it("does nothing for another user's answer", () => {
    const session = useSessionStore();
    session.signIn(user);
    session.saved({ id: 'u2', theme: 'dark' });
    expect(session.user).toEqual(user);
    expect(cached()).toEqual(user);
  });

  it("leaves another person's cache alone", () => {
    const session = useSessionStore();
    session.user = user;
    localStorage.setItem(CACHE_KEY, JSON.stringify({ ...user, id: 'u2' }));
    session.saved({ id: 'u1', theme: 'dark' });
    expect(session.user.theme).toBe('dark');
    expect(cached()).toEqual({ ...user, id: 'u2' });
  });
});

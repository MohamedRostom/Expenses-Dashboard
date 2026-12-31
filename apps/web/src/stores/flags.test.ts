import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useFlagsStore } from './flags';
import * as client from '../api/client';
import { useSessionStore } from './session';

vi.mock('../api/client', async () => ({
  ...(await vi.importActual<typeof client>('../api/client')),
  apiFetch: vi.fn(),
}));

describe('FlagsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('loads flags once', async () => {
    const mockFetch = vi.spyOn(client, 'apiFetch').mockResolvedValue({
      flags: { 'panels.today': true, 'panels.google_calendar': false },
    });

    const store = useFlagsStore();
    await store.load();

    expect(mockFetch).toHaveBeenCalledOnce();
    expect(mockFetch).toHaveBeenCalledWith('/flags/public'); // no session user
    expect(store.flags).toEqual({
      'panels.today': true,
      'panels.google_calendar': false,
    });
  });

  it('loads /flags when signed in, and reloads the other endpoint on sign-out', async () => {
    const mockFetch = vi.spyOn(client, 'apiFetch').mockResolvedValue({ flags: {} });
    const session = useSessionStore();
    const store = useFlagsStore();
    session.user = { id: '1' } as never;
    await store.load();
    await store.load(); // same state: no second request
    expect(mockFetch.mock.calls.map((c) => c[0])).toEqual(['/flags']);
    session.user = null;
    await store.load();
    expect(mockFetch.mock.calls.map((c) => c[0])).toEqual(['/flags', '/flags/public']);
  });

  it('isOn returns true for on flags', async () => {
    vi.spyOn(client, 'apiFetch').mockResolvedValue({
      flags: { 'panels.today': true },
    });

    const store = useFlagsStore();
    await store.load();

    expect(store.isOn('panels.today')).toBe(true);
  });

  it('isOn returns false for off flags', async () => {
    vi.spyOn(client, 'apiFetch').mockResolvedValue({
      flags: { 'panels.today': false },
    });

    const store = useFlagsStore();
    await store.load();

    expect(store.isOn('panels.today')).toBe(false);
  });

  it('isOn returns false for unknown keys', async () => {
    vi.spyOn(client, 'apiFetch').mockResolvedValue({
      flags: {},
    });

    const store = useFlagsStore();
    await store.load();

    expect(store.isOn('unknown.flag')).toBe(false);
  });

  it('handles load errors gracefully', async () => {
    vi.spyOn(client, 'apiFetch').mockRejectedValue(new Error('Network error'));

    const store = useFlagsStore();
    await store.load();

    expect(store.flags).toEqual({});
    expect(store.isOn('any.flag')).toBe(false);
  });

  it('an explicit kind overrides the session-derived one', async () => {
    const mockFetch = vi.spyOn(client, 'apiFetch').mockResolvedValue({ flags: { a: true } });
    const store = useFlagsStore(); // no session user
    await store.load('auth');
    expect(mockFetch.mock.calls.map((c) => c[0])).toEqual(['/flags']);
    expect(store.flags).toEqual({ a: true });
  });

  it('a late 401 for auth never wipes a public set loaded meanwhile', async () => {
    let reject!: (e: unknown) => void;
    const mockFetch = vi.spyOn(client, 'apiFetch');
    mockFetch.mockImplementation((path: string) =>
      path === '/flags'
        ? new Promise((_, r) => (reject = r))
        : Promise.resolve({ flags: { p: true } }),
    );
    const store = useFlagsStore();
    const speculative = store.load('auth');
    await store.load(); // signed out: public
    expect(store.flags).toEqual({ p: true });
    reject(new Error('401'));
    await speculative;
    expect(store.flags).toEqual({ p: true });
    expect(store.loadedFor).toBe('public');
  });
});

describe('FlagsStore: flags remembered per person (offline)', () => {
  const on = { flags: { 'panels.today': true } };
  const offline = new TypeError('Failed to fetch');
  const signIn = (id: string) => (useSessionStore().user = { id } as never);
  /** A new page load: nothing in memory, only what the browser kept. */
  const restart = () => setActivePinia(createPinia());

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    vi.clearAllMocks();
  });

  async function remembered(id = '1') {
    signIn(id);
    vi.mocked(client.apiFetch).mockResolvedValue(on);
    await useFlagsStore().load();
    restart();
  }

  it('uses the last signed-in set when /flags cannot be reached, and asks again next time', async () => {
    await remembered();
    signIn('1');
    vi.mocked(client.apiFetch).mockRejectedValue(offline);
    const store = useFlagsStore();
    await store.load();
    expect(store.isOn('panels.today')).toBe(true);
    expect(store.loadedFor).toBeNull();

    vi.mocked(client.apiFetch).mockResolvedValue({ flags: { 'panels.today': false } });
    await store.load();
    expect(store.isOn('panels.today')).toBe(false);
  });

  it('uses the cached user when /me has not answered', async () => {
    await remembered();
    localStorage.setItem('desk_cached_user', JSON.stringify({ id: '1' }));
    vi.mocked(client.apiFetch).mockRejectedValue(offline);
    const store = useFlagsStore();
    await store.load('auth');
    expect(store.isOn('panels.today')).toBe(true);
  });

  it('keeps the set when /flags answers before /me', async () => {
    vi.mocked(client.apiFetch).mockResolvedValue(on);
    await useFlagsStore().load('auth');
    signIn('1');
    await useFlagsStore().load();
    restart();

    signIn('1');
    vi.mocked(client.apiFetch).mockRejectedValue(offline);
    await useFlagsStore().load();
    expect(useFlagsStore().isOn('panels.today')).toBe(true);
  });

  it("never uses another person's set", async () => {
    await remembered('1');
    signIn('2');
    vi.mocked(client.apiFetch).mockRejectedValue(offline);
    await useFlagsStore().load();
    expect(useFlagsStore().flags).toEqual({});
  });

  it('does not use it after a 401', async () => {
    await remembered();
    signIn('1');
    vi.mocked(client.apiFetch).mockRejectedValue(new client.ApiError('unauthenticated', 'x', 401));
    await useFlagsStore().load();
    expect(useFlagsStore().flags).toEqual({});
  });

  it('never keeps the public set', async () => {
    vi.mocked(client.apiFetch).mockResolvedValue(on);
    const store = useFlagsStore();
    await store.load(); // signed out
    signIn('1');
    vi.mocked(client.apiFetch).mockRejectedValue(offline);
    await store.load();
    expect(store.flags).toEqual({});
  });

  it.each([
    [[], false, false],
    [['google_calendar'], true, false],
    [['google_mail'], false, true],
    [['microsoft'], true, true],
    [['standards'], true, true],
  ])('providers %s can fill: calendar %s, mail %s', (on, calendar, mail) => {
    const store = useFlagsStore();
    store.flags = Object.fromEntries(on.map((p) => [`panels.${p}`, true]));
    expect(store.todayPanels).toEqual({ calendar, mail, any: calendar || mail });
  });
});

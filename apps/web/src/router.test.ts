import { createPinia, setActivePinia } from 'pinia';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { useSessionStore } from './stores/session.js';
import { useFlagsStore } from './stores/flags.js';
import { router } from './router.js';
import { bootError } from './bootError.js';
import { ApiError } from './api/client.js';

describe('router auth guard', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  // First on purpose: the guard loads the session once per page load (module-level flag).
  it('sets bootError instead of aborting when /me fails with a non-401 and nothing is cached', async () => {
    const session = useSessionStore();
    vi.spyOn(session, 'load').mockRejectedValue(new ApiError('internal', 'boom', 500));

    await router.push('/');

    expect(bootError.value).toEqual({ code: 'internal' });
    expect(router.currentRoute.value.path).toBe('/');
  });

  it('redirects an unauthenticated visitor from a requiresAuth route to /login', async () => {
    const session = useSessionStore();
    vi.spyOn(session, 'load').mockResolvedValue();

    await router.push('/settings');

    expect(router.currentRoute.value.name).toBe('login');
  });

  // After /settings on purpose: the first test left the router on `/`, and a repeat push is a no-op.
  it('sends an unauthenticated visitor from / to the welcome page', async () => {
    const session = useSessionStore();
    vi.spyOn(session, 'load').mockResolvedValue();

    await router.push('/');

    expect(router.currentRoute.value.name).toBe('welcome');
  });

  it.each(['welcome', 'help'])('serves /%s without loading the session', async (name) => {
    const session = useSessionStore();
    const loadSpy = vi.spyOn(session, 'load').mockResolvedValue();

    await router.push(`/${name}`);

    expect(router.currentRoute.value.name).toBe(name);
    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('allows navigation to a public route without loading the session', async () => {
    const session = useSessionStore();
    const loadSpy = vi.spyOn(session, 'load').mockResolvedValue();

    await router.push('/login');

    expect(router.currentRoute.value.name).toBe('login');
    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('serves /privacy to a signed-out visitor without a redirect to /login', async () => {
    const session = useSessionStore();
    vi.spyOn(session, 'load').mockResolvedValue();

    await router.push('/privacy');

    expect(router.currentRoute.value.name).toBe('privacy');
  });

  it('redirects /today to / when panels.today is off', async () => {
    const session = useSessionStore();
    const flags = useFlagsStore();
    session.user = {
      id: '1',
      email: 'test@test.com',
      defaultCurrency: 'GBP',
      theme: 'light',
      accent: 'signal-green',
      timeZone: 'UTC',
      onboardingCompletedAt: new Date().toISOString(),
    };
    vi.spyOn(flags, 'load').mockResolvedValue();

    await router.push('/today');

    expect(router.currentRoute.value.name).toBe('home');
  });

  it('allows navigation to /today when panels.today is on', async () => {
    const session = useSessionStore();
    const flags = useFlagsStore();
    session.user = {
      id: '1',
      email: 'test@test.com',
      defaultCurrency: 'GBP',
      theme: 'light',
      accent: 'signal-green',
      timeZone: 'UTC',
      onboardingCompletedAt: new Date().toISOString(),
    };
    vi.spyOn(session, 'load').mockResolvedValue();
    vi.spyOn(flags, 'load').mockResolvedValue();
    vi.spyOn(flags, 'isOn').mockReturnValue(true);

    await router.push('/today');

    expect(router.currentRoute.value.name).toBe('today');
  });

  it('redirects /settings/connections to / when panels.today is off', async () => {
    const session = useSessionStore();
    const flags = useFlagsStore();
    session.user = {
      id: '1',
      email: 'test@test.com',
      defaultCurrency: 'GBP',
      theme: 'light',
      accent: 'signal-green',
      timeZone: 'UTC',
      onboardingCompletedAt: new Date().toISOString(),
    };
    vi.spyOn(flags, 'load').mockResolvedValue();

    await router.push('/settings/connections');

    expect(router.currentRoute.value.name).toBe('home');
  });

  it('allows navigation to /settings/connections when panels.today is on', async () => {
    const session = useSessionStore();
    const flags = useFlagsStore();
    session.user = {
      id: '1',
      email: 'test@test.com',
      defaultCurrency: 'GBP',
      theme: 'light',
      accent: 'signal-green',
      timeZone: 'UTC',
      onboardingCompletedAt: new Date().toISOString(),
    };
    vi.spyOn(session, 'load').mockResolvedValue();
    vi.spyOn(flags, 'load').mockResolvedValue();
    vi.spyOn(flags, 'isOn').mockReturnValue(true);

    await router.push('/settings/connections');

    expect(router.currentRoute.value.name).toBe('settings-connections');
  });

  const signIn = () => {
    const session = useSessionStore();
    session.user = {
      id: '1',
      email: 'test@test.com',
      defaultCurrency: 'GBP',
      theme: 'light',
      accent: 'signal-green',
      timeZone: 'UTC',
      onboardingCompletedAt: new Date().toISOString(),
    };
    vi.spyOn(session, 'load').mockResolvedValue();
    const flags = useFlagsStore();
    vi.spyOn(flags, 'load').mockResolvedValue();
    return flags;
  };

  it('redirects /stocks to / when widgets.stocks is off', async () => {
    const flags = signIn();
    vi.spyOn(flags, 'isOn').mockReturnValue(false);

    await router.push('/stocks');

    expect(router.currentRoute.value.name).toBe('home');
  });

  it('allows /stocks when widgets.stocks is on', async () => {
    const flags = signIn();
    vi.spyOn(flags, 'isOn').mockImplementation((k: string) => k === 'widgets.stocks');

    await router.push('/stocks');

    expect(router.currentRoute.value.name).toBe('stocks');
  });

  it.each([
    [false, 'home'],
    [true, 'news'],
  ])('with the news flag %s, /news lands on %s', async (on, name) => {
    const flags = signIn();
    vi.spyOn(flags, 'isOn').mockImplementation((k: string) => on && k === 'news');
    await router.push('/news');
    expect(router.currentRoute.value.name).toBe(name);
  });

  it('starts /flags and the route chunk before /me resolves, with one /flags request', async () => {
    const session = useSessionStore();
    let meDone!: () => void;
    vi.spyOn(session, 'load').mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          meDone = () => {
            session.user = { id: '1', onboardingCompletedAt: 'x' } as never;
            resolve();
          };
        }),
    );
    // sessionLoaded is module state: a fresh module instance gives a first navigation.
    vi.resetModules();
    const fetchSpy = vi
      .spyOn(await import('./api/client.js'), 'apiFetch')
      .mockResolvedValue({ flags: {} });
    const fresh = await import('./router.js');
    const loader = vi.fn(async () => ({ default: { template: '<div />' } }));
    fresh.router.getRoutes().find((r) => r.name === 'add')!.components!.default = loader;

    const nav = fresh.router.push('/add');
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchSpy.mock.calls.map((c) => c[0])).toEqual(['/flags']);
    expect(loader).toHaveBeenCalledOnce();

    meDone();
    await nav;
    expect(fetchSpy.mock.calls.map((c) => c[0])).toEqual(['/flags']);
  });

  // After the tests above, the guard has already loaded the flags once.
  it('asks for the flags again on a later navigation, so a failed load is retried', async () => {
    const flags = signIn();
    await router.push('/year');
    expect(flags.load).toHaveBeenCalledOnce();
  });
});

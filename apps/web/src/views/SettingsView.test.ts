import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createApp, nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WidgetT } from '@desk/contracts';
import { showDesign } from '../looks/registry.js';

vi.mock('../api/widgets.js', () => ({ getWidgets: vi.fn() }));
vi.mock('../api/client.js', () => ({
  apiFetch: vi.fn(async () => ({ sessions: [], currencies: [] })),
  ApiError: class extends Error {
    constructor(public code = '') {
      super();
    }
  },
}));

const place = (name: string, lat: number) => ({
  name,
  admin1: null,
  country: 'UK',
  lat,
  lon: 0,
  timeZone: 'Europe/London',
});
const widget = (id: string, kind: string, p?: ReturnType<typeof place>) =>
  ({
    id,
    kind,
    position: 0,
    settings: {},
    state: 'ready',
    asOf: '2026-10-03T12:00:00Z',
    place: p,
  }) as WidgetT;

const LINK_PATHS = [
  '/settings/categories',
  '/import',
  '/bin',
  '/settings/connectors',
  '/settings/capture',
  '/help',
];

let lastRouter: ReturnType<typeof createRouter>;

async function mountSettings(
  flags: Record<string, boolean>,
  hash = '',
  widgets: WidgetT[] = [],
  user?: object,
) {
  const api = await import('../api/widgets.js');
  vi.mocked(api.getWidgets).mockResolvedValue({ widgets, limit: 8, temperatureUnit: 'C' });
  const { default: SettingsView } = await import('./SettingsView.vue');
  const { useFlagsStore } = await import('../stores/flags.js');
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: SettingsView },
      { path: '/login', component: { template: '<p>login</p>' } },
      ...[...LINK_PATHS, '/settings/connections'].map((path) => ({
        path,
        component: { template: '<p />' },
      })),
    ],
  });
  await router.push('/' + hash);
  lastRouter = router;
  const pinia = createPinia();
  setActivePinia(pinia);
  useFlagsStore().flags = flags;
  if (user) (await import('../stores/session.js')).useSessionStore().user = user as never;
  const el = document.createElement('div');
  document.body.appendChild(el);
  createApp(SettingsView).use(pinia).use(router).mount(el);
  for (let i = 0; i < 6; i++) await nextTick();
  return el;
}

describe('SettingsView appearance section (spec 006 US1)', () => {
  it('shows Appearance with the motion picker only when appearance.motion is on', async () => {
    const on = await mountSettings({ 'appearance.motion': true });
    const section = on.querySelector('#st-appearance');
    expect(section?.querySelector('h3')?.textContent).toBe('Appearance');
    expect(
      section?.querySelector('[role="radiogroup"][aria-label="Background motion"]'),
    ).not.toBeNull();

    const off = await mountSettings({});
    expect(off.querySelector('#st-appearance')).toBeNull();
  }, 20_000);

  it('shows Appearance with only the colour controls when just appearance.accent is on', async () => {
    const el = await mountSettings({ 'appearance.accent': true });
    const section = el.querySelector('#st-appearance');
    expect(section?.querySelector('h3')?.textContent).toBe('Appearance');
    expect(el.querySelector('#st-appearance #appearance')).not.toBeNull();
    expect(section?.textContent).toContain('Accent colour');
    expect(section?.querySelector('[aria-label="Background motion"]')).toBeNull();
  }, 20_000);

  it('hides the colour controls when only appearance.motion is on', async () => {
    const el = await mountSettings({ 'appearance.motion': true });
    expect(el.querySelector('#st-appearance input[type="color"]')).toBeNull();
  });

  it('shows no Appearance section or anchor when neither flag is on', async () => {
    const el = await mountSettings({});
    expect(el.querySelector('#appearance')).toBeNull();
  });

  it('lays each group of sections out on the shared .board-grid instead of its own columns', async () => {
    const el = await mountSettings({});
    const grids = el.querySelectorAll('.desk-settings-group > .board-grid');
    expect(grids).toHaveLength(5);
  });

  it('has a News topics panel straight after Widgets, only while the news flag is on', async () => {
    const on = await mountSettings({ news: true });
    const panels = [...on.querySelectorAll('#sg-widgets .desk-settings-section')];
    expect(panels.map((p) => p.id)).toEqual(['st-widgets', 'st-news']);
    expect(on.querySelector('#st-news h3')!.textContent).toBe('News topics');
    expect(on.querySelectorAll('#st-news input[type="checkbox"]')).toHaveLength(8);
    expect((await mountSettings({})).querySelector('#st-news')).toBeNull();
  });

  it('#st-news opens the tab that holds it', async () => {
    const scrolled = vi.fn<(this: Element) => void>();
    // jsdom has no scrollIntoView.
    Element.prototype.scrollIntoView = scrolled;
    const el = await mountSettings({ news: true }, '#st-news');
    expect(el.querySelector('[role="tab"][aria-selected="true"]')!.textContent!.trim()).toBe(
      'Widgets',
    );
    expect(scrolled.mock.contexts).toEqual([el.querySelector('#st-news')]);
  });

  it('News topics shows and is reached with only the headlines widget flag on', async () => {
    const scrolled = vi.fn<(this: Element) => void>();
    Element.prototype.scrollIntoView = scrolled;
    const el = await mountSettings({ 'widgets.headlines': true }, '#st-news');
    // Not '#st-news h3': earlier tests' panels share the id, and jsdom then finds only the first.
    expect(el.querySelector('#st-news')!.querySelector('h3')!.textContent).toBe('News topics');
    expect(el.querySelector('[role="tab"][aria-selected="true"]')!.textContent!.trim()).toBe(
      'Widgets',
    );
    expect(scrolled.mock.contexts).toEqual([el.querySelector('#st-news')]);
  });

  it('puts the panels in one tabpanel per tab, in tab order', async () => {
    const el = await mountSettings({ 'appearance.motion': true });
    const tabs = [...el.querySelectorAll<HTMLElement>('[role="tab"]')];
    const groups = tabs.map((t) => [
      t.textContent?.trim(),
      [
        ...document
          .getElementById(t.getAttribute('aria-controls')!)!
          .querySelectorAll('.desk-settings-section'),
      ].map((p) => p.id),
    ]);
    expect(groups).toEqual([
      ['Account', ['st-profile', 'st-sessions']],
      ['Preferences', ['st-currency', 'st-timezone']],
      ['Widgets', ['st-widgets']],
      ['Look and feel', ['st-theme', 'st-appearance']],
      ['Your data', ['st-capture', 'st-export', 'st-delete']],
    ]);
  });
});

describe('SettingsView tabs', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });
  const tabs = (el: HTMLElement) => [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const visiblePanels = (el: HTMLElement) =>
    [...el.querySelectorAll<HTMLElement>('[role="tabpanel"]')].filter(
      (p) => p.style.display !== 'none',
    );

  it('is a tablist of five tabs with exactly one visible tabpanel, and no index nav', async () => {
    const el = await mountSettings({});
    expect(el.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe(
      'Settings sections',
    );
    expect(el.querySelector('.desk-settings-index')).toBeNull();
    expect(tabs(el).map((t) => t.textContent?.trim())).toEqual([
      'Account',
      'Preferences',
      'Widgets',
      'Look and feel',
      'Your data',
    ]);
    expect(visiblePanels(el)).toHaveLength(1);
    expect(visiblePanels(el)[0]!.id).toBe('sg-account');
    expect(tabs(el).map((t) => [t.getAttribute('aria-selected'), t.tabIndex])).toEqual([
      ['true', 0],
      ['false', -1],
      ['false', -1],
      ['false', -1],
      ['false', -1],
    ]);
    for (const t of tabs(el)) {
      expect(
        document.getElementById(t.getAttribute('aria-controls')!)?.getAttribute('aria-labelledby'),
      ).toBe(t.id);
    }
  });

  it('click selects, ArrowRight/ArrowLeft/End/Home move focus and selection, and the hash is replaced', async () => {
    const el = await mountSettings({});
    tabs(el)[1]!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(visiblePanels(el)[0]!.id).toBe('sg-preferences');
    expect(tabs(el)[1]!.getAttribute('aria-selected')).toBe('true');
    expect(lastRouter.currentRoute.value.hash).toBe('#sg-preferences');
    const key = async (k: string) => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: k, bubbles: true }),
      );
      await nextTick();
    };
    tabs(el)[1]!.focus();
    await key('ArrowRight');
    expect(visiblePanels(el)[0]!.id).toBe('sg-widgets');
    expect(document.activeElement).toBe(tabs(el)[2]);
    await key('End');
    expect(visiblePanels(el)[0]!.id).toBe('sg-data');
    await key('ArrowRight');
    expect(visiblePanels(el)[0]!.id).toBe('sg-account');
    await key('Home');
    await key('ArrowLeft');
    expect(visiblePanels(el)[0]!.id).toBe('sg-data');
  });

  it.each([
    ['#st-sessions', 'sg-account'],
    ['#sg-data', 'sg-data'],
    ['#st-currency', 'sg-preferences'],
    ['#st-delete', 'sg-data'],
  ])('opens on the tab for %s', async (hash, panel) => {
    const el = await mountSettings({});
    expect(visiblePanels(el)[0]!.id).toBe('sg-account');
    const el2 = await mountSettings({}, hash);
    expect(visiblePanels(el2)[0]!.id).toBe(panel);
  });

  it('selects the tab when the hash changes while open', async () => {
    const el = await mountSettings({});
    await lastRouter.push('/#sg-look');
    await nextTick();
    expect(visiblePanels(el)[0]!.id).toBe('sg-look');
  });

  it('#st-appearance falls back to Look and feel, without a scroll target, when the flag is off', async () => {
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    const el = await mountSettings({}, '#st-appearance');
    expect(visiblePanels(el)[0]!.id).toBe('sg-look');
    expect(spy).not.toHaveBeenCalled();
  });

  it('keeps the section scroll-padding and sticky index CSS gone and the width cap', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/views/SettingsView.vue', 'utf8');
    expect(css).not.toMatch(/desk-settings-index|12rem minmax/);
    expect(css).toContain('calc(1160px + 2 * var(--gutter-fluid))');
  });

  it('has no separate accent radiogroup in the Theme panel', async () => {
    const el = await mountSettings({ 'appearance.accent': true });
    expect(el.querySelector('.desk-settings-accents')).toBeNull();
    expect(el.querySelector('#st-theme')?.textContent).not.toContain('Accent colour');
  });
});

describe('SettingsView Prayer times tab', () => {
  const titles = (el: HTMLElement) =>
    [...el.querySelectorAll('[role="tab"]')].map((t) => t.textContent?.trim());
  const selected = (el: HTMLElement) =>
    el.querySelector('[role="tab"][aria-selected="true"]')!.textContent?.trim();

  it('is the fourth of six tabs, only while its flag is on', async () => {
    const off = await mountSettings({}, '#sg-prayer');
    expect(titles(off)).not.toContain('Prayer times');
    expect(selected(off)).toBe('Account');
    document.body.innerHTML = '';
    const on = await mountSettings({ 'widgets.prayer_times': true }, '#sg-prayer');
    expect(titles(on)).toEqual([
      'Account',
      'Preferences',
      'Widgets',
      'Prayer times',
      'Look and feel',
      'Your data',
    ]);
    expect(selected(on)).toBe('Prayer times');
    expect(on.querySelector('#st-prayer')).not.toBeNull();
  }, 20_000);

  it('arrow keys pass through all six, and #st-prayer opens its tab', async () => {
    const el = await mountSettings({ 'widgets.prayer_times': true }, '#st-prayer');
    expect(selected(el)).toBe('Prayer times');
    const tab = () => el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')!;
    tab().focus();
    const seen: (string | undefined)[] = [];
    for (let i = 0; i < 6; i++) {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
      await nextTick();
      seen.push(selected(el));
    }
    expect(seen).toEqual([
      'Look and feel',
      'Your data',
      'Account',
      'Preferences',
      'Widgets',
      'Prayer times',
    ]);
  });

  it('takes focus to its tab when a link in the Widgets panel opens it', async () => {
    document.body.innerHTML = '';
    const el = await mountSettings({ 'widgets.prayer_times': true }, '#sg-widgets', [
      widget('p', 'prayer_times'),
    ]);
    const link = [...el.querySelectorAll('a')].find(
      (a) => a.textContent!.trim() === 'Prayer times tab',
    )!;
    link.focus();
    expect(document.activeElement).toBe(link);
    link.click();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    expect(document.activeElement!.id).toBe('sg-tab-prayer');
  });

  it('takes no focus when it opens from the address', async () => {
    document.body.innerHTML = '';
    await mountSettings({ 'widgets.prayer_times': true }, '#sg-prayer');
    expect(document.activeElement).toBe(document.body);
  });

  it('selects it when the flags arrive after mount, and leaves it when they take it away', async () => {
    const el = await mountSettings({}, '#sg-prayer');
    const { useFlagsStore } = await import('../stores/flags.js');
    useFlagsStore().flags = { 'widgets.prayer_times': true };
    await nextTick();
    await nextTick();
    expect(selected(el)).toBe('Prayer times');
    useFlagsStore().flags = {};
    await nextTick();
    await nextTick();
    expect(selected(el)).toBe('Account');
  });
});

describe('SettingsView widgets section', () => {
  it('lists the places in use once and shows the unit preference', async () => {
    const api = await import('../api/widgets.js');
    const manchester = place('Manchester', 53.4);
    vi.mocked(api.getWidgets).mockResolvedValue({
      widgets: [
        widget('a', 'weather', manchester),
        widget('b', 'sunrise', manchester),
        widget('c', 'weather', place('Leeds', 53.8)),
        widget('d', 'currency'),
      ],
      limit: 8,
      temperatureUnit: 'F',
    });
    const { default: SettingsView } = await import('./SettingsView.vue');
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: SettingsView }],
    });
    await router.push('/');
    const pinia = createPinia();
    setActivePinia(pinia);
    const el = document.createElement('div');
    document.body.appendChild(el);
    createApp(SettingsView).use(pinia).use(router).mount(el);
    for (let i = 0; i < 6; i++) await nextTick();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();

    const section = [...el.querySelectorAll('section')].find(
      (s) => s.querySelector('h3')?.textContent === 'Widgets',
    );
    expect(el.querySelectorAll('main')).toHaveLength(1);
    expect(section).toBeDefined();
    const items = [...section!.querySelectorAll('[data-testid="widget-place"]')].map((n) =>
      n.textContent?.trim(),
    );
    expect(items).toEqual(['Manchester', 'Manchester', 'Leeds']);
    expect(section!.querySelector<HTMLInputElement>('input[value="F"]')?.checked).toBe(true);
  });
});

describe('SettingsView Data and tools, hash and sign out (ADR-0008)', () => {
  const hrefs = (el: HTMLElement) =>
    [...el.querySelectorAll('[data-testid="data-tools"] a')].map((a) => a.getAttribute('href'));

  it('links every tool page with a description, Connections only where a provider is on', async () => {
    const off = await mountSettings({});
    expect(hrefs(off)).toEqual(LINK_PATHS);
    const items = off.querySelectorAll('[data-testid="data-tools"] li');
    for (const li of items) expect(li.querySelector('p')?.textContent?.trim()).not.toBe('');

    // Today with no provider behind it has nothing to connect; a provider without Today has no page.
    expect(hrefs(await mountSettings({ 'panels.today': true }))).toEqual(LINK_PATHS);
    expect(hrefs(await mountSettings({ 'panels.microsoft': true }))).toEqual(LINK_PATHS);

    const on = await mountSettings({ 'panels.today': true, 'panels.standards': true });
    expect(hrefs(on)).toContain('/settings/connections');
    expect(hrefs(on)).toHaveLength(LINK_PATHS.length + 1);
    // Help stays the last tool, so it is the one that fills out the grid's final row.
    expect(hrefs(on).at(-1)).toBe('/help');
  });

  it('renders no h1, and shows Notion sync and Mail and calendar accounts under their new names', async () => {
    const el = await mountSettings({ 'panels.today': true, 'panels.google_calendar': true });
    expect(el.querySelector('h1')).toBeNull();
    const labels = [...el.querySelectorAll('[data-testid="data-tools"] a')].map((a) =>
      a.textContent?.trim(),
    );
    expect(labels).toContain('Notion sync');
    expect(labels).toContain('Mail and calendar accounts');
    expect(labels).not.toContain('Connectors');
    expect(labels).not.toContain('Connections');
  });

  it('has a Feedback row that opens the panel, shown only below 1024px', async () => {
    const { useFeedback } = await import('../composables/useFeedback.js');
    const el = await mountSettings({});
    const row = el.querySelector<HTMLButtonElement>('[data-testid="feedback-settings"]')!;
    expect(row.textContent?.trim()).toBe('Feedback');
    row.click();
    expect(useFeedback().open.value).toBe(true);
    useFeedback().closeFeedback();
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/views/SettingsView.vue', 'utf8');
    expect(css).toMatch(
      /@media \(min-width: 1024px\)[^{]*\{[^}]*\.desk-settings-feedback[^}]*display:\s*none/s,
    );
  });

  it('keeps Sign out in the page but hides it from 1024px, where the sidebar carries it', async () => {
    const el = await mountSettings({});
    expect(el.querySelector('[data-testid="sign-out-settings"]')).not.toBeNull();
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/views/SettingsView.vue', 'utf8');
    expect(css).toMatch(
      /@media \(min-width: 1024px\)[^{]*\{[^}]*\.desk-settings-signout[^}]*display:\s*none/s,
    );
  });

  it('has an #appearance anchor inside the appearance panel when the flag is on', async () => {
    const el = await mountSettings({ 'appearance.motion': true });
    expect(el.querySelector('#st-appearance #appearance')).not.toBeNull();
  });

  it('scrolls to the appearance panel when opened with #appearance', async () => {
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    await mountSettings({ 'appearance.motion': true }, '#appearance');
    expect(spy).toHaveBeenCalled();
    expect(spy.mock.contexts[0]).toHaveProperty('id', 'st-appearance');
  });

  it.each([
    ['succeeds', async () => ({ sessions: [], currencies: [] })],
    [
      'fails',
      async (path: string) => {
        if (path === '/auth/logout') throw new Error('offline');
        return { sessions: [], currencies: [] };
      },
    ],
  ])('Sign out leaves for /login when the API call %s', async (_n, impl) => {
    const client = await import('../api/client.js');
    vi.mocked(client.apiFetch).mockImplementation(impl as never);
    const el = await mountSettings({});
    el.querySelector<HTMLButtonElement>('[data-testid="sign-out-settings"]')!.click();
    for (let i = 0; i < 8; i++) await nextTick();
    await new Promise((r) => setTimeout(r, 0));
    expect(lastRouter.currentRoute.value.path).toBe('/login');
  });
});

describe('ADR-0008 shapes on settings and connection screens', () => {
  it.each([
    'src/views/SettingsView.vue',
    'src/views/CaptureView.vue',
    'src/views/ConnectorsView.vue',
    'src/views/ConnectionsView.vue',
    'src/components/connections/StandardsForm.vue',
    'src/components/appearance/AppearanceSettings.vue',
  ])('%s uses no ADR-0006 radius tokens', async (file) => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(file, 'utf8')).not.toMatch(/--radius-(sm|md|lg)\b/);
  });
});

describe('SettingsView sessions table spacing (finish review)', () => {
  it('gaps the Sessions title from its column heads', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/views/SettingsView.vue', 'utf8');
    expect(src).toMatch(
      /\.desk-settings-section :deep\(\.desk-data-table-wrap--board\) \{[^}]*padding-block-start: var\(--space-3\)/,
    );
  });
});

describe('SettingsView email-change confirmation link', () => {
  type Impl = (path: string) => Promise<unknown>;
  const user = { id: 'u1', email: 'new@example.com', emailVerified: true };
  let calls: string[];

  async function open(confirm: Impl, url = '?confirm_email=tok#st-profile') {
    const { apiFetch } = await import('../api/client.js');
    vi.mocked(apiFetch).mockImplementation((async (path: string) => {
      calls.push(path);
      if (path === '/me/email/confirm') return confirm(path);
      return { sessions: [], currencies: [] };
    }) as never);
    return mountSettings({}, url, [], { ...user, email: 'old@example.com' });
  }

  beforeEach(async () => {
    Element.prototype.scrollIntoView = vi.fn();
    calls = [];
    vi.mocked((await import('../api/client.js')).apiFetch).mockClear();
  });
  afterEach(async () => {
    vi.mocked((await import('../api/client.js')).apiFetch).mockImplementation((async () => ({
      sessions: [],
      currencies: [],
    })) as never);
  });

  it('confirms the token, drops the query, updates the user and then loads the sessions', async () => {
    const el = await open(async () => ({ user }));
    await vi.waitFor(() => expect(el.textContent).toContain('Your email is now new@example.com.'));
    await vi.waitFor(() => expect(calls).toContain('/me/sessions'));
    const { apiFetch } = await import('../api/client.js');
    expect(apiFetch).toHaveBeenCalledWith('/me/email/confirm', {
      method: 'POST',
      body: JSON.stringify({ token: 'tok' }),
    });
    expect(calls.indexOf('/me/email/confirm')).toBeLessThan(calls.indexOf('/me/sessions'));
    expect(lastRouter.currentRoute.value.query).toEqual({});
    expect(lastRouter.currentRoute.value.hash).toBe('#st-profile');
    const { useSessionStore } = await import('../stores/session.js');
    expect(useSessionStore().user).toEqual(user);
  });

  it.each([
    [
      'validation_failed',
      'That link has expired, was already used, or belongs to another account. Request a new one below.',
    ],
    ['conflict', 'Another account now uses that address. Enter a different one.'],
    ['internal', 'Something went wrong. Open the link again.'],
  ])('explains a %s failure and still loads the sessions', async (code, message) => {
    const { ApiError } = await import('../api/client.js');
    const el = await open(async () => {
      throw new (ApiError as unknown as new (c: string) => Error)(code);
    });
    await vi.waitFor(() =>
      expect(el.querySelector('.desk-settings-form [role="alert"]')?.textContent).toBe(message),
    );
    await vi.waitFor(() => expect(calls).toContain('/me/sessions'));
  });

  it('posts nothing without the parameter', async () => {
    await open(async () => ({ user }), '#st-profile');
    await vi.waitFor(() => expect(calls).toContain('/me/sessions'));
    expect(calls).not.toContain('/me/email/confirm');
  });
});

describe('SettingsView widget places (Today list)', () => {
  it('opens the Today page before loading, so unstarred widgets count too', async () => {
    const api = await import('../api/widgets.js');
    const { useWidgetsStore } = await import('../stores/widgets.js');
    const { default: SettingsView } = await import('./SettingsView.vue');
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: SettingsView }],
    });
    await router.push('/');
    const pinia = createPinia();
    setActivePinia(pinia);
    useWidgetsStore().widgets = [widget('m', 'weather', place('Leeds', 53.8))];
    vi.mocked(api.getWidgets).mockClear();
    vi.mocked(api.getWidgets).mockResolvedValue({
      widgets: [{ ...widget('u', 'weather', place('York', 53.9)), starred: false }],
      limit: 50,
      temperatureUnit: 'C',
    });
    const el = document.createElement('div');
    document.body.appendChild(el);
    createApp(SettingsView).use(pinia).use(router).mount(el);
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();

    expect(api.getWidgets).toHaveBeenCalledWith('today');
    expect(
      [...el.querySelectorAll('[data-testid="widget-place"]')].map((n) => n.textContent?.trim()),
    ).toEqual(['York']);
  });
});

describe('SettingsView dashboard looks', () => {
  afterEach(() => showDesign('glassy'));

  it('shows Appearance with the picker when only appearance.looks is on', async () => {
    const el = await mountSettings({ 'appearance.looks': true });
    // Two steps: earlier mounts leave the same ids in the document, which trips jsdom's `#id x`.
    const section = el.querySelector('#st-appearance')!;
    expect(section.querySelector('[role="radiogroup"][aria-label="Design"]')).not.toBeNull();
  }, 20_000);

  it('says by the theme control that an always-dark design is always dark', async () => {
    const before = await mountSettings({});
    expect(before.querySelector('#st-theme')!.textContent).not.toContain('always dark');
    showDesign('departures');
    const el = await mountSettings({});
    expect(el.querySelector('#st-theme')!.textContent).toContain('This design is always dark.');
  });
});

describe('SettingsView theme change', () => {
  afterEach(() => document.documentElement.removeAttribute('data-theme'));

  it('is the account theme at once, and goes back if the save fails', async () => {
    const api = vi.mocked((await import('../api/client.js')).apiFetch);
    const { useSessionStore } = await import('../stores/session.js');
    const el = await mountSettings({});
    useSessionStore().user = { id: 'u1', theme: 'light' } as never;
    let fail!: (e: Error) => void;
    api.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    const panel = el.querySelector('#st-theme')!;
    const option = (v: string) => panel.querySelector<HTMLButtonElement>(`[data-value="${v}"]`)!;
    option('dark').click();
    await nextTick();
    // App.vue watches this: the accent is recomputed before the save answers.
    expect(useSessionStore().user?.theme).toBe('dark');
    fail(new Error('offline'));
    for (let i = 0; i < 4; i++) await nextTick();
    expect(useSessionStore().user?.theme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(option('light').getAttribute('aria-checked')).toBe('true');
  });
});

describe('SettingsView theme saves go one at a time, the latest pick wins', () => {
  type Patch = { theme: string; ok: () => void; fail: () => void };
  let sent: Patch[];

  beforeEach(() => {
    sent = [];
    localStorage.clear();
  });
  afterEach(async () => {
    document.documentElement.removeAttribute('data-theme');
    vi.mocked((await import('../api/client.js')).apiFetch).mockImplementation((async () => ({
      sessions: [],
      currencies: [],
    })) as never);
  });

  /** Signed in with "system" saved; every theme PATCH waits for the test to answer it. */
  async function open() {
    const el = await mountSettings({}, '', [], { id: 'u1', theme: 'system' });
    vi.mocked((await import('../api/client.js')).apiFetch).mockImplementation(((
      _path: string,
      init: RequestInit,
    ) => {
      const { theme } = JSON.parse(init.body as string) as { theme: string };
      return new Promise((resolve, reject) =>
        sent.push({
          theme,
          ok: () => resolve({ user: { id: 'u1', theme } }),
          fail: () => reject(new Error('offline')),
        }),
      );
    }) as never);
    const option = (v: string) =>
      el.querySelector('#st-theme')!.querySelector<HTMLButtonElement>(`[data-value="${v}"]`)!;
    const pick = async (v: string) => {
      option(v).click();
      await nextTick();
    };
    return { el, option, pick };
  }
  const settle = () => new Promise((done) => setTimeout(done, 0));
  async function expectShown(option: (v: string) => HTMLButtonElement, theme: string) {
    const { useSessionStore } = await import('../stores/session.js');
    expect(useSessionStore().user?.theme).toBe(theme);
    expect(document.documentElement.getAttribute('data-theme')).toBe(theme);
    expect(option(theme).getAttribute('aria-checked')).toBe('true');
  }

  it('ends on the first pick when it saves and the second fails', async () => {
    const { option, pick } = await open();
    await pick('dark');
    await pick('light');
    expect(sent.map((p) => p.theme)).toEqual(['dark']);
    sent[0]!.ok();
    await settle();
    expect(sent.map((p) => p.theme)).toEqual(['dark', 'light']);
    sent[1]!.fail();
    await settle();
    await expectShown(option, 'dark');
    expect(JSON.parse(localStorage.getItem('desk_cached_user')!).theme).toBe('dark');
  });

  it('ends on the second pick when the first fails and it saves', async () => {
    const { option, pick } = await open();
    await pick('dark');
    await pick('light');
    expect(sent).toHaveLength(1);
    sent[0]!.fail();
    await settle();
    sent[1]!.ok();
    await settle();
    await expectShown(option, 'light');
  });

  it('sends only the first and the last of three quick picks', async () => {
    const { option, pick } = await open();
    await pick('dark');
    await pick('system');
    await pick('light');
    sent[0]!.ok();
    await settle();
    sent[1]!.ok();
    await settle();
    expect(sent.map((p) => p.theme)).toEqual(['dark', 'light']);
    await expectShown(option, 'light');
  });
});

describe('SettingsView tab row when the window narrows', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('brings the selected tab back into the row, moving the row only', async () => {
    const el = await mountSettings({}, '#sg-data');
    const row = el.querySelector<HTMLElement>('.desk-settings-tabs')!;
    const tab = row.querySelector<HTMLElement>('[aria-selected="true"]')!;
    const box = (left: number, right: number) => () => ({ left, right }) as DOMRect;
    row.getBoundingClientRect = box(0, 300);
    tab.getBoundingClientRect = box(400, 480);
    Object.defineProperty(row, 'clientWidth', { value: 300, configurable: true });
    const page = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    row.scrollLeft = 0; // jsdom keeps what the zero-sized boxes wrote on mount
    window.dispatchEvent(new Event('resize'));
    for (let i = 0; i < 4; i++) await nextTick();
    // 180px past the edge, and room for a neighbour beside it.
    expect(row.scrollLeft).toBe(228);
    expect(page).not.toHaveBeenCalled();

    // A phone's address bar resizes the height only: a row scrolled by hand stays put.
    row.scrollLeft = 0;
    window.dispatchEvent(new Event('resize'));
    for (let i = 0; i < 4; i++) await nextTick();
    expect(row.scrollLeft).toBe(0);
  });
});

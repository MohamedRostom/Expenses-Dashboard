import { describe, expect, it } from 'vitest';
import source from './NavItems.vue?raw';
import { NAV_ITEMS, isCurrent, titleFor } from './navItems.js';

describe('NavItems selected item', () => {
  it('keeps a visible marker under forced colours, where the background is removed', () => {
    const block = /@media \(forced-colors: active\)\s*\{([\s\S]*?\n)\}/.exec(source);
    expect(block, '@media (forced-colors: active) block').not.toBeNull();
    const rule = /\.nav-item\[aria-current='page'\]\s*\{([^}]*)\}/.exec(block![1]!);
    expect(rule, "rule for .nav-item[aria-current='page'] inside it").not.toBeNull();
    expect(rule![1]).toMatch(/outline:\s*2px solid Highlight/);
    expect(rule![1]).toMatch(/outline-offset:\s*-2px/);
  });
});

describe('NavItems middle slot (the bottom bar Add)', () => {
  it.each([
    [[], ['Month', 'Year', 'add', 'Settings']],
    [['panels.today'], ['Month', 'Year', 'add', 'Today', 'Settings']],
    [
      ['panels.today', 'widgets.stocks'],
      ['Month', 'Year', 'Today', 'add', 'Stocks', 'Settings'],
    ],
    [
      ['panels.today', 'news', 'widgets.stocks'],
      ['Month', 'Year', 'Today', 'add', 'News', 'Stocks', 'Settings'],
    ],
  ])('with %j on, Add sits in the middle', async (on, expected) => {
    const { createPinia, setActivePinia } = await import('pinia');
    const { createApp, h } = await import('vue');
    const { createRouter, createMemoryHistory } = await import('vue-router');
    const { useFlagsStore } = await import('../../stores/flags.js');
    const NavItems = (await import('./NavItems.vue')).default;

    const pinia = createPinia();
    setActivePinia(pinia);
    useFlagsStore().flags = Object.fromEntries(on.map((k) => [k, true]));
    const router = createRouter({
      history: createMemoryHistory(),
      routes: ['/', '/year', '/today', '/news', '/stocks', '/settings'].map((path) => ({
        path,
        component: { render: () => null },
      })),
    });
    await router.push('/');
    await router.isReady();
    const el = document.createElement('div');
    const app = createApp({
      render: () => h(NavItems, null, { middle: () => h('i', { id: 'add' }) }),
    });
    app.use(pinia).use(router).mount(el);

    const order = [...el.querySelector('nav')!.children].map((c) => c.id || c.textContent!.trim());
    expect(order).toEqual(expected);
    app.unmount();
  });
});

describe('navItems list', () => {
  it('lists Month, Year, Today, News, Stocks, Settings in order', () => {
    expect(NAV_ITEMS.map((i) => i.label)).toEqual([
      'Month',
      'Year',
      'Today',
      'News',
      'Stocks',
      'Settings',
    ]);
  });

  it('gates Stocks on widgets.stocks', () => {
    const s = NAV_ITEMS.find((i) => i.id === 'stocks');
    expect(s?.flag).toBe('widgets.stocks');
    expect(s?.to).toBe('/stocks');
  });

  it('gates News on its flag and marks it current only on /news', () => {
    expect(NAV_ITEMS.find((i) => i.id === 'news')).toMatchObject({ flag: 'news', to: '/news' });
    expect(isCurrent('news', '/news')).toBe(true);
    expect(isCurrent('news', '/')).toBe(false);
  });

  it('marks Stocks current only on /stocks', () => {
    expect(isCurrent('stocks', '/stocks')).toBe(true);
    expect(isCurrent('month', '/stocks')).toBe(false);
    expect(isCurrent('stocks', '/')).toBe(false);
  });

  it('titles /stocks and /news', () => {
    expect(titleFor('/stocks')).toBe('Stocks');
    expect(titleFor('/news')).toBe('News');
  });
});

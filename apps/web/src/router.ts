import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { useSessionStore } from './stores/session.js';
import { useFlagsStore } from './stores/flags.js';
import { ApiError } from './api/client.js';
import { bootError } from './bootError.js';
// Only the sign-in screen ships in the entry chunk; every other view loads on navigation.
import LoginView from './views/LoginView.vue';

const routes: RouteRecordRaw[] = [
  { path: '/login', name: 'login', component: LoginView },
  { path: '/register', name: 'register', component: () => import('./views/RegisterView.vue') },
  { path: '/verify', name: 'verify', component: () => import('./views/VerifyView.vue') },
  { path: '/forgot', name: 'forgot', component: () => import('./views/ForgotView.vue') },
  { path: '/reset', name: 'reset', component: () => import('./views/ResetView.vue') },
  { path: '/privacy', name: 'privacy', component: () => import('./views/PrivacyView.vue') },
  { path: '/welcome', name: 'welcome', component: () => import('./views/WelcomeView.vue') },
  { path: '/help', name: 'help', component: () => import('./views/HelpView.vue') },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('./views/SettingsView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/settings/capture',
    name: 'settings-capture',
    component: () => import('./views/CaptureView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/settings/connectors',
    name: 'settings-connectors',
    component: () => import('./views/ConnectorsView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/today',
    name: 'today',
    component: () => import('./views/TodayView.vue'),
    meta: { requiresAuth: true, panelsTodayRequired: true },
  },
  {
    path: '/stocks',
    name: 'stocks',
    component: () => import('./views/StocksView.vue'),
    meta: { requiresAuth: true, requiresFlag: 'widgets.stocks' },
  },
  {
    path: '/news',
    name: 'news',
    component: () => import('./views/NewsView.vue'),
    meta: { requiresAuth: true, requiresFlag: 'news' },
  },
  {
    path: '/settings/connections',
    name: 'settings-connections',
    component: () => import('./views/ConnectionsView.vue'),
    meta: { requiresAuth: true, panelsTodayRequired: true },
  },
  {
    path: '/',
    name: 'home',
    component: () => import('./views/MonthView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/add',
    name: 'add',
    component: () => import('./views/AddView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/year',
    name: 'year',
    component: () => import('./views/YearView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/import',
    name: 'import',
    component: () => import('./views/ImportView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/bin',
    name: 'bin',
    component: () => import('./views/BinView.vue'),
    meta: { requiresAuth: true },
  },
  {
    // C14: root-mounted API keeps `GET /categories`; the client route moves under /settings so a
    // hard refresh here never collides with the API route ahead of the SPA fallback.
    path: '/settings/categories',
    name: 'categories',
    component: () => import('./views/CategoriesView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/settings/categories/:id',
    name: 'category',
    component: () => import('./views/CategoryView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/onboarding',
    name: 'onboarding',
    component: () => import('./views/OnboardingView.vue'),
    meta: { requiresAuth: true },
  },
];

// Dev/preview only (research R5): the literal comparison lets Vite drop the branch and the chunk.
if (import.meta.env.VITE_UI_CATALOGUE === 'true') {
  routes.push({
    path: '/__ui',
    name: 'ui-catalogue',
    component: () => import('./catalogue/CatalogueView.vue'),
  });
  // T027 mock-ups (FR-004); same dev/preview-only branch, so production ships none of them.
  routes.push(
    {
      path: '/__ui/mockups/month-view',
      component: () => import('./catalogue/mockups/MonthViewMock.vue'),
    },
    {
      path: '/__ui/mockups/add-expense',
      component: () => import('./catalogue/mockups/AddExpenseMock.vue'),
    },
    {
      path: '/__ui/mockups/settings',
      component: () => import('./catalogue/mockups/SettingsMock.vue'),
    },
    {
      path: '/__ui/mockups/today',
      component: () => import('./catalogue/mockups/TodayMock.vue'),
    },
    {
      path: '/__ui/mockups/widgets',
      component: () => import('./catalogue/mockups/WidgetsMock.vue'),
    },
    {
      // Direction round for a proposed ADR-0008 ("Glassy V2"); not an accepted identity.
      path: '/__ui/mockups/glassy-month',
      component: () => import('./catalogue/mockups/GlassyMonthMock.vue'),
    },
  );
}

export const router = createRouter({
  history: createWebHistory(),
  routes,
});

let sessionLoaded = false;
let flagsLoaded = false;

router.beforeEach(async (to) => {
  if (!to.meta.requiresAuth) return true;

  const session = useSessionStore();
  if (!sessionLoaded && session.user === null) {
    sessionLoaded = true;
    // First load: /flags and the view's chunk start now instead of after /me. A 401 here is
    // harmless (flags.fetchFlags only resets its own kind) and App.vue then loads the public set.
    void useFlagsStore().load('auth');
    for (const record of to.matched) {
      const loader = record.components?.default;
      // Every route here is a lazy `() => import()`; resolved components are objects, not functions.
      if (typeof loader === 'function') void (loader as () => Promise<unknown>)().catch(() => {});
    }
    try {
      await session.load();
    } catch (err) {
      // A failed boot (e.g. /me 500 with no cached user) must show an error, not a blank page.
      bootError.value = { code: err instanceof ApiError ? err.code : undefined };
      sessionLoaded = false;
      return true;
    }
  }
  if (!session.user) {
    // A signed-out visitor to the home page gets the page that says what Desk is.
    if (to.name === 'home') return { name: 'welcome' };
    return { name: 'login', query: { redirect: to.fullPath } };
  }

  // The first load is awaited, for the flag-gated routes. Later calls only retry a failed one
  // (load() does nothing once loaded), so no navigation waits for them.
  if (!flagsLoaded) {
    flagsLoaded = true;
    await useFlagsStore().load();
  } else {
    void useFlagsStore().load();
  }

  // Check if route requires panels.today flag
  if (to.meta.panelsTodayRequired) {
    const flags = useFlagsStore();
    if (!flags.isOn('panels.today')) {
      return { name: 'home' };
    }
  }

  if (typeof to.meta.requiresFlag === 'string' && !useFlagsStore().isOn(to.meta.requiresFlag)) {
    return { name: 'home' };
  }

  if (!session.user.onboardingCompletedAt && to.name !== 'onboarding') {
    return { name: 'onboarding' };
  }
  return true;
});

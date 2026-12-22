import { createPinia, setActivePinia } from 'pinia';
import { createApp, nextTick } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it } from 'vitest';
import { PROVIDER_PRIVACY_TEXT } from '@desk/contracts';
import PrivacyView from './PrivacyView.vue';

async function mountView(): Promise<HTMLElement> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }],
  });
  await router.push('/privacy');
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp(PrivacyView);
  app.use(pinia);
  app.use(router);
  app.mount(el);
  await nextTick();
  return el;
}

describe('PrivacyView', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('shows the heading, the test-version notice and the date', async () => {
    const el = await mountView();
    expect(el.querySelector('main.surface h1')?.textContent).toBe('Privacy policy');
    expect(el.textContent).toContain('Last updated: 22 December 2026.');
    expect(el.textContent).toContain(
      'Desk sets cookies only to sign you in and keep you signed in, to protect your requests, and to remember for up to seven days that you signed up in this browser.',
    );
    expect(el.textContent).toContain(
      'This is a test version of Desk. This policy has not been reviewed by a lawyer.',
    );
  });

  it('renders every provider scope', async () => {
    const el = await mountView();
    for (const text of Object.values(PROVIDER_PRIVACY_TEXT)) {
      for (const scope of text.scopes) expect(el.textContent).toContain(scope);
    }
  });

  it('states Limited Use with a link to the Google policy', async () => {
    const el = await mountView();
    expect(el.textContent).toContain('Limited Use');
    const a = el.querySelector(
      'a[href="https://developers.google.com/terms/api-services-user-data-policy"]',
    );
    expect(a?.textContent).toBe('Google API Services User Data Policy');
  });

  it('links to GitHub issues and back to Desk', async () => {
    const el = await mountView();
    const issues = el.querySelector(
      'a[href="https://github.com/MohamedRostom/Expenses-Dashboard/issues"]',
    );
    expect(issues?.textContent).toBe('Open an issue');
    const back = [...el.querySelectorAll('a')].find((a) => a.textContent === 'Back to Desk');
    expect(back?.getAttribute('href')).toBe('/');
  });
});

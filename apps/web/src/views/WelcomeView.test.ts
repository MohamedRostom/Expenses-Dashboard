import { createApp, nextTick } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it } from 'vitest';
import WelcomeView from './WelcomeView.vue';

async function mountView(): Promise<HTMLElement> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }],
  });
  await router.push('/welcome');
  const el = document.createElement('div');
  document.body.appendChild(el);
  createApp(WelcomeView).use(router).mount(el);
  await nextTick();
  return el;
}

describe('WelcomeView', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('says what Desk is for, in one main with one h1', async () => {
    const el = await mountView();
    expect(el.querySelectorAll('main')).toHaveLength(1);
    expect(el.querySelectorAll('h1')).toHaveLength(1);
    expect(el.querySelector('h1')?.textContent).toBe('Track what you spend, at home and abroad');
    expect(el.textContent).toContain('Desk is an expense tracker.');
    expect([...el.querySelectorAll('h2')].map((h) => h.textContent)).toEqual([
      'What Desk does',
      'Your data',
    ]);
    expect([...el.querySelectorAll('dl dt')].map((d) => d.textContent)).toEqual([
      'More than one currency',
      'Monthly budgets',
      'Notion, if you want it',
      'Phone capture',
    ]);
  });

  it('states what Google sign-in data is used for', async () => {
    const el = await mountView();
    expect(el.textContent).toContain(
      'If you sign in with Google, Desk uses your email address and Google account ID to sign you in, and nothing else.',
    );
  });

  it('links to register, sign in, help and the privacy policy', async () => {
    const el = await mountView();
    const links = [...el.querySelectorAll('a')].map((a) => [
      a.textContent?.trim(),
      a.getAttribute('href'),
    ]);
    expect(links).toEqual([
      ['Create an account', '/register'],
      ['Sign in', '/login'],
      ['Help', '/help'],
      ['Privacy policy', '/privacy'],
    ]);
    expect(el.querySelector('a button, button')).toBeNull();
    expect(el.querySelector('nav[aria-label="About Desk"]')).not.toBeNull();
  });
});

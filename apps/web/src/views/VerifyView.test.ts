import { createPinia, setActivePinia } from 'pinia';
import { createApp, nextTick } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import VerifyView from './VerifyView.vue';
import { useSessionStore } from '../stores/session.js';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const err = (status: number, code: string) => reply(status, { error: { code, message: 'x' } });
const USER = { id: '1', email: 'a@b.com' };

async function mountView(fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetchMock);
  const pinia = createPinia();
  setActivePinia(pinia);
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }],
  });
  await router.push('/verify?token=tok');
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp(VerifyView);
  app.use(pinia);
  app.use(router);
  app.mount(el);
  await nextTick();
  return { app, el, router, session: useSessionStore() };
}

// First POST answers 401, so the view is on its password step.
async function mountPasswordStep(second: Response) {
  const fetchMock = vi.fn().mockResolvedValueOnce(err(401, 'unauthenticated'));
  fetchMock.mockResolvedValueOnce(second);
  const ctx = await mountView(fetchMock);
  await vi.waitFor(() => expect(ctx.el.querySelector('input[type="password"]')).not.toBeNull());
  return { ...ctx, fetchMock };
}

async function submit(el: HTMLElement, password = 'pw-123456') {
  const input = el.querySelector('input[type="password"]') as HTMLInputElement;
  input.value = password;
  input.dispatchEvent(new Event('input'));
  await nextTick();
  (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
}

describe('VerifyView', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('sits in a .surface card, max 28rem wide, with no fixed width so it reflows at 360', async () => {
    const { app, el } = await mountView(vi.fn().mockReturnValue(new Promise(() => {})));

    const panel = el.querySelector('main.surface') as HTMLElement;
    expect(panel).not.toBeNull();
    const style = getComputedStyle(panel);
    expect(style.maxWidth).toBe('448px');
    expect(style.width).not.toMatch(/^\d+px$/);
    app.unmount();
  });

  it('shows the expired state, not a password form, when the link is invalid', async () => {
    const { el } = await mountView(vi.fn().mockResolvedValue(err(404, 'not_found')));
    await vi.waitFor(() =>
      expect(el.textContent).toContain('That link expired or was already used'),
    );
    expect(el.querySelector('input[type="password"]')).toBeNull();
  });

  it('asks for the password and focuses it when the link opens in another browser', async () => {
    const { el } = await mountPasswordStep(reply(200, { user: USER }));
    expect(el.textContent).toContain('Confirm email');
    expect(el.textContent).not.toContain('That link expired or was already used');
    expect(document.activeElement).toBe(el.querySelector('input[type="password"]'));
  });

  it('sends the token with the password, then signs in and lands on /', async () => {
    const { el, fetchMock, router, session } = await mountPasswordStep(reply(200, { user: USER }));
    await submit(el);
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/'));
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({
      token: 'tok',
      password: 'pw-123456',
    });
    expect(session.user).toEqual(USER);
  });

  it('keeps the form and says "Wrong password" on a 401', async () => {
    const { el } = await mountPasswordStep(err(401, 'unauthenticated'));
    await submit(el);
    await vi.waitFor(() => expect(el.querySelector('[role="alert"]')).not.toBeNull());
    const alert = el.querySelector('[role="alert"]')!.textContent;
    expect(alert).toContain('Wrong password');
    expect(alert).toContain('Check it and try again, or reset it.');
    expect(el.querySelector('input[type="password"]')).not.toBeNull();
  });

  it('puts focus back on the password field after a refused attempt', async () => {
    const { el } = await mountPasswordStep(err(401, 'unauthenticated'));
    el.querySelector<HTMLButtonElement>('button[type="submit"]')!.focus();
    await submit(el);
    await vi.waitFor(() => expect(el.querySelector('[role="alert"]')).not.toBeNull());
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(el.querySelector('input[type="password"]')),
    );
  });

  it('says the password field is empty on a 400 validation_failed', async () => {
    const { el } = await mountPasswordStep(err(400, 'validation_failed'));
    await submit(el, '');
    await vi.waitFor(() => expect(el.querySelector('[role="alert"]')).not.toBeNull());
    const alert = el.querySelector('[role="alert"]')!.textContent;
    expect(alert).toContain('Enter your password');
    expect(alert).toContain('The password field is empty.');
  });

  it('says "Too many attempts" on a 429', async () => {
    const { el } = await mountPasswordStep(err(429, 'rate_limited'));
    await submit(el);
    await vi.waitFor(() => expect(el.querySelector('[role="alert"]')).not.toBeNull());
    const alert = el.querySelector('[role="alert"]')!.textContent;
    expect(alert).toContain('Too many attempts');
    expect(alert).toContain('Wait a few minutes, then try again.');
  });

  it('drops the form for the expired state when the link turns out invalid', async () => {
    const { el } = await mountPasswordStep(err(404, 'not_found'));
    await submit(el);
    await vi.waitFor(() =>
      expect(el.textContent).toContain('That link expired or was already used'),
    );
    expect(el.querySelector('input[type="password"]')).toBeNull();
  });

  it('keeps the form with a generic message on a 500', async () => {
    const { el } = await mountPasswordStep(err(500, 'internal'));
    await submit(el);
    await vi.waitFor(() => expect(el.querySelector('[role="alert"]')).not.toBeNull());
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('Something went wrong');
    expect(el.querySelector('input[type="password"]')).not.toBeNull();
    expect(el.textContent).not.toContain('That link expired or was already used');
  });
});

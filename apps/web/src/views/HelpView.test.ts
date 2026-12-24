import { createApp, nextTick } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROVIDER_PRIVACY_TEXT } from '@desk/contracts';
import HelpView from './HelpView.vue';

let router: Router;
let scrolled: string[];

async function mountView(url = '/help'): Promise<HTMLElement> {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }],
  });
  await router.push(url);
  const el = document.createElement('div');
  document.body.appendChild(el);
  createApp(HelpView).use(router).mount(el);
  await nextTick();
  return el;
}

const IDS = ['google', 'notion', 'capture', 'mail-calendar', 'no-account', 'stuck'];
const headingOf = (id: string) => document.querySelector(`#${id} h2`);

describe('HelpView', () => {
  beforeEach(() => {
    scrolled = [];
    vi.stubGlobal('scrollTo', vi.fn());
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('names the Guardian among the things that need no account', async () => {
    const el = await mountView();
    expect(el.querySelector('#no-account')!.textContent).toContain('News comes from the Guardian');
  });

  it('has a section with a focusable h2 for every "On this page" link', async () => {
    const el = await mountView();
    expect(el.querySelector('main.surface h1')?.textContent).toBe('Help');
    const hrefs = [...el.querySelectorAll('nav[aria-label="On this page"] a')].map((a) =>
      a.getAttribute('href'),
    );
    expect(hrefs).toEqual(IDS.map((id) => `#${id}`));
    for (const id of IDS) expect(headingOf(id)?.getAttribute('tabindex')).toBe('-1');
    expect(scrolled).toEqual([]);
  });

  // The router keeps the last page's scroll position, so a link low on /welcome opened Help mid-page.
  it('starts at the top when there is no hash', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    await mountView();
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('honours /help#notion on first load', async () => {
    await mountView('/help#notion');
    expect(scrolled).toEqual(['notion']);
    expect(document.activeElement).toBe(headingOf('notion'));
  });

  it('scrolls and focuses on an in-page link, also when pressed twice', async () => {
    const el = await mountView();
    const link = el.querySelector<HTMLAnchorElement>('nav a[href="#capture"]')!;
    link.click();
    await vi.waitFor(() => expect(router.currentRoute.value.hash).toBe('#capture'));
    expect(document.activeElement).toBe(headingOf('capture'));
    link.focus();
    link.click();
    expect(document.activeElement).toBe(headingOf('capture'));
  });

  it('follows the hash when it changes while open (back and forward)', async () => {
    await mountView();
    await router.push('/help#mail-calendar');
    await nextTick();
    expect(document.activeElement).toBe(headingOf('mail-calendar'));
  });

  it('renders the revoke text of all three providers', async () => {
    const el = await mountView();
    for (const text of Object.values(PROVIDER_PRIVACY_TEXT)) {
      expect(el.textContent).toContain(text.revoke);
    }
  });

  it('uses the on-screen Notion wording and a valid capture example', async () => {
    const el = await mountView();
    for (const message of [
      'Desk to Notion only',
      'Notion to Desk only',
      'Both ways',
      'No tables are shared with Desk yet.',
      'Desk needs edit access to that table in Notion.',
      "Notion sync isn't available on this server yet.",
    ]) {
      expect(el.textContent).toContain(message);
    }
    const sample = JSON.parse(el.querySelector('#capture pre code')!.textContent!);
    expect(sample).toEqual({
      amount: '4.50',
      currency: 'GBP',
      description: 'Coffee',
      category: 'Eating out',
    });
  });

  it('links out to Google permissions, the issue tracker, privacy and back to Desk', async () => {
    const el = await mountView();
    const hrefs = [...el.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(
      expect.arrayContaining([
        'https://myaccount.google.com/permissions',
        'https://github.com/MohamedRostom/Expenses-Dashboard/issues',
        '/privacy',
      ]),
    );
    const back = [...el.querySelectorAll('a')].find((a) => a.textContent === 'Back to Desk');
    expect(back?.getAttribute('href')).toBe('/');
  });
});

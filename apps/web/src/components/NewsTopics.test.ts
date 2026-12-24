import { createApp } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../api/client.js';
import { useSessionStore } from '../stores/session.js';
import NewsTopics from './NewsTopics.vue';

vi.mock('../api/client.js', async (orig) => ({ ...(await orig<object>()), apiFetch: vi.fn() }));

const flush = () => new Promise((r) => setTimeout(r));
const START = ['money', 'business', 'world'];
let app: ReturnType<typeof createApp> | undefined;

function mount(newsTopics = START) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSessionStore();
  session.user = { id: 'u', theme: 'dark', newsTopics } as never;
  const el = document.createElement('div');
  document.body.appendChild(el);
  app = createApp(NewsTopics).use(pinia);
  app.mount(el);
  const box = (name: string) =>
    [...el.querySelectorAll('label')]
      .find((l) => l.textContent!.trim() === name)!
      .querySelector('input')!;
  const ticked = () =>
    [...el.querySelectorAll('label')]
      .filter((l) => l.querySelector('input')!.checked)
      .map((l) => l.textContent!.trim());
  return { el, session, box, ticked };
}
/** What each PATCH /me sent. */
const sent = () =>
  vi.mocked(apiFetch).mock.calls.map(([path, init]) => {
    expect([path, init!.method]).toEqual(['/me', 'PATCH']);
    return (JSON.parse(init!.body as string) as { newsTopics: string[] }).newsTopics;
  });
/** Answers like the API: the saved list, on a user whose other fields may have moved on. */
const echo = (init?: RequestInit) => ({
  user: { theme: 'light', ...(JSON.parse(init!.body as string) as object) },
});

beforeEach(() => {
  vi.mocked(apiFetch)
    .mockReset()
    .mockImplementation(async (_path, init) => echo(init) as never);
});
afterEach(() => {
  app?.unmount();
  document.body.innerHTML = '';
});

describe('NewsTopics', () => {
  it('shows eight labelled checkboxes in a fieldset, ticked from the account', () => {
    const { el, ticked } = mount();
    expect(el.querySelector('fieldset legend')!.textContent).toContain('Topics');
    expect(el.querySelectorAll('fieldset label input[type="checkbox"]')).toHaveLength(8);
    expect(ticked()).toEqual(['Money', 'Business', 'World']);
    expect(el.textContent).toContain(
      'Choose what the News tab shows. Stories come from the Guardian.',
    );
  });

  it('saves the whole list on each change, and updates only the topics on the account', async () => {
    const { box, session } = mount();
    box('UK').click();
    await flush();
    expect(sent()).toEqual([['money', 'business', 'world', 'uk']]);
    expect(session.user).toMatchObject({
      theme: 'dark',
      newsTopics: ['money', 'business', 'world', 'uk'],
    });
  });

  it('two quick ticks: saves run one after another and the last carries both', async () => {
    const answers: (() => void)[] = [];
    vi.mocked(apiFetch).mockImplementation(
      (_path, init) => new Promise((r) => answers.push(() => r(echo(init) as never))),
    );
    const { box, ticked } = mount();
    box('UK').click();
    box('Science').click();
    await flush();
    expect(sent()).toHaveLength(1);
    answers[0]!();
    await flush();
    // The first answer must not undo the second tick.
    expect(ticked()).toContain('Science');
    answers[1]!();
    await flush();
    expect(sent().at(-1)).toEqual(['money', 'business', 'world', 'uk', 'science']);
    expect(ticked()).toEqual(['Money', 'Business', 'World', 'UK', 'Science']);
  });

  it('a failed save puts the box back and shows the error, which the next save clears', async () => {
    vi.mocked(apiFetch).mockRejectedValueOnce(new TypeError('offline'));
    const { el, box, ticked } = mount();
    box('Money').click();
    await flush();
    expect(ticked()).toEqual(['Money', 'Business', 'World']);
    expect(el.querySelector('[role="alert"]')!.textContent).toBe(
      "Couldn't save your topics. Try again.",
    );
    box('Sport').click();
    await flush();
    expect(sent().at(-1)).toEqual(['money', 'business', 'world', 'sport']);
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('unticking the last box saves []', async () => {
    const { box, ticked } = mount(['world']);
    box('World').click();
    await flush();
    expect(sent()).toEqual([[]]);
    expect(ticked()).toEqual([]);
  });
});

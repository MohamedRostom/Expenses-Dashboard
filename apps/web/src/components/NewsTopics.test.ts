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

/** What the API holds; another device can change it behind the page's back. */
let server: { newsTopics: string[]; newsPerTopic: number };

function mount(newsTopics = START, newsPerTopic?: number) {
  server = { newsTopics, newsPerTopic: newsPerTopic ?? 3 };
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSessionStore();
  session.user = { id: 'u', theme: 'dark', newsTopics, newsPerTopic } as never;
  const el = document.createElement('div');
  document.body.appendChild(el);
  app = createApp(NewsTopics).use(pinia);
  app.mount(el);
  const box = (name: string) =>
    [...el.querySelectorAll('fieldset label')]
      .find((l) => l.textContent!.trim() === name)!
      .querySelector('input')!;
  const ticked = () =>
    [...el.querySelectorAll('fieldset label')]
      .filter((l) => l.querySelector('input')!.checked)
      .map((l) => l.textContent!.trim());
  const select = () =>
    [...el.querySelectorAll('label')]
      .find((l) => l.querySelector('span')?.textContent === 'Stories per topic')!
      .querySelector('select')!;
  const choose = (value: string) => {
    select().value = value;
    select().dispatchEvent(new Event('change'));
  };
  return { el, session, box, ticked, select, choose };
}
/** What each PATCH /me sent. */
const bodies = () =>
  vi.mocked(apiFetch).mock.calls.map(([path, init]) => {
    expect([path, init!.method]).toEqual(['/me', 'PATCH']);
    return JSON.parse(init!.body as string) as { newsTopics?: string[]; newsPerTopic?: number };
  });
const sent = () => bodies().map((b) => b.newsTopics);
/** Answers like the API: saves what was sent and returns both, on a user whose other fields may have
 * moved on. */
const echo = (init?: RequestInit) => {
  server = { ...server, ...(JSON.parse(init!.body as string) as object) };
  return { user: { theme: 'light', ...server } };
};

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
      'Choose the topics for your news. Stories come from the Guardian.',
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
      "Couldn't save your news settings. Try again.",
    );
    box('Sport').click();
    await flush();
    expect(sent().at(-1)).toEqual(['money', 'business', 'world', 'sport']);
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('offers 1 to 10 stories per topic, starting from the account', () => {
    const { select } = mount();
    expect([...select().options].map((o) => o.value)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
    ]);
    expect(select().value).toBe('3');
    app!.unmount();
    document.body.innerHTML = '';
    expect(mount(START, 5).select().value).toBe('5');
  });

  it('each control sends only its own field, the number as a number', async () => {
    const { box, choose, session } = mount();
    choose('7');
    await flush();
    box('UK').click();
    await flush();
    expect(bodies()).toEqual([
      { newsPerTopic: 7 },
      { newsTopics: ['money', 'business', 'world', 'uk'] },
    ]);
    expect(session.user).toMatchObject({ theme: 'dark', newsPerTopic: 7 });
  });

  it('a tick and a number changed quickly are both in the last save', async () => {
    const answers: (() => void)[] = [];
    vi.mocked(apiFetch).mockImplementation(
      (_path, init) => new Promise((r) => answers.push(() => r(echo(init) as never))),
    );
    const { box, choose, select } = mount();
    box('UK').click();
    choose('7');
    await flush();
    expect(bodies()).toHaveLength(1);
    answers[0]!();
    await flush();
    // The first answer must not undo the number.
    expect(select().value).toBe('7');
    answers[1]!();
    await flush();
    expect(bodies().at(-1)).toEqual({ newsPerTopic: 7 });
    expect(select().value).toBe('7');
  });

  it('a tick picks up a number saved elsewhere', async () => {
    const { box, select, session } = mount();
    server.newsPerTopic = 8;
    box('UK').click();
    await flush();
    expect(select().value).toBe('8');
    expect(session.user).toMatchObject({ newsPerTopic: 8 });
  });

  it('a failed tick goes out again with the number that was waiting', async () => {
    let fail!: () => void;
    vi.mocked(apiFetch).mockImplementationOnce(
      () => new Promise((_r, reject) => (fail = () => reject(new TypeError('offline')))),
    );
    const { el, box, choose, ticked } = mount();
    box('UK').click();
    choose('7');
    fail();
    await flush();
    expect(bodies().at(-1)).toEqual({
      newsTopics: ['money', 'business', 'world', 'uk'],
      newsPerTopic: 7,
    });
    expect(ticked()).toContain('UK');
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('a failed save puts the number back and says so', async () => {
    vi.mocked(apiFetch).mockRejectedValueOnce(new TypeError('offline'));
    const { el, choose, select } = mount();
    choose('7');
    await flush();
    expect(select().value).toBe('3');
    expect(el.querySelector('[role="alert"]')!.textContent).toBe(
      "Couldn't save your news settings. Try again.",
    );
  });

  it('unticking the last box saves []', async () => {
    const { box, ticked } = mount(['world']);
    box('World').click();
    await flush();
    expect(sent()).toEqual([[]]);
    expect(ticked()).toEqual([]);
  });
});

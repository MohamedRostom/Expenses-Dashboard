import { describe, expect, it, vi } from 'vitest';
import search from './fixtures/search.json' with { type: 'json' };
import odd from './fixtures/search-odd-items.json' with { type: 'json' };
import { GuardianClient, mapResults } from './client.js';
import { GuardianFake } from './fake.js';
import { SourceError, SourcePaused } from './index.js';

const ALL = [
  'money',
  'business',
  'world',
  'uk-news',
  'technology',
  'sport',
  'football',
  'science',
  'culture',
];

function setup(respond: () => Promise<Response>) {
  const f = vi.fn<typeof fetch>(respond);
  return { f, client: new GuardianClient({ apiKey: 'test-key', fetchImpl: f }) };
}
const json = (body: unknown, status = 200) =>
  setup(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

describe('GuardianClient', () => {
  it('sends the key as a header and never in the URL', async () => {
    const { f, client } = json(search.response.body);
    await client.latest(['sport', 'football'], 200);
    const [url, init] = f.mock.calls[0]!;
    expect(String(url)).toBe(
      'https://content.guardianapis.com/search?section=sport%7Cfootball&order-by=newest&show-fields=byline,trailText&page-size=200',
    );
    expect(String(url)).not.toContain('test-key');
    expect(new Headers(init?.headers).get('api-key')).toBe('test-key');
  });

  it('maps the fixture', async () => {
    const items = await json(search.response.body).client.latest(ALL, 200);
    expect(items).toHaveLength(90);
    expect(items[0]).toEqual({
      id: 'money/2026/dec/23/invented-story-1',
      section: 'money',
      headline: 'Savers offered a fixed rate for the first time this winter',
      byline: 'Alex Example',
      url: 'https://www.theguardian.com/money/2026/dec/23/invented-story-1',
      publishedAt: '2026-12-23T11:00:00Z',
      summary: 'Banks are competing for deposits again, but the best rates come with conditions.',
    });
  });

  it('keeps an item without a byline as null and drops items with no title, a bad date or another host', async () => {
    const items = await json(odd.response.body).client.latest(['world'], 200);
    expect(items.map((i) => [i.id, i.byline])).toEqual([
      ['world/odd-good', 'Robin Invented'],
      ['world/odd-no-fields', null],
    ]);
  });

  it('strips tags from the summary, keeps other text, and gives null when there is none', async () => {
    const items = await json(odd.response.body).client.latest(['world'], 200);
    expect(items.map((i) => i.summary)).toEqual([
      'Live: CO2 levels fall for a year, if x < 5',
      null,
    ]);
  });

  it('gives null for a summary that is empty once its tags are gone', () => {
    const good = odd.response.body.response.results[0]!;
    const body = {
      response: { results: [{ ...good, fields: { trailText: '<strong></strong>' } }] },
    };
    expect(mapResults(body)[0]!.summary).toBeNull();
  });

  it('keeps a space between the words of neighbouring block tags', () => {
    const good = odd.response.body.response.results[0]!;
    const body = {
      response: { results: [{ ...good, fields: { trailText: '<p>A</p><ul><li>B</li></ul>' } }] },
    };
    expect(mapResults(body)[0]!.summary).toBe('A B');
  });

  it('leaves no tag behind when removing one uncovers another', () => {
    const good = odd.response.body.response.results[0]!;
    const body = {
      response: { results: [{ ...good, fields: { trailText: '<<b>b>Live, if x < 5' } }] },
    };
    expect(mapResults(body)[0]!.summary).toBe('Live, if x < 5');
  });

  it('429 throws SourcePaused', async () => {
    const err: unknown = await json({}, 429)
      .client.latest(['world'], 1)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourcePaused);
    expect(String(err)).not.toContain('test-key');
  });

  it.each([
    ['500', json({}, 500)],
    ['a body without response.results', json({ response: {} })],
    ['a body that is not JSON', setup(() => Promise.resolve(new Response('<html>')))],
    [
      'a timeout whose error names the key',
      setup(() => Promise.reject(new DOMException('timed out, api-key test-key', 'TimeoutError'))),
    ],
  ])('%s throws SourceError without the key', async (_name, { client }) => {
    const err = (await client.latest(['world'], 1).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(SourceError);
    expect(`${err.message} ${String(err.cause)}`).not.toContain('test-key');
  });
});

describe('GuardianFake', () => {
  it('honours the sections and the limit, and records each call', async () => {
    const fake = new GuardianFake();
    const items = await fake.latest(['sport', 'football'], 3);
    expect(items.map((i) => i.section)).toEqual(['sport', 'football', 'sport']);
    expect(fake.calls).toEqual([{ sections: ['sport', 'football'], limit: 3 }]);
  });

  it('starts with at least ten stories per section', async () => {
    const items = await new GuardianFake().latest(ALL, 200);
    for (const s of ALL)
      expect(items.filter((i) => i.section === s).length).toBeGreaterThanOrEqual(10);
  });

  it('fails when told to', async () => {
    const fake = new GuardianFake();
    fake.failWith = new SourceError('down');
    await expect(fake.latest(['world'], 1)).rejects.toThrow('down');
  });
});

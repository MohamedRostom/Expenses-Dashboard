import { describe, expect, it, vi } from 'vitest';
import searchApple from './fixtures/search-apple.json' with { type: 'json' };
import searchMany from './fixtures/search-many.json' with { type: 'json' };
import historyAapl from './fixtures/history-aapl.json' with { type: 'json' };
import historyVod from './fixtures/history-vod-lse.json' with { type: 'json' };
import history402 from './fixtures/history-402.json' with { type: 'json' };
import history429 from './fixtures/history-429.json' with { type: 'json' };
import history404 from './fixtures/history-404.json' with { type: 'json' };
import historyVwrl from './fixtures/history-vwrl-lse.json' with { type: 'json' };
import { change, formatPercent, formatPrice, periodStats, slicePeriod } from '@desk/core';
import { EodhdClient, mapHistory } from './client.js';
import { StocksFake } from './fake.js';
import { ListingGone, SourceError, SourcePaused, type StockSource } from './index.js';

type Fixture = { response: { status: number; headers?: Record<string, string>; body: unknown } };

function stub(fixture: Fixture) {
  return vi.fn(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- typed params so mock.calls carries url/init
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify(fixture.response.body), {
        status: fixture.response.status,
        ...(fixture.response.headers ? { headers: fixture.response.headers } : {}),
      }),
  );
}
const asFetch = (f: ReturnType<typeof stub>) => f as unknown as typeof fetch;
const client = (f: Fixture) => new EodhdClient({ apiKey: 'sekret', fetchImpl: asFetch(stub(f)) });

describe.each<[string, (fixture: Fixture) => StockSource]>([
  ['EodhdClient', client],
  ['StocksFake', () => new StocksFake()],
])('%s', (_name, make) => {
  it('search keeps only US/LSE stocks and ETFs priced in USD/GBP/GBX', async () => {
    const r = await make(searchApple).search('apple');
    expect(r.map((x) => x.id)).toEqual(['AAPL.US', 'APLE.US', '0R2V.LSE']);
    expect(r[0]).toEqual({
      id: 'AAPL.US',
      ticker: 'AAPL',
      exchange: 'US',
      name: 'Apple Inc',
      unit: 'USD',
    });
  });

  it('history returns [date, units] oldest first from close', async () => {
    const h = await make(historyAapl).history('AAPL.US', '2025-01-01', '2027-01-01');
    expect(h).toHaveLength(40);
    expect(h[0]![0] < h[39]![0]).toBe(true);
    expect(h[0]![1]).toBe(Math.round(historyAapl.response.body[0]!.close * 10000));
    // close 340.42; adjusted_close would be 340.1615
    expect(h[0]).toEqual(['2026-10-08', 3_404_200]);
  });
});

describe('EodhdClient', () => {
  it('search caps at 15', async () => {
    expect(await client(searchMany).search('a')).toHaveLength(15);
  });

  it('maps GBX history to units, weekend gap kept as is', async () => {
    const h = await client(historyVod).history('VOD.LSE', '2026-11-26', '2026-12-01');
    expect(h).toEqual([
      ['2026-11-26', 724600],
      ['2026-11-27', 728000],
      ['2026-11-30', 731200],
      ['2026-12-01', 729000],
    ]);
  });

  it('sends the token in the query string only, with fmt=json and the documented paths', async () => {
    const f = stub(historyVod);
    await new EodhdClient({ apiKey: 'sekret', fetchImpl: asFetch(f) }).history(
      'VOD.LSE',
      '2026-01-01',
      '2026-02-01',
    );
    const [url, init] = f.mock.calls[0]!;
    expect(String(url)).toBe(
      'https://eodhd.com/api/eod/VOD.LSE?from=2026-01-01&to=2026-02-01&period=d&api_token=sekret&fmt=json',
    );
    expect(JSON.stringify(init?.headers)).not.toContain('sekret');
    await new EodhdClient({ apiKey: 'sekret', fetchImpl: asFetch(f) }).search('a b');
    expect(String(f.mock.calls[1]![0])).toContain('/search/a%20b?type=stock&limit=15&');
  });

  it('402 pauses until the next 00:00 UTC', async () => {
    const c = new EodhdClient({
      apiKey: 'k',
      fetchImpl: asFetch(stub(history402)),
      now: () => new Date('2026-12-04T22:00:00Z'),
    });
    await expect(c.history('AAPL.US', 'a', 'b')).rejects.toMatchObject({
      name: 'SourcePaused',
      retryAfterMs: 2 * 3600 * 1000,
    });
  });

  it('429 pauses per Retry-After', async () => {
    await expect(client(history429).history('AAPL.US', 'a', 'b')).rejects.toMatchObject({
      retryAfterMs: 120_000,
    });
    await expect(client(history429).history('AAPL.US', 'a', 'b')).rejects.toBeInstanceOf(
      SourcePaused,
    );
  });

  it('history skips rows without a numeric close or an ISO date, so one bad day never fails the listing', async () => {
    const body = [
      { date: '2026-12-01', close: 7.29 },
      { date: '2026-12-02', close: null },
      { date: '2026-12-03' },
      { date: '2026-12-04', close: '7.31' },
      { date: '04/12/2026', close: 7.3 },
      { date: '2026-12-05', close: 7.32 },
    ];
    const h = await client({ response: { status: 200, body } }).history('VOD.LSE', 'a', 'b');
    expect(h).toEqual([
      ['2026-12-01', 72900],
      ['2026-12-05', 73200],
    ]);
  });

  it('history drops a day whose close is 0 or negative instead of failing the whole listing', async () => {
    const body = [
      { date: '2026-12-01', close: 7.29 },
      { date: '2026-12-02', close: 0 },
      { date: '2026-12-03', close: -1 },
      { date: '2026-12-05', close: 0.00004 },
      { date: '2026-12-04', close: 7.3 },
    ];
    const h = await client({ response: { status: 200, body } }).history('VOD.LSE', 'a', 'b');
    expect(h).toEqual([
      ['2026-12-01', 72900],
      ['2026-12-04', 73000],
    ]);
  });

  it('429 with Retry-After 0 still pauses for at least a second', async () => {
    const r = { response: { status: 429, headers: { 'retry-after': '0' }, body: {} } };
    await expect(client(r).history('AAPL.US', 'a', 'b')).rejects.toMatchObject({
      retryAfterMs: 1000,
    });
  });

  it('404 on history is ListingGone', async () => {
    await expect(client(history404).history('GONE.US', 'a', 'b')).rejects.toBeInstanceOf(
      ListingGone,
    );
  });

  it('401, 5xx and network failures are SourceError', async () => {
    for (const status of [401, 500, 503]) {
      await expect(client({ response: { status, body: {} } }).search('x')).rejects.toBeInstanceOf(
        SourceError,
      );
    }
    const boom = new EodhdClient({
      apiKey: 'sekret',
      fetchImpl: (async () => {
        throw new TypeError('fetch failed https://eodhd.com/api/search/x?api_token=sekret');
      }) as unknown as typeof fetch,
    });
    await expect(boom.search('x')).rejects.toBeInstanceOf(SourceError);
  });

  it('no thrown error message or cause contains the token', async () => {
    const boom = new EodhdClient({
      apiKey: 'sekret',
      fetchImpl: (async () => {
        throw new TypeError('fetch failed https://eodhd.com/api/search/x?api_token=sekret');
      }) as unknown as typeof fetch,
    });
    const cases = [
      boom.search('x'),
      client({ response: { status: 500, body: {} } }).search('x'),
      client(history402).history('A.US', 'a', 'b'),
      client(history404).history('A.US', 'a', 'b'),
    ];
    for (const p of cases) {
      const e = (await p.then(
        () => undefined,
        (err: Error) => err,
      )) as Error;
      expect(e.message).not.toContain('api_token');
      expect(e.message).not.toContain('sekret');
      expect(String(e.cause ?? '')).not.toContain('api_token');
    }
  });
});

describe('StocksFake', () => {
  it('counts calls and matches name or ticker case-insensitively', async () => {
    const f = new StocksFake();
    expect((await f.search('VODA')).map((x) => x.id)).toContain('VOD.LSE');
    expect((await f.search('aapl')).map((x) => x.id)).toContain('AAPL.US');
    await f.history('VOD.LSE', '2026-01-01', '2027-01-01');
    expect(f.calls).toEqual({ search: 2, history: 1 });
  });

  it('"a" finds at least 5 listings, and MSFT.US and BARC.LSE have a year of closes ending 2026-12-03', async () => {
    const f = new StocksFake();
    expect((await f.search('a')).length).toBeGreaterThanOrEqual(5);
    expect((await f.search('microsoft'))[0]).toMatchObject({ id: 'MSFT.US', unit: 'USD' });
    expect((await f.search('barclays'))[0]).toMatchObject({ id: 'BARC.LSE', unit: 'GBX' });
    for (const id of ['MSFT.US', 'BARC.LSE']) {
      const h = await f.history(id, '0000-01-01', '9999-12-31');
      expect(h.length).toBeGreaterThan(250);
      expect(h.at(-1)![0]).toBe('2026-12-03');
    }
  });

  it('failAll, pauseSource and delist throw the matching errors', async () => {
    const f = new StocksFake();
    f.failAll(true);
    await expect(f.search('a')).rejects.toBeInstanceOf(SourceError);
    f.failAll(false);
    f.pauseSource(60_000);
    await expect(f.history('VOD.LSE', 'a', 'z')).rejects.toBeInstanceOf(SourcePaused);
    f.pauseSource(0);
    f.delist('VOD.LSE');
    await expect(f.history('VOD.LSE', 'a', 'z')).rejects.toBeInstanceOf(ListingGone);
  });
});

// Every expected value below was worked out by hand from the fixture's published closes.
describe('SC-002: fixture figures match values worked out by hand', () => {
  const vwrl = mapHistory(historyVwrl.response.body);
  const gbp = (u: number) => formatPrice(u, 'GBP');

  it('a pound-quoted London ETF: latest close and change since the previous close', () => {
    const [prev, last] = vwrl.slice(-2);
    expect(gbp(last![1])).toBe('£114.48');
    const c = change(prev![1], last![1]);
    expect([c.direction, gbp(Math.abs(c.units)), formatPercent(c.bp)]).toEqual([
      'down',
      '£0.27',
      '-0.24 %',
    ]);
  });

  it('the UK summer bank holiday (Mon 2026-08-31) is a gap: Tuesday changes against Friday', () => {
    const dates = vwrl.map(([d]) => d);
    expect(dates).not.toContain('2026-08-31');
    const i = dates.indexOf('2026-09-01');
    expect(dates[i - 1]).toBe('2026-08-28');
    const c = change(vwrl[i - 1]![1], vwrl[i]![1]);
    expect([c.direction, gbp(Math.abs(c.units)), formatPercent(c.bp)]).toEqual([
      'down',
      '£0.64',
      '-0.56 %',
    ]);
  });

  // 6M and 1Y reach back past the fixture's first close, so they equal 1M.
  it.each([
    ['1W', 5, '£114.20', '£0.28', '+0.25 %', '£113.56'],
    ['1M', 10, '£112.34', '£2.14', '+1.90 %', '£112.34'],
    ['6M', 10, '£112.34', '£2.14', '+1.90 %', '£112.34'],
    ['1Y', 10, '£112.34', '£2.14', '+1.90 %', '£112.34'],
  ] as const)('%s: first, last, change, high and low', (period, n, first, amount, pct, low) => {
    const slice = slicePeriod(vwrl, period, vwrl.at(-1)![0]);
    expect(slice).toHaveLength(n);
    const s = periodStats(slice)!;
    expect([
      gbp(s.first),
      gbp(s.last),
      s.change!.direction,
      gbp(Math.abs(s.change!.units)),
      formatPercent(s.change!.bp),
      gbp(s.high),
      gbp(s.low),
    ]).toEqual([first, '£114.48', 'up', amount, pct, '£114.75', low]);
  });

  it('US Thanksgiving (Thu 2026-11-26) is a gap in AAPL: Friday changes against Wednesday', () => {
    const aapl = mapHistory(historyAapl.response.body);
    const dates = aapl.map(([d]) => d);
    expect(dates).not.toContain('2026-11-26');
    const i = dates.indexOf('2026-11-27');
    expect(dates[i - 1]).toBe('2026-11-25');
    const c = change(aapl[i - 1]![1], aapl[i]![1]);
    expect([c.direction, formatPrice(c.units, 'USD'), formatPercent(c.bp)]).toEqual([
      'up',
      '$2.96 USD',
      '+0.83 %',
    ]);
  });

  it('the fake and the mock serve the GBP ETF', async () => {
    const f = new StocksFake();
    expect(await f.history('VWRL.LSE', '0000-01-01', '9999-12-31')).toEqual(vwrl);
    expect((await f.search('vwrl'))[0]).toMatchObject({ id: 'VWRL.LSE', unit: 'GBP' });
  });
});

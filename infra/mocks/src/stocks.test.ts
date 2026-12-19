// Spec 008 T013: the real EodhdClient driven against the Hono mock in-process, proving the mock
// speaks the wire shape the client parses and its control routes steer the shared StocksFake.
import { describe, expect, it } from 'vitest';
import { EodhdClient } from '@desk/connectors/stocks/client';
import { ListingGone, SourceError, SourcePaused } from '@desk/connectors/stocks';
import { createStocksMockApp } from './stocks.js';

function harness() {
  const app = createStocksMockApp();
  const fetchImpl = ((input: string | URL, init?: RequestInit) =>
    app.request(input, init)) as unknown as typeof fetch;
  const client = new EodhdClient({ apiKey: 'dummy', fetchImpl, baseUrl: 'http://mocks.test' });
  const control = async (path: string, body?: unknown) => {
    const res = await app.request(`http://mocks.test/__control/stocks/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    expect(res.status).toBe(200);
  };
  return { client, control };
}

describe('Stocks mock (T013)', () => {
  it('search and history round-trip through the real client', async () => {
    const { client } = harness();
    const found = await client.search('vod');
    expect(found.map((l) => l.id)).toContain('VOD.LSE');
    expect(found.find((l) => l.id === 'VOD.LSE')!.unit).toBe('GBX');
    const closes = await client.history('AAPL.US', '2026-01-01', '2026-12-31');
    expect(closes.length).toBeGreaterThan(5);
    expect(closes[0]![0] < closes[1]![0]).toBe(true);
    expect(Number.isInteger(closes[0]![1])).toBe(true);
  });

  it('delist answers 404, which the client maps to ListingGone', async () => {
    const { client, control } = harness();
    await control('delist', { id: 'AAPL.US' });
    await expect(client.history('AAPL.US', '2026-01-01', '2026-12-31')).rejects.toBeInstanceOf(
      ListingGone,
    );
  });

  it('pause answers 429 with Retry-After and {ms:0} clears it', async () => {
    const { client, control } = harness();
    await control('pause', { ms: 60_000 });
    const err = await client.search('vod').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourcePaused);
    await control('pause', { ms: 0 });
    await expect(client.search('vod')).resolves.not.toHaveLength(0);
  });

  it('fail answers 500 and reset restores everything', async () => {
    const { client, control } = harness();
    await control('fail', { on: true });
    await expect(client.search('vod')).rejects.toBeInstanceOf(SourceError);
    await control('delist', { id: 'AAPL.US' });
    await control('reset');
    await expect(client.search('vod')).resolves.not.toHaveLength(0);
    await expect(client.history('AAPL.US', '2026-01-01', '2026-12-31')).resolves.not.toHaveLength(
      0,
    );
  });
});

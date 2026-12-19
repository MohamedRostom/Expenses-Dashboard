import { toUnits, type Close, type Unit } from '@desk/core';
import {
  ListingGone,
  SourceError,
  SourcePaused,
  type ListingResult,
  type StockSource,
} from './index.js';

const BASE_URL = 'https://eodhd.com/api';
const EXCHANGES = ['US', 'LSE'];
const TYPES = ['Common Stock', 'ETF'];
const UNITS = ['USD', 'GBP', 'GBX'];

type Rec = Record<string, unknown>;

export function mapSearch(body: unknown): ListingResult[] {
  if (!Array.isArray(body)) return [];
  return (body as Rec[])
    .filter(
      (r) =>
        EXCHANGES.includes(r.Exchange as string) &&
        TYPES.includes(r.Type as string) &&
        UNITS.includes(r.Currency as string) &&
        typeof r.Code === 'string' &&
        typeof r.Name === 'string',
    )
    .slice(0, 15)
    .map((r) => ({
      id: `${r.Code as string}.${r.Exchange as string}`,
      ticker: r.Code as string,
      exchange: r.Exchange as 'US' | 'LSE',
      name: (r.Name as string).slice(0, 200),
      unit: r.Currency as Unit,
    }));
}

export function mapHistory(body: unknown): Close[] {
  if (!Array.isArray(body)) throw new SourceError('eodhd returned an unexpected history body');
  try {
    // A day with no positive numeric close or a malformed date is dropped, not fatal: EODHD sends null (and sometimes 0) closes now and then.
    return (body as Rec[])
      .filter(
        (r) =>
          // 0.00005 is the smallest close that rounds to 1 unit; toUnits throws below it.
          typeof r.close === 'number' &&
          r.close >= 0.00005 &&
          /^\d{4}-\d{2}-\d{2}$/.test(String(r.date)),
      )
      .map((r): Close => [r.date as string, toUnits(r.close as number)])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  } catch (cause) {
    throw new SourceError('eodhd returned an invalid price', { cause });
  }
}

/** EODHD over fetch. The api_token is in the query string only and never reaches an error message. */
export class EodhdClient implements StockSource {
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly now: () => Date;

  constructor(opts: {
    apiKey: string;
    fetchImpl?: typeof fetch;
    baseUrl?: string;
    now?: () => Date;
  }) {
    // Unbound: workerd rejects the global fetch called as a method ("Illegal invocation").
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
    let base = opts.baseUrl ?? BASE_URL;
    while (base.endsWith('/')) base = base.slice(0, -1);
    this.baseUrl = base;
    this.apiKey = opts.apiKey;
    this.now = opts.now ?? (() => new Date());
  }

  search(query: string): Promise<ListingResult[]> {
    return this.get(`/search/${encodeURIComponent(query)}`, 'type=stock&limit=15').then(mapSearch);
  }

  history(id: string, from: string, to: string): Promise<Close[]> {
    return this.get(`/eod/${encodeURIComponent(id)}`, `from=${from}&to=${to}&period=d`, id).then(
      mapHistory,
    );
  }

  private async get(path: string, query: string, id?: string): Promise<unknown> {
    const url = `${this.baseUrl}${path}?${query}&api_token=${encodeURIComponent(this.apiKey)}&fmt=json`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // No cause: runtime fetch errors can carry the request URL, and with it the token.
      throw new SourceError('eodhd request failed');
    }
    if (res.status === 402 || res.status === 429) {
      const header = res.headers.get('retry-after');
      const secs = Number(header);
      if (res.status === 429 && header && Number.isFinite(secs))
        throw new SourcePaused(Math.max(secs, 1) * 1000);
      // A 402, or a 429 without a seconds Retry-After (missing or an HTTP-date), waits for the daily reset.
      const n = this.now();
      const next = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + 1);
      throw new SourcePaused(next - n.getTime());
    }
    if (res.status === 404 && id) throw new ListingGone(id);
    if (!res.ok) throw new SourceError(`eodhd responded ${res.status}`);
    try {
      return await res.json();
    } catch (cause) {
      throw new SourceError('eodhd returned invalid JSON', { cause });
    }
  }
}

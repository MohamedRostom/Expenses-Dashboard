import type { NewsItem } from '@desk/core';
import { SourceError, SourcePaused, type NewsSource } from './index.js';

const BASE_URL = 'https://content.guardianapis.com';
const LINK_PREFIX = 'https://www.theguardian.com/';
const DEFAULT_PAUSE_MS = 15 * 60_000;

type Rec = Record<string, unknown>;

/** The Guardian's `trailText` carries a little HTML; a bare `<` in the text stays. */
function toSummary(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let text = raw;
  let before: string;
  // Again until nothing changes: removing a tag can uncover another, as in `<<b>b>`.
  do {
    before = text;
    text = text.replace(/<\/?(?:br|p|li)\b[^>]*>/gi, ' ').replace(/<\/?[a-z][^>]*>/gi, '');
  } while (text !== before);
  text = text.replace(/\s+/g, ' ').trim();
  return text === '' ? null : text;
}

/** Drops an item without a title, a readable date or a Guardian link; the rest still show. */
export function mapResults(body: unknown): NewsItem[] {
  const results = (body as { response?: { results?: unknown } } | null)?.response?.results;
  if (!Array.isArray(results)) throw new SourceError('guardian returned an unexpected body');
  return (results as (Rec | null)[]).flatMap((r): NewsItem[] => {
    if (
      typeof r?.id !== 'string' ||
      typeof r.sectionId !== 'string' ||
      typeof r.webTitle !== 'string' ||
      r.webTitle === '' ||
      typeof r.webUrl !== 'string' ||
      !r.webUrl.startsWith(LINK_PREFIX) ||
      typeof r.webPublicationDate !== 'string' ||
      Number.isNaN(Date.parse(r.webPublicationDate))
    )
      return [];
    const fields = r.fields as Rec | null | undefined;
    const byline = fields?.byline;
    return [
      {
        id: r.id,
        section: r.sectionId,
        headline: r.webTitle,
        byline: typeof byline === 'string' && byline !== '' ? byline : null,
        url: r.webUrl,
        publishedAt: r.webPublicationDate,
        summary: toSummary(fields?.trailText),
      },
    ];
  });
}

/** The Guardian Open Platform over fetch. The key travels in a header only. */
export class GuardianClient implements NewsSource {
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(opts: { apiKey: string; fetchImpl?: typeof fetch; baseUrl?: string | undefined }) {
    // Unbound: workerd rejects the global fetch called as a method ("Illegal invocation").
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
    let base = opts.baseUrl ?? BASE_URL;
    while (base.endsWith('/')) base = base.slice(0, -1);
    this.baseUrl = base;
    this.apiKey = opts.apiKey;
  }

  async latest(sections: readonly string[], limit: number): Promise<NewsItem[]> {
    const section = encodeURIComponent(sections.join('|'));
    const url = `${this.baseUrl}/search?section=${section}&order-by=newest&show-fields=byline,trailText&page-size=${limit}`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        headers: { Accept: 'application/json', 'api-key': this.apiKey },
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // No cause: runtime fetch errors can carry the request, and with it the key.
      throw new SourceError('guardian request failed');
    }
    if (res.status === 429) {
      const secs = Number(res.headers.get('retry-after'));
      throw new SourcePaused(secs > 0 ? secs * 1000 : DEFAULT_PAUSE_MS);
    }
    if (!res.ok) throw new SourceError(`guardian responded ${res.status}`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new SourceError('guardian returned invalid JSON');
    }
    return mapResults(body);
  }
}

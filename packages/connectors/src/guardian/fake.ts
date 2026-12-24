import type { NewsItem } from '@desk/core';
import search from './fixtures/search.json' with { type: 'json' };
import { mapResults } from './client.js';
import type { NewsSource } from './index.js';

/** Deterministic NewsSource serving the fixture, for tests, mocks and e2e-ci. */
export class GuardianFake implements NewsSource {
  readonly calls: { sections: readonly string[]; limit: number }[] = [];
  /** Newest first, as the real source answers. */
  items: NewsItem[] = mapResults(search.response.body);
  failWith: Error | null = null;

  async latest(sections: readonly string[], limit: number): Promise<NewsItem[]> {
    this.calls.push({ sections, limit });
    if (this.failWith) throw this.failWith;
    return this.items.filter((i) => sections.includes(i.section)).slice(0, limit);
  }
}

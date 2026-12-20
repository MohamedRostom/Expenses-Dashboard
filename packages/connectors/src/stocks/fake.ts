import historyAapl from './fixtures/history-aapl.json' with { type: 'json' };
import historyVod from './fixtures/history-vod-lse.json' with { type: 'json' };
import historyPenny from './fixtures/history-penny-us.json' with { type: 'json' };
import historyVwrl from './fixtures/history-vwrl-lse.json' with { type: 'json' };
import searchApple from './fixtures/search-apple.json' with { type: 'json' };
import searchVod from './fixtures/search-vod.json' with { type: 'json' };
import searchMore from './fixtures/search-more.json' with { type: 'json' };
import historyMsft from './fixtures/history-msft-us.json' with { type: 'json' };
import historyBarc from './fixtures/history-barc-lse.json' with { type: 'json' };
import type { Close } from '@desk/core';
import { mapHistory, mapSearch } from './client.js';
import {
  ListingGone,
  SourceError,
  SourcePaused,
  type ListingResult,
  type StockSource,
} from './index.js';

/** Deterministic StockSource replaying the fixtures, for tests, mocks and e2e-ci. */
export class StocksFake implements StockSource {
  readonly calls = { search: 0, history: 0 };
  private readonly catalogue: ListingResult[] = [
    ...mapSearch(searchApple.response.body),
    ...mapSearch(searchVod.response.body),
    ...mapSearch(searchMore.response.body),
  ].filter((l, i, all) => all.findIndex((o) => o.id === l.id) === i);
  private readonly histories = new Map<string, Close[]>([
    ['AAPL.US', mapHistory(historyAapl.response.body)],
    ['VOD.LSE', mapHistory(historyVod.response.body)],
    ['SNDL.US', mapHistory(historyPenny.response.body)],
    ['VWRL.LSE', mapHistory(historyVwrl.response.body)],
    ['MSFT.US', mapHistory(historyMsft.response.body)],
    ['BARC.LSE', mapHistory(historyBarc.response.body)],
  ]);
  private readonly gone = new Set<string>();
  private pausedUntil = 0;
  private failing = false;
  private failingIds = new Set<string>();

  /** ms > 0: throw SourcePaused until that long from now; 0 clears. */
  pauseSource(ms: number): void {
    this.pausedUntil = ms > 0 ? Date.now() + ms : 0;
  }

  failAll(on: boolean): void {
    this.failing = on;
  }

  /** History for these ids throws the same SourceError as failAll; searches are unaffected. Replaces the set. */
  failIds(ids: string[]): void {
    this.failingIds = new Set(ids);
  }

  /** Every history call for this id throws ListingGone until a new StocksFake (the mock's reset). */
  delist(id: string): void {
    this.gone.add(id);
  }

  private guard(): void {
    if (this.failing) throw new SourceError('StocksFake: failing');
    if (Date.now() < this.pausedUntil) throw new SourcePaused(this.pausedUntil - Date.now());
  }

  async search(query: string): Promise<ListingResult[]> {
    this.calls.search++;
    this.guard();
    const q = query.trim().toLowerCase();
    return this.catalogue
      .filter((l) => l.name.toLowerCase().includes(q) || l.ticker.toLowerCase().includes(q))
      .slice(0, 15);
  }

  async history(id: string, from: string, to: string): Promise<Close[]> {
    this.calls.history++;
    this.guard();
    if (this.failingIds.has(id)) throw new SourceError('StocksFake: failing');
    const rows = this.histories.get(id);
    if (!rows || this.gone.has(id)) throw new ListingGone(id);
    return rows.filter(([d]) => d >= from && d <= to);
  }
}

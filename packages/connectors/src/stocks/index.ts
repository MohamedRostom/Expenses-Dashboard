// Spec 008: StockSource (EODHD). Real client and fake share this contract.
import type { Close, Unit } from '@desk/core';

export { SourcePaused, SourceError } from '../open-meteo/index.js';

export interface ListingResult {
  /** `{CODE}.{EXCHANGE}`, for example `VOD.LSE`. */
  id: string;
  ticker: string;
  exchange: 'US' | 'LSE';
  name: string;
  unit: Unit;
}

export interface StockSource {
  /** At most 15 US/LSE common stocks and ETFs; [] when none. */
  search(query: string): Promise<ListingResult[]>;
  /** [date, units] pairs from the published close, oldest first. Throws ListingGone on 404. */
  history(id: string, from: string, to: string): Promise<Close[]>;
}

/** The source answered not found for this listing. */
export class ListingGone extends Error {
  constructor(readonly id: string) {
    super(`listing gone: ${id}`);
    this.name = 'ListingGone';
  }
}

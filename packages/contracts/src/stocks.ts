import { z } from 'zod';

export const StocksExchange = z.enum(['US', 'LSE']);
export const StocksUnit = z.enum(['USD', 'GBP', 'GBX']);
export const StocksPeriod = z.enum(['1W', '1M', '6M', '1Y']);
export type StocksPeriodT = z.infer<typeof StocksPeriod>;

/** One search hit: a listing on a supported exchange, priced in `unit`. */
export const ListingResult = z.object({
  id: z.string(),
  ticker: z.string(),
  exchange: StocksExchange,
  name: z.string(),
  unit: StocksUnit,
});
export type ListingResultT = z.infer<typeof ListingResult>;

/** GET /stocks/search?q= */
export const StocksSearchQuery = z.object({ q: z.string().trim().min(1).max(40) });
export type StocksSearchQueryT = z.infer<typeof StocksSearchQuery>;

export const StocksSearchResponse = z.object({ results: z.array(ListingResult).max(15) });
export type StocksSearchResponseT = z.infer<typeof StocksSearchResponse>;

export const StocksListingFigures = ListingResult.extend({
  status: z.enum(['ok', 'stale', 'gone']),
  /** Latest trade_date. */
  asOf: z.string().nullable(),
  /** last_ok_at. */
  fetchedAt: z.string().nullable(),
  /** [trade_date, close_units], oldest first, up to one year. */
  closes: z.array(z.tuple([z.string(), z.number()])),
});
export type StocksListingFiguresT = z.infer<typeof StocksListingFigures>;

export const StocksFigures = z.object({
  period: StocksPeriod,
  attribution: z.literal('EODHD'),
  listings: z.array(StocksListingFigures),
});
export type StocksFiguresT = z.infer<typeof StocksFigures>;

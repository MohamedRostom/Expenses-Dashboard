import type { StocksSearchResponseT } from '@desk/contracts';
import { apiFetch } from './client.js';

export const searchStocks = (q: string) =>
  apiFetch<StocksSearchResponseT>(`/stocks/search?q=${encodeURIComponent(q)}`);

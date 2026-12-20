import type { StocksBoardT, StocksPeriodT, StocksSearchResponseT } from '@desk/contracts';
import { apiFetch } from './client.js';

export const searchStocks = (q: string) =>
  apiFetch<StocksSearchResponseT>(`/stocks/search?q=${encodeURIComponent(q)}`);

export const getStockList = () => apiFetch<StocksBoardT>('/stocks/list');

export const addToStockList = (ids: string[]) =>
  apiFetch<StocksBoardT>('/stocks/list', { method: 'POST', body: JSON.stringify({ ids }) });

export const removeFromStockList = (id: string) =>
  // keepalive lets the request finish while the page unloads (no body, so its size limit is moot).
  apiFetch<void>(`/stocks/list/${encodeURIComponent(id)}`, { method: 'DELETE', keepalive: true });

export const setStocksPeriod = (period: StocksPeriodT) =>
  apiFetch<void>('/stocks/list', { method: 'PATCH', body: JSON.stringify({ period }) });

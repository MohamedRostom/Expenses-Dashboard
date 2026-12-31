import type {
  WidgetCreateT,
  WidgetPageT,
  WidgetPatchT,
  WidgetResponseT,
  WidgetsRefreshResponseT,
  WidgetsResponseT,
  WidgetTypesResponseT,
} from '@desk/contracts';
import { apiFetch } from './client.js';

/** `fresh`: a read that follows a write must not be answered from the offline cache after the
 * NetworkFirst timeout. The extra key misses its pattern (pwa/widgetsCache.ts). */
export const getWidgets = (page: WidgetPageT, opts?: { fresh: boolean }) =>
  apiFetch<WidgetsResponseT>(`/widgets?page=${page}${opts?.fresh ? '&fresh=1' : ''}`);

export const getWidgetTypes = () => apiFetch<WidgetTypesResponseT>('/widgets/types');

export const createWidget = (body: WidgetCreateT) =>
  apiFetch<WidgetResponseT>('/widgets', { method: 'POST', body: JSON.stringify(body) });

export const patchWidget = (id: string, body: WidgetPatchT) =>
  apiFetch<WidgetResponseT>(`/widgets/${id}`, { method: 'PATCH', body: JSON.stringify(body) });

export const deleteWidget = (id: string) => apiFetch<void>(`/widgets/${id}`, { method: 'DELETE' });

export const putWidgetsOrder = (ids: string[], page: WidgetPageT) =>
  apiFetch<WidgetsResponseT>('/widgets/order', {
    method: 'PUT',
    body: JSON.stringify({ ids, page }),
  });

export const postWidgetsRefresh = () =>
  apiFetch<WidgetsRefreshResponseT>('/widgets/refresh', { method: 'POST' });

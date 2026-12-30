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

export const getWidgets = (page: WidgetPageT) =>
  apiFetch<WidgetsResponseT>(`/widgets?page=${page}`);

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

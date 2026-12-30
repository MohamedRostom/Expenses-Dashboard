import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WidgetsResponseT } from '@desk/contracts';
import { dropWidgets, keepWidgets } from './widgetsLast.js';

const res: WidgetsResponseT = { widgets: [], limit: 8, temperatureUnit: 'C' };

function stub(controller: object | null) {
  const put = vi.fn().mockResolvedValue(undefined);
  const caches = { open: vi.fn().mockResolvedValue({ put }), delete: vi.fn() };
  vi.stubGlobal('caches', caches);
  vi.stubGlobal('navigator', { serviceWorker: { controller } });
  return { caches, put };
}

describe('widgetsLast', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('puts the answer under the URL the service worker reads', async () => {
    const { caches, put } = stub({});
    await keepWidgets('today', res);
    expect(caches.open).toHaveBeenCalledWith('widgets-last');
    const [url, response] = put.mock.calls[0] as [string, Response];
    expect(url).toBe('/widgets?page=today');
    expect(response.headers.get('Content-Type')).toBe('application/json');
    expect(await response.json()).toEqual(res);
  });

  it('does nothing without a controlling service worker', async () => {
    const { caches } = stub(null);
    await keepWidgets('today', res);
    expect(caches.open).not.toHaveBeenCalled();
  });

  it('ignores a cache that fails, and a browser with none', async () => {
    const { caches } = stub({});
    caches.open.mockRejectedValue(new Error('full'));
    caches.delete.mockRejectedValue(new Error('blocked'));
    await expect(keepWidgets('month', res)).resolves.toBeUndefined();
    await expect(dropWidgets()).resolves.toBeUndefined();
    vi.unstubAllGlobals();
    await expect(dropWidgets()).resolves.toBeUndefined();
  });
});

/** The page's side of the service worker's widget list cache (rule in vite.config.ts). A `fresh=1`
 * read misses that rule, so its answer is stored here, or old lists would come back offline. */
import type { WidgetPageT, WidgetsResponseT } from '@desk/contracts';
import { WIDGETS_CACHE_NAME } from './widgetsCache.js';

export async function keepWidgets(page: WidgetPageT, res: WidgetsResponseT): Promise<void> {
  if (!navigator.serviceWorker?.controller) return;
  try {
    const cache = await caches.open(WIDGETS_CACHE_NAME);
    await cache.put(
      `/widgets?page=${page}`,
      new Response(JSON.stringify(res), { headers: { 'Content-Type': 'application/json' } }),
    );
  } catch {
    // storage full or blocked: offline just shows an older list
  }
}

/** The list holds one person's figures. */
export async function dropWidgets(): Promise<void> {
  try {
    await caches.delete(WIDGETS_CACHE_NAME);
  } catch {
    // no Cache Storage (insecure origin, private mode)
  }
}

/** Constants only: vite.config.ts imports this file in Node. */

/** The design stylesheets (packages/ui/src/designs, except options.css, which is part of the app's
 * own CSS) build into their own folder, so they can be left out of the precache and matched here. */
export const DESIGNS_DIR = 'assets/designs';

export const designAssetName = (asset: { originalFileNames?: readonly string[] }) =>
  asset.originalFileNames?.some((f) => /packages\/ui\/src\/designs\/(?!options\.)/.test(f))
    ? `${DESIGNS_DIR}/[name]-[hash][extname]`
    : 'assets/[name]-[hash][extname]';

/** The service worker keeps a design once it has been chosen, so it works offline afterwards; a
 * person who never picks one downloads none (nor
 * the Calendar design's month calendar, the one component only a design draws). The names carry a hash, so cache first is safe. */
export const DESIGNS_CACHE_URL = /\/assets\/(designs\/[^/]+\.css|MonthCalendar-[^/]+\.(js|css))$/;
export const DESIGNS_CACHE_NAME = 'designs';

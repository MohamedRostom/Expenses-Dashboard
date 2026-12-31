/** Constants only: vite.config.ts imports this file in Node. */
export const WIDGETS_CACHE_NAME = 'widgets-last';

/** The service worker's cache rule for the widget list, one entry per page (vite.config.ts). */
export const WIDGETS_CACHE_URL = /\/widgets(\?page=(month|today))?$/;

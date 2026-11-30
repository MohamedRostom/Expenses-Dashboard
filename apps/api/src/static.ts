import type { Env, Hono } from 'hono';
import { compress } from 'hono/compress';
import { serveStatic } from '@hono/node-server/serve-static';

/** Vite's hashed files under /assets/ never change; everything else (index.html, sw.js, ...) must revalidate. */
export function cacheControlFor(path: string): string {
  return path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
}

// Node-only (Stage 1): not imported by worker.ts.
export function mountStatic<E extends Env>(app: Hono<E>, root: string): void {
  const files = serveStatic({ root });
  app.use('/assets/*', compress());
  app.use('/*', async (c, next) => {
    // serveStatic's onFound runs after the Response is built, so set the header on the result.
    let missed = false;
    const res = await files(c, async () => {
      missed = true;
    });
    if (missed || !res) return next();
    res.headers.set('Cache-Control', cacheControlFor(c.req.path));
    return res;
  });
}

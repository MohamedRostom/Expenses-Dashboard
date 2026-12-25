import type { Env, Handler, MiddlewareHandler } from 'hono';
import type { CspNonceVariables } from '../middleware/secure-headers.js';

/** Vite's hashed files under /assets/ never change; everything else (index.html, sw.js, ...) must revalidate. */
export function cacheControlFor(path: string): string {
  return path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
}

type NonceEnv = Env & { Variables: CspNonceVariables };

/** SPA fallback: any route the static files didn't match (client routes like /login, /register, ...)
 * gets index.html with the per-request CSP nonce substituted in. Only for page navigations
 * (GET/HEAD accepting text/html): an API call to an unknown path gets the JSON 404 (BUG-001). */
export function pageFallback<E extends NonceEnv>(readIndex: () => Promise<string>): Handler<E> {
  return async (c) => {
    const wantsPage =
      (c.req.method === 'GET' || c.req.method === 'HEAD') &&
      (c.req.header('accept') ?? '').includes('text/html');
    if (!wantsPage) return c.notFound();
    const html = await readIndex();
    c.header('Cache-Control', 'no-cache');
    return c.html(html.replaceAll('%NONCE%', c.get('cspNonce')));
  };
}

/** The Workers static-assets binding (infra/cloudflare/wrangler.toml [assets]). */
export type AssetsBinding = { fetch(request: Request): Promise<Response> };

/** Workers counterpart of static.ts. index.html is left to pageFallback, which fills in the nonce. */
export function workerAssets(assets: AssetsBinding): MiddlewareHandler {
  return async (c, next) => {
    const { method, path } = c.req;
    if ((method !== 'GET' && method !== 'HEAD') || path === '/index.html') return next();
    const found = await assets.fetch(c.req.raw);
    if (found.status === 404) return next();
    const res = new Response(found.body, found); // the binding's own headers are read-only
    res.headers.set('Cache-Control', cacheControlFor(path));
    return res;
  };
}

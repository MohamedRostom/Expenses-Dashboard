import { Hono } from 'hono';
import { StocksSearchQuery, type StocksSearchResponseT } from '@desk/contracts';
import { ApiError } from '../lib/api-error.js';
import { parse } from '../lib/parse.js';
import { requireAuth } from '../lib/require-auth.js';
import type { AppVariables } from '../app.js';
import type { RateLimiter } from '../adapters/rate-limiter.js';
import type { StocksService } from '../services/stocks.js';

/** GET /stocks/search. Queries are never logged. `service` is undefined without STOCKS_API_KEY. */
export function createStocksRoutes(service: StocksService | undefined, limiter: RateLimiter) {
  const app = new Hono<{ Variables: AppVariables }>();

  app.get('/stocks/search', async (c) => {
    const user = requireAuth(c);
    if (!service) {
      throw new ApiError(
        'feature_unavailable',
        'Stock search is not available on this server',
        503,
      );
    }
    const { q } = parse(StocksSearchQuery, { q: c.req.query('q') ?? '' });
    if (!(await limiter.hit(`stocks.search:${user.id}`, 10, 60_000))) {
      throw new ApiError('rate_limited', 'Too many stock searches, try again in a minute', 429);
    }
    const body: StocksSearchResponseT = { results: await service.search(q) };
    return c.json(body);
  });

  return app;
}

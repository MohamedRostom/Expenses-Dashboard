import { Hono } from 'hono';
import {
  StocksListAdd,
  StocksListPatch,
  StocksSearchQuery,
  type StocksSearchResponseT,
} from '@desk/contracts';
import { ApiError } from '../lib/api-error.js';
import { parse } from '../lib/parse.js';
import { requireAuth } from '../lib/require-auth.js';
import type { AppVariables } from '../app.js';
import type { RateLimiter } from '../adapters/rate-limiter.js';
import type { StocksService } from '../services/stocks.js';
import type { StockListService } from '../services/stock-list.js';

/** GET /stocks/search and the person's list at /stocks/list. Queries are never logged. The services
 * are undefined without STOCKS_API_KEY. */
export function createStocksRoutes(
  service: StocksService | undefined,
  limiter: RateLimiter,
  list: StockListService | undefined,
) {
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

  // The list reads stored closes only; the add's own fetch is already budgeted by the service.
  const listService = () => {
    if (!list) {
      throw new ApiError('feature_unavailable', 'Stocks are not available on this server', 503);
    }
    return list;
  };

  app.get('/stocks/list', async (c) => {
    const user = requireAuth(c);
    return c.json(await listService().board(user));
  });

  app.post('/stocks/list', async (c) => {
    const user = requireAuth(c);
    const service = listService();
    const { ids } = parse(StocksListAdd, await c.req.json().catch(() => undefined));
    return c.json(await service.add(user, ids));
  });

  app.delete('/stocks/list/:id', async (c) => {
    const user = requireAuth(c);
    await listService().remove(user, c.req.param('id'));
    return c.body(null, 204);
  });

  app.patch('/stocks/list', async (c) => {
    const user = requireAuth(c);
    const service = listService();
    const { period } = parse(StocksListPatch, await c.req.json().catch(() => undefined));
    await service.setPeriod(user, period);
    return c.body(null, 204);
  });

  return app;
}

import { Hono } from 'hono';
import { resolveAllFlags, type Db } from '@desk/db';
import {
  OrderBody,
  WidgetCreate,
  WidgetPatch,
  WidgetsQuery,
  type WidgetPageT,
  type WidgetsRefreshResponseT,
  type WidgetResponseT,
  type WidgetsResponseT,
  type WidgetTypesResponseT,
} from '@desk/contracts';
import { MONTH_WIDGET_LIMIT, settingsDescriptor, WIDGET_CAP } from '@desk/core';
import type { WeatherSource } from '@desk/connectors/open-meteo';
import type { AppVariables } from '../app.js';
import type { Logger } from '../adapters/logger.js';
import type { RateLimiter } from '../adapters/rate-limiter.js';
import { ApiError } from '../lib/api-error.js';
import { parse } from '../lib/parse.js';
import { requireAuth } from '../lib/require-auth.js';
import type { SessionUser } from '../middleware/session.js';
import { createWidgetsService, type WidgetRow } from '../services/widgets.js';
import { refreshReadings } from '../services/weather.js';
import { figuresFor } from '../services/widget-figures.js';
import type { StocksService } from '../services/stocks.js';

/** GET/POST /widgets, GET /widgets/types, PUT /widgets/order, POST /widgets/refresh, PATCH/DELETE /widgets/:id. */
export function createWidgetsRoutes(
  db: Db,
  clock: { now(): Date },
  limiter: RateLimiter,
  weather: WeatherSource,
  logger: Logger,
  stocks?: StocksService,
) {
  const app = new Hono<{ Variables: AppVariables }>();
  const service = createWidgetsService(db, clock, stocks);

  /** Best-effort first reading for a new/changed place; the job and refresh cover the rest. */
  async function firstReading(user: SessionUser, row: WidgetRow) {
    if (!row.place || !settingsDescriptor(row.kind).requiresPlace) return;
    // Same budget as /places/*: a PATCH loop over fresh cells must not drain the shared quota.
    if (!(await limiter.hit(`widgets.place:${user.id}`, 10, 60_000))) return;
    try {
      await refreshReadings({ db, source: weather, clock, logger }, { userId: user.id });
    } catch (error) {
      // never fail the widget request over weather
      logger.log({
        requestId: '',
        hashedUserId: null,
        route: '/widgets',
        status: 0,
        durationMs: 0,
        event: 'widget_first_reading_failed',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async function present(user: SessionUser, rows: WidgetRow[], flags: Record<string, boolean>) {
    const figures = await figuresFor(db, user, rows, flags, clock.now(), stocks);
    return rows.map((r) => ({ ...r, ...figures.get(r.id)! })) as WidgetsResponseT['widgets'];
  }

  async function listBody(
    user: SessionUser,
    { rows, hidden }: Awaited<ReturnType<typeof service.list>>,
    page: WidgetPageT,
  ): Promise<WidgetsResponseT> {
    return {
      widgets: await present(user, rows, await resolveAllFlags(db, user.id)),
      limit: page === 'month' ? MONTH_WIDGET_LIMIT : WIDGET_CAP,
      temperatureUnit: user.temperatureUnit === 'F' ? 'F' : 'C',
      ...(hidden && { hidden }),
    };
  }

  app.get('/widgets', async (c) => {
    const user = requireAuth(c);
    const { page } = parse(WidgetsQuery, c.req.query());
    return c.json(await listBody(user, await service.list(user, page), page));
  });

  app.get('/widgets/types', async (c) => {
    const user = requireAuth(c);
    const body: WidgetTypesResponseT = {
      types: await service.typesFor(user, await resolveAllFlags(db, user.id)),
    };
    return c.json(body);
  });

  app.post('/widgets', async (c) => {
    const user = requireAuth(c);
    const input = parse(WidgetCreate, await c.req.json());
    const flags = await resolveAllFlags(db, user.id);
    const row = await service.create(user, input, flags);
    await firstReading(user, row);
    const [widget] = await present(user, [row], flags);
    return c.json({ widget } as WidgetResponseT, 201);
  });

  app.put('/widgets/order', async (c) => {
    const user = requireAuth(c);
    const { ids, page } = parse(OrderBody, await c.req.json());
    return c.json(await listBody(user, await service.reorder(user, ids, page), page));
  });

  app.post('/widgets/refresh', async (c) => {
    const user = requireAuth(c);
    if (!(await limiter.hit(`widgets.refresh:${user.id}`, 1, 60_000))) {
      throw new ApiError('rate_limited', 'Refresh was just requested; try again shortly', 429);
    }
    const queued = await service.markDue(user);
    try {
      // fetch now; readings that fail stay due for the job
      await refreshReadings(
        { db, source: weather, clock, logger },
        { userId: user.id, includeStale: true },
      );
    } catch (error) {
      logger.log({
        requestId: '',
        hashedUserId: null,
        route: '/widgets/refresh',
        status: 0,
        durationMs: 0,
        event: 'widget_refresh_failed',
        // the name only: a failed query's message carries its parameters, the user's id among them
        errorKind: error instanceof Error ? error.name : 'unknown',
      });
    }
    const body: WidgetsRefreshResponseT = { queued };
    return c.json(body, 202);
  });

  app.patch('/widgets/:id', async (c) => {
    const user = requireAuth(c);
    const input = parse(WidgetPatch, await c.req.json());
    const row = await service.patch(user, c.req.param('id'), input);
    if (input.place || input.placeId) await firstReading(user, row);
    const [widget] = await present(user, [row], await resolveAllFlags(db, user.id));
    return c.json({ widget } as WidgetResponseT);
  });

  app.delete('/widgets/:id', async (c) => {
    const user = requireAuth(c);
    await service.remove(user, c.req.param('id'));
    return c.body(null, 204);
  });

  return app;
}

import { Hono, type Context } from 'hono';
import { ListingGone, SourceError, SourcePaused } from '@desk/connectors/stocks';
import { StocksFake } from '@desk/connectors/stocks/fake';

/** Spec 008: EODHD mock. Serves the fake's data in the wire shape the real client parses. */
export function createStocksMockApp(): Hono {
  const app = new Hono();
  let fake = new StocksFake();

  // Maps the fake's failures to the statuses the real client turns back into its errors.
  const serve = async (c: Context, run: () => Promise<unknown>) => {
    try {
      return c.json((await run()) as object);
    } catch (e) {
      if (e instanceof SourcePaused) {
        c.header('Retry-After', String(Math.max(1, Math.ceil(e.retryAfterMs / 1000))));
        return c.json({ error: true, reason: 'paused' }, 429);
      }
      if (e instanceof ListingGone) return c.json({ error: true, reason: 'gone' }, 404);
      if (e instanceof SourceError) return c.json({ error: true, reason: e.message }, 500);
      throw e;
    }
  };

  app.get('/search/:q', (c) =>
    serve(c, async () =>
      (await fake.search(c.req.param('q'))).map((l) => ({
        Code: l.ticker,
        Exchange: l.exchange,
        Name: l.name,
        Type: 'Common Stock',
        Currency: l.unit,
      })),
    ),
  );

  app.get('/eod/:id', (c) =>
    serve(c, async () =>
      (
        await fake.history(
          c.req.param('id'),
          c.req.query('from') ?? '0000-01-01',
          c.req.query('to') ?? '9999-12-31',
        )
      ).map(([date, units]) => ({ date, adjusted_close: units / 10_000 })),
    ),
  );

  const ctl = '/__control/stocks';
  app.post(`${ctl}/fail`, async (c) => {
    fake.failAll((await c.req.json<{ on: boolean }>()).on);
    return c.json({ ok: true });
  });
  app.post(`${ctl}/pause`, async (c) => {
    fake.pauseSource((await c.req.json<{ ms: number }>()).ms);
    return c.json({ ok: true });
  });
  app.post(`${ctl}/delist`, async (c) => {
    fake.delist((await c.req.json<{ id: string }>()).id);
    return c.json({ ok: true });
  });
  app.post(`${ctl}/reset`, (c) => {
    fake = new StocksFake();
    return c.json({ ok: true });
  });
  app.get(`${ctl}/calls`, (c) => c.json(fake.calls));

  return app;
}

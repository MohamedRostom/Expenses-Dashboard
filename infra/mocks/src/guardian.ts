import { Hono } from 'hono';
import { GuardianFake } from '@desk/connectors/guardian/fake';

/** Guardian mock. Serves the fake's stories in the wire shape the real client parses. */
export function createGuardianMockApp(): Hono {
  const app = new Hono();
  const fake = new GuardianFake();
  app.get('/search', async (c) => {
    const items = await fake.latest(
      (c.req.query('section') ?? '').split('|'),
      Number(c.req.query('page-size') ?? 10),
    );
    return c.json({
      response: {
        status: 'ok',
        results: items.map((i) => ({
          id: i.id,
          sectionId: i.section,
          webTitle: i.headline,
          webUrl: i.url,
          webPublicationDate: i.publishedAt,
          fields: {
            ...(i.byline === null ? {} : { byline: i.byline }),
            ...(i.summary === null ? {} : { trailText: i.summary }),
          },
        })),
      },
    });
  });
  return app;
}

import { Hono } from 'hono';
import type { NewsTopicId } from '@desk/contracts';
import { afterResponse } from '../lib/after-response.js';
import { ApiError } from '../lib/api-error.js';
import { requireAuth } from '../lib/require-auth.js';
import type { AppVariables } from '../app.js';
import type { NewsService } from '../services/news.js';

/** GET /news/stories: the signed-in person's topics. `/news` itself is the page and must reach the
 * SPA. The service is undefined without GUARDIAN_API_KEY. */
export function createNewsRoutes(service: NewsService | undefined) {
  const app = new Hono<{ Variables: AppVariables }>();

  app.get('/news/stories', async (c) => {
    const user = requireAuth(c);
    if (!service)
      throw new ApiError('feature_unavailable', 'News is not available on this server', 503);
    const { body, refresh } = await service.read(
      user.newsTopics as NewsTopicId[],
      user.newsPerTopic,
    );
    if (refresh) afterResponse(c, 'news: refresh', refresh);
    return c.json(body);
  });

  return app;
}

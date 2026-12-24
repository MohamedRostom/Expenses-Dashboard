import { z } from 'zod';

export const NEWS_TOPIC_IDS = [
  'money',
  'business',
  'world',
  'uk',
  'technology',
  'sport',
  'science',
  'culture',
] as const;
export const NewsTopic = z.enum(NEWS_TOPIC_IDS);
export type NewsTopicId = z.infer<typeof NewsTopic>;

/** Fixed display order. `sections` are Guardian section ids; football is a section of its own. */
export const NEWS_TOPICS: readonly {
  id: NewsTopicId;
  label: string;
  sections: readonly string[];
}[] = [
  { id: 'money', label: 'Money', sections: ['money'] },
  { id: 'business', label: 'Business', sections: ['business'] },
  { id: 'world', label: 'World', sections: ['world'] },
  { id: 'uk', label: 'UK', sections: ['uk-news'] },
  { id: 'technology', label: 'Technology', sections: ['technology'] },
  { id: 'sport', label: 'Sport', sections: ['sport', 'football'] },
  { id: 'science', label: 'Science', sections: ['science'] },
  { id: 'culture', label: 'Culture', sections: ['culture'] },
];

export const DEFAULT_NEWS_TOPICS = ['money', 'business', 'world'] as const;

export const DEFAULT_NEWS_PER_TOPIC = 3;
export const MAX_NEWS_PER_TOPIC = 10;

export const NewsStory = z.object({
  headline: z.string(),
  byline: z.string().nullable(),
  url: z.string(),
  publishedAt: z.string(),
  summary: z.string().nullable(),
});
export type NewsStoryT = z.infer<typeof NewsStory>;

/** GET /news/stories */
export const NewsResponse = z.object({
  /** The person's topics in the fixed order; null when nothing is in memory. */
  topics: z
    .array(z.object({ id: NewsTopic, stories: z.array(NewsStory).max(MAX_NEWS_PER_TOPIC) }))
    .nullable(),
  refreshing: z.boolean(),
  cause: z.enum(['source_unreachable', 'source_limit_reached']).nullable(),
});
export type NewsResponseT = z.infer<typeof NewsResponse>;

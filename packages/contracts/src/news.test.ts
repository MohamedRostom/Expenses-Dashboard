import { expect, it } from 'vitest';
import { DEFAULT_NEWS_TOPICS, NEWS_TOPIC_IDS, NEWS_TOPICS } from './news.js';

it('has eight topics whose ids match the schema, and three defaults', () => {
  expect(NEWS_TOPICS).toHaveLength(8);
  expect(NEWS_TOPICS.map((t) => t.id)).toEqual([...NEWS_TOPIC_IDS]);
  expect(DEFAULT_NEWS_TOPICS).toEqual(['money', 'business', 'world']);
});

it('covers nine Guardian sections, with football under Sport', () => {
  expect(NEWS_TOPICS.flatMap((t) => t.sections)).toHaveLength(9);
  expect(NEWS_TOPICS.find((t) => t.id === 'sport')!.sections).toEqual(['sport', 'football']);
});

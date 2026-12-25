import { expect, it } from 'vitest';
import { groupByTopic, pickStories, type NewsItem } from './index.js';

const item = (id: string, section: string, publishedAt = '2026-12-23T10:00:00Z'): NewsItem => ({
  id,
  section,
  headline: id,
  byline: null,
  summary: null,
  url: `https://www.theguardian.com/${id}`,
  publishedAt,
});
const TOPICS = [
  { id: 'world', sections: ['world'] },
  { id: 'sport', sections: ['sport', 'football'] },
];

it('puts football under Sport, newest first', () => {
  const g = groupByTopic(
    [item('a', 'sport', '2026-12-23T08:00:00Z'), item('b', 'football', '2026-12-23T09:00:00Z')],
    TOPICS,
  );
  expect(g.get('sport')!.map((s) => s.id)).toEqual(['b', 'a']);
  expect(g.get('world')).toEqual([]);
});

it('keeps ten per topic and ignores unknown sections', () => {
  const many = Array.from({ length: 12 }, (_, i) => item(`w${i}`, 'world'));
  expect(groupByTopic([...many, item('x', 'film')], TOPICS).get('world')).toHaveLength(10);
});

it('shows a repeated story once, under the first topic, and fills the gap', () => {
  const shared = item('s', 'world');
  const g = new Map([
    ['world', [shared]],
    ['sport', [shared, item('1', 'sport'), item('2', 'sport'), item('3', 'sport')]],
  ]);
  expect(pickStories(g, ['world', 'sport']).map((t) => t.stories.map((s) => s.id))).toEqual([
    ['s'],
    ['1', '2', '3'],
  ]);
});

it('keeps a chosen topic that has no stories', () => {
  expect(pickStories(new Map(), ['world'])).toEqual([{ id: 'world', stories: [] }]);
});

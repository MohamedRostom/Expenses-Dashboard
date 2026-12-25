export interface NewsItem {
  id: string;
  section: string;
  headline: string;
  byline: string | null;
  url: string;
  publishedAt: string;
  summary: string | null;
}

export interface TopicSections {
  id: string;
  sections: readonly string[];
}

/** Sorts stories into topics by section, newest first, `keep` per topic. Unknown sections are ignored. */
export function groupByTopic(
  items: NewsItem[],
  topics: readonly TopicSections[],
  keep = 10,
): Map<string, NewsItem[]> {
  const newest = [...items].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  return new Map(
    topics.map((t) => [t.id, newest.filter((i) => t.sections.includes(i.section)).slice(0, keep)]),
  );
}

/** The first `per` stories of each chosen topic. A story in two topics shows once, under the first. */
export function pickStories(
  grouped: Map<string, NewsItem[]>,
  chosen: readonly string[],
  per = 3,
): { id: string; stories: NewsItem[] }[] {
  const seen = new Set<string>();
  return chosen.map((id) => {
    const stories = (grouped.get(id) ?? []).filter((s) => !seen.has(s.id)).slice(0, per);
    for (const s of stories) seen.add(s.id);
    return { id, stories };
  });
}

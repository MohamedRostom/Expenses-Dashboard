export const YEAR_CHART_KEY = 'desk.year.chart';
export const YEAR_LINES_KEY = 'desk.year.lines';

export function parseYearChart(raw: string | null): 'bars' | 'line' {
  return raw === 'line' ? 'line' : 'bars';
}

/** Stored line choices that still exist, in stored order; else Total plus the top three categories. */
export function resolveVisibleLines(raw: string | null, topIds: string[]): string[] {
  let kept: string[] = [];
  try {
    const parsed: unknown = JSON.parse(raw ?? 'null');
    if (Array.isArray(parsed))
      kept = parsed.filter((id): id is string => id === 'total' || topIds.includes(id as string));
  } catch {
    // Bad JSON: fall through to the defaults.
  }
  return kept.length ? kept : ['total', ...topIds.slice(0, 3)];
}

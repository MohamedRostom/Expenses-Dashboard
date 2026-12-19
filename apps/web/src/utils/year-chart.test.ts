import { describe, expect, it } from 'vitest';
import { parseYearChart, resolveVisibleLines } from './year-chart.js';

describe('parseYearChart', () => {
  it('is bars unless the stored value is line', () => {
    expect(parseYearChart('line')).toBe('line');
    expect(parseYearChart('bars')).toBe('bars');
    expect(parseYearChart(null)).toBe('bars');
    expect(parseYearChart('junk')).toBe('bars');
  });
});

describe('resolveVisibleLines', () => {
  const top = ['a', 'b', 'c', 'd', 'e'];
  const defaults = ['total', 'a', 'b', 'c'];
  it('falls back to Total and the top three', () => {
    expect(resolveVisibleLines(null, top)).toEqual(defaults);
    expect(resolveVisibleLines('not json', top)).toEqual(defaults);
    expect(resolveVisibleLines('{"a":1}', top)).toEqual(defaults);
    expect(resolveVisibleLines('["gone"]', top)).toEqual(defaults);
  });
  it('drops ids that are gone and keeps the rest in stored order', () => {
    expect(resolveVisibleLines('["total","gone"]', top)).toEqual(['total']);
    expect(resolveVisibleLines('["d","total","b"]', top)).toEqual(['d', 'total', 'b']);
  });
  it('ignores non-string entries', () => {
    expect(resolveVisibleLines('[1,"a"]', top)).toEqual(['a']);
  });
});

import { describe, expect, it } from 'vitest';
import { KNOWN_LAYOUT, classifyLayout } from './known-layout.js';

const typeOf = (name: string) => Object.keys(KNOWN_LAYOUT[name] as object)[0] as string;
const props = (names: string[]) => Object.fromEntries(names.map((n) => [n, { type: typeOf(n) }]));
const all = Object.keys(KNOWN_LAYOUT);
const core = ['Expense', 'Amount', 'Date'];

describe('classifyLayout', () => {
  it.each([
    ['full layout', props(all), { match: 'ready', missing: [] }],
    [
      'core three columns',
      props(core),
      { match: 'fixable', missing: all.filter((n) => !core.includes(n)) },
    ],
    [
      'core plus extras',
      { ...props(core), Extra: { type: 'checkbox' } },
      { match: 'fixable', missing: all.filter((n) => !core.includes(n)) },
    ],
    [
      'full plus extras',
      { ...props(all), Extra: { type: 'url' } },
      { match: 'ready', missing: [] },
    ],
    [
      'title named Name',
      { Name: { type: 'title' }, Amount: { type: 'number' }, Date: { type: 'date' } },
      { match: 'none', missing: [] },
    ],
    [
      'Amount as rich_text',
      { ...props(core), Amount: { type: 'rich_text' } },
      { match: 'none', missing: [] },
    ],
    [
      'Currency with the wrong type',
      { ...props(core), Currency: { type: 'number' } },
      { match: 'none', missing: [] },
    ],
    ['empty map', {}, { match: 'none', missing: [] }],
    [
      'case-sensitive names',
      { expense: { type: 'title' }, amount: { type: 'number' }, date: { type: 'date' } },
      { match: 'none', missing: [] },
    ],
  ])('%s', (_label, properties, expected) => {
    expect(classifyLayout(properties)).toEqual(expected);
  });
});
